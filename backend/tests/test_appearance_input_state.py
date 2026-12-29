"""原件的输入保护与局改任务实际允许的恢复方式一致。"""
import pytest
from sqlalchemy import select

from app.models.task import Task, TaskInput, TaskOutput
from app.services.task_queries import task_file_state
from tests.directing.test_store import scoped_database


@pytest.mark.asyncio
async def test_edit_rejection_is_history_but_uncertain_and_archiving_inputs_remain_protected(tmp_path):
    async with scoped_database(tmp_path) as sessions, sessions() as db:
        edit = {"candidate_view": {"edit_source": {"file_id": "image1"}}}
        for key, snapshot, code in [
            ("edit", edit, "generation_rejected"),
            ("archive", {**edit, "archive_source": "original"}, "provider_failed"),
            ("unknown", edit, "submission_unknown"),
            ("regular", {"candidate_view": {"edit_source": None}}, "generation_rejected"),
        ]:
            db.add(Task(id=key, initiator_user_id="admin", project_id="p1", kind="image", target_type="appearance_candidate", status="failed",
                        input_snapshot=snapshot, error_code=code))
            await db.flush()
            db.add(TaskInput(task_id=key, file_id="image1", role_path="reference", ordinal=0))
        await db.flush()
        rows = await db.execute(select(Task.id, task_file_state(TaskInput)).join(TaskInput))
        assert dict(rows.all()) == {"edit": "history", "archive": "recoverable",
                                    "unknown": "unknown", "regular": "recoverable"}


@pytest.mark.asyncio
async def test_retry_transfers_only_its_own_file_and_uncertainty_precedes_release(tmp_path):
    async with scoped_database(tmp_path) as sessions, sessions() as db:
        base = dict(initiator_user_id="admin", project_id="p1", kind="image_generation")
        db.add(Task(**base, id="parent", target_type="appearance_candidate",
                    status="failed", error_code="provider_failed"))
        await db.flush()
        db.add_all([
            Task(**base, id="child", target_type="appearance_candidate",
                 status="queued", retry_of_task_id="parent"),
            Task(**base, id="lost", target_type="canvas_node", status="cancelled",
                 remote_status="submission_unknown"),
            Task(**base, id="output", target_type="appearance_candidate", status="failed"),
        ])
        await db.flush()
        for key, file_id, index in (("parent", "image1", 0), ("parent", "video1", 1),
                                    ("child", "image1", 0), ("lost", "image1", 0)):
            db.add(TaskInput(task_id=key, file_id=file_id, role_path="reference", ordinal=index))
        db.add(TaskOutput(task_id="output", ordinal=0, file_id="image1"))
        await db.flush()
        rows = await db.execute(select(Task.id, TaskInput.file_id, task_file_state(TaskInput)).join(TaskInput))
        assert set(rows) == {("parent", "image1", "history"), ("parent", "video1", "recoverable"),
                             ("child", "image1", "queued"), ("lost", "image1", "unknown")}
        assert await db.scalar(select(task_file_state(TaskOutput)).select_from(Task).join(TaskOutput)) == "unknown"
