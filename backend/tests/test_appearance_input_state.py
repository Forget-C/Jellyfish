"""原件的输入保护与局改任务实际允许的恢复方式一致。"""
import pytest
from sqlalchemy import select

from app.models.task import Task, TaskInput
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
