"""Metadata Manager at 10,000 images: preview, apply and revert stay quick."""

import time
import uuid

import pytest
from sqlalchemy import func, insert, select

from core import models
from schemas.metadata_manager_history import ApplyRequest, RevertApplyRequest
from schemas.metadata_manager_ops import PreviewRequest
from services.metadata_manager.apply import apply_image_changes
from services.metadata_manager.preview import preview_image_changes
from services.metadata_manager.revert import plan_image_revert
from services.metadata_manager.revert_apply import apply_image_revert

COUNT = 10_000


@pytest.mark.asyncio
async def test_ten_thousand_images(db_session):
    project = models.Project(id=uuid.uuid4(), name="Big", meta_group_id="g", created_by="u")
    db_session.add(project)
    await db_session.flush()
    rows = [
        {
            "id": uuid.uuid4(),
            "project_id": project.id,
            "filename": f"lot{i % 40}_S{i:05d}.png",
            "object_storage_key": f"{project.id}/{i}.png",
            "metadata_json": {"grade": "ABC"[i % 3], "serial": f"S{i:05d}"},
            "uploaded_by_user_id": "u",
        }
        for i in range(COUNT)
    ]
    for start in range(0, COUNT, 2000):
        await db_session.execute(insert(models.DataInstance), rows[start : start + 2000])
    await db_session.commit()

    body = {
        "selection": {"type": "metadata", "key": "grade", "op": "equals", "value": "a"},
        "operations": [
            {"op": "set", "key": "grade", "value": "Z"},
            {"op": "extract", "pattern": "_", "keys": ["lot", ""]},
        ],
    }
    started = time.perf_counter()
    preview = await preview_image_changes(db_session, project, PreviewRequest(**body))
    preview_s = time.perf_counter() - started
    assert preview.summary.changed == 3334 and len(preview.items) == 100

    started = time.perf_counter()
    result = await apply_image_changes(
        db_session, project, ApplyRequest(**body, token=preview.token), "u@example.com"
    )
    apply_s = time.perf_counter() - started
    assert result.changed == 3334
    item_total = await db_session.scalar(
        select(func.count()).select_from(models.MetadataChangeItem)
    )
    assert item_total == 3334

    target = {"type": "batch", "batch_id": result.batch.id}
    plan = await plan_image_revert(
        db_session, project, RevertApplyRequest(target=target, token="x" * 64).target
    )
    started = time.perf_counter()
    reverted = await apply_image_revert(
        db_session, project, RevertApplyRequest(target=target, token=plan.token), "u@example.com"
    )
    revert_s = time.perf_counter() - started
    assert reverted.changed == 3334
    # Generous bounds for slow CI machines; locally each step is well under a second.
    assert preview_s < 5 and apply_s < 15 and revert_s < 15, (preview_s, apply_s, revert_s)
