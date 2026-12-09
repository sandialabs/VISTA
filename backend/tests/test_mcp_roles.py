"""MCP write tools act with the user's role in the project's group."""

import importlib
import sys
from contextlib import asynccontextmanager

import pytest

from core.config import settings
from core.roles import Role
from repositories import roles as role_repository

GROUP = "admin-group"


@pytest.fixture
def mcp_server(monkeypatch, db_session):
    sys.modules.pop("mcp_server", None)
    monkeypatch.setattr(settings, "VISTA_MCP_API_KEY", "k" * 40)
    module = importlib.import_module("mcp_server")

    @asynccontextmanager
    async def session():
        yield db_session

    monkeypatch.setattr(module, "get_session", session)
    yield module
    sys.modules.pop("mcp_server", None)


async def _assign(db_session, email, role):
    await role_repository.set_assignment(
        db_session,
        meta_group_id=GROUP,
        user_email=email,
        role=role,
        actor="admin@example.com",
    )
    await db_session.commit()


@pytest.mark.asyncio
async def test_viewer_cannot_write_through_mcp(mcp_server, db_session):
    await _assign(db_session, "viewer@example.com", Role.VIEWER)
    denied = await mcp_server.create_project("viewer@example.com", "P", GROUP)
    assert "project.create" in denied["error"]

    created = await mcp_server.create_project("tech@example.com", "P", GROUP)
    assert created["success"] is True
    project_id = created["id"]

    denied = await mcp_server.add_project_metadata(
        "viewer@example.com", project_id, "k", "v"
    )
    assert "metadata.manager" in denied["error"]
    allowed = await mcp_server.add_project_metadata(
        "engineer@example.com", project_id, "k", "v"
    )
    assert "error" not in allowed, allowed
