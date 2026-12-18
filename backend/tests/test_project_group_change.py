"""Changing a project's access group (Administrators only)."""

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from core import models
from schemas.users import User
from services import project_group_change
from services.errors import ForbiddenError

SOURCE = "admin-group"
TARGET = "data-scientists"


def who(email):
    return {"X-User-Email": email}


def _assign(client, group, email, role):
    response = client.put(
        f"/api/metagroups/{group}/roles", json={"user_email": email, "role": role}
    )
    assert response.status_code == 200, response.text


def _project(client, name="Move me", group=SOURCE):
    response = client.post(
        "/api/projects/",
        json={"name": name, "meta_group_id": group, "project_type": "PT2"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _change(client, project_id, group, headers=None):
    return client.post(
        f"/api/projects/{project_id}/change-group",
        json={"meta_group_id": group},
        headers=headers or {},
    )


def test_administrator_moves_project_to_target_root(client):
    folder = client.post("/api/folders", json={"name": "F", "meta_group_id": SOURCE})
    assert folder.status_code == 201, folder.text
    project = _project(client)
    moved = client.post(
        f"/api/projects/{project['id']}/move", json={"folder_id": folder.json()["id"]}
    )
    assert moved.status_code == 200, moved.text

    response = _change(client, project["id"], f"  {TARGET} ")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["meta_group_id"] == TARGET
    assert body["folder_id"] is None
    assert client.get(f"/api/projects/{project['id']}").json()["meta_group_id"] == TARGET


def test_same_group_is_a_no_op(client):
    project = _project(client)
    response = _change(client, project["id"], SOURCE)
    assert response.status_code == 200
    assert response.json()["meta_group_id"] == SOURCE


@pytest.mark.parametrize("role", ["engineer", "technologist", "operator", "viewer"])
def test_non_administrators_cannot_change_group(client, role):
    email = f"{role}@example.com"
    if role != "engineer":
        _assign(client, SOURCE, email, role)
    project = _project(client)
    response = _change(client, project["id"], TARGET, who(email))
    assert response.status_code == 403, response.text
    assert client.get(f"/api/projects/{project['id']}").json()["meta_group_id"] == SOURCE


def test_target_group_needs_project_create(client):
    email = "mover@example.com"
    _assign(client, SOURCE, email, "administrator")
    _assign(client, TARGET, email, "viewer")
    project = _project(client)
    response = _change(client, project["id"], TARGET, who(email))
    assert response.status_code == 403
    assert "project.create" in response.text

    _assign(client, TARGET, email, "technologist")
    response = _change(client, project["id"], TARGET, who(email))
    assert response.status_code == 200, response.text


def test_unknown_target_group_refused(client):
    project = _project(client)
    response = _change(client, project["id"], f"no-such-group-{uuid.uuid4().hex}")
    assert response.status_code == 403


def test_archived_project_refused(client):
    project = _project(client)
    assert client.patch(f"/api/projects/{project['id']}/archive").status_code == 200
    response = _change(client, project["id"], TARGET)
    assert response.status_code == 403
    assert "archived" in response.json()["detail"]


def test_simulated_role_cannot_change_group(client):
    project = _project(client)
    response = _change(client, project["id"], TARGET, {"X-Simulate-Role": "engineer"})
    assert response.status_code == 403


def test_put_still_refuses_group_change(client):
    project = _project(client)
    response = client.put(f"/api/projects/{project['id']}", json={"meta_group_id": TARGET})
    assert response.status_code == 403
    assert "change-group" in response.json()["detail"]


def test_extra_fields_rejected(client):
    project = _project(client)
    response = client.post(
        f"/api/projects/{project['id']}/change-group",
        json={"meta_group_id": TARGET, "folder_id": None},
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_checkpoints_follow_the_project(db_session):
    project_id = uuid.uuid4()
    project = models.Project(
        id=project_id, name="P", meta_group_id=SOURCE, created_by="u"
    )
    db_session.add(project)
    db_session.add(
        models.ModelCheckpoint(
            id=uuid.uuid4(),
            project_id=project_id,
            meta_group_id=SOURCE,
            filename="m.pt",
            object_storage_key=f"{project_id}/checkpoints/m.pt",
            content_type="application/octet-stream",
            size_bytes=3,
            sha256="a" * 64,
            model_family="sam",
            model_version="SAM2",
            parameter_count=1,
            diagnostics={},
            uploaded_by_user_id="u",
            created_at=datetime.now(UTC),
        )
    )
    await db_session.commit()
    user = User(email="test@example.com")
    assert await project_group_change.change_project_group(
        db_session, project, TARGET, user=user, accessible_groups=[SOURCE, TARGET]
    )
    groups = (
        await db_session.execute(
            select(models.ModelCheckpoint.meta_group_id).where(
                models.ModelCheckpoint.project_id == project_id
            )
        )
    ).scalars().all()
    assert groups == [TARGET]

    with pytest.raises(ForbiddenError):
        await project_group_change.change_project_group(
            db_session, project, "elsewhere", user=user, accessible_groups=[TARGET]
        )
