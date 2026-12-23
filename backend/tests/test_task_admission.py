"""公开任务受理与重试，受限数据访问仅补核后台恢复所需的持久化字段。"""

from uuid import uuid4

import pytest
from fastapi import HTTPException

from tests.test_tenant_requests import colleague

from app.core.contracts.chapter_idea import IdeaRequest
from app.models.llm import Model, ModelSettings, Provider
from app.models.task import Task
from app.services.chapters.tasks import create_idea_task
from tests.test_tenant_access import engine, project, shared


async def setup_idea(access, key):
    parent = project()
    async with access.session() as db, db.begin():
        provider_id = uuid4().hex
        db.add(parent)
        db.add(Provider(id=provider_id, provider_key="openai", name=provider_id,
                        base_url="http://127.0.0.1", api_key="local"))
        await db.flush()
        db.add(Model(id=provider_id, category="text", name="text", provider_id=provider_id))
        await db.flush()
        settings = ModelSettings(default_text_model_id=provider_id)
        db.add(settings)
    return IdeaRequest(project_id=parent.id, draft_id=key, request_id=key, idea="雨夜", draft="初稿")


async def submit(access, body):
    async with access.session() as db, db.begin():
        return await create_idea_task(db, body)


async def test_admission_freezes_identity_and_basis(engine):
    async with shared(engine) as tenants:
        key = uuid4().hex
        accepted = set()
        for access in tenants:
            body = await setup_idea(access, key)
            receipt = await submit(access, body)
            assert receipt.task_id not in accepted
            accepted.add(receipt.task_id)
            async with access.session() as db:
                task = await db.get(Task, receipt.task_id)
                assert task.initiator_user_id == "same"
                assert task.tenant_id == access.principal.membership.tenant_id
                assert task.operation_source == "user"
                assert not task.is_legacy
                assert task.project_id == body.project_id
                assert task.target_id == key and task.target_type == "chapter_idea"
                assert task.input_snapshot["agent_input"]["idea"] == "雨夜"
                assert task.input_snapshot["model_execution_basis"]["model_name"] == "text"


async def test_original_request_collision_and_rollback(engine):
    async with shared(engine) as (owner, _):
        body = await setup_idea(owner, uuid4().hex)
        with pytest.raises(RuntimeError, match="interrupted"):
            async with owner.session() as db, db.begin():
                interrupted = await create_idea_task(db, body)
                raise RuntimeError("interrupted")
        original = await submit(owner, body)
        assert not original.reused and original.task_id != interrupted.task_id
        replay = await submit(owner, body)
        assert replay.reused and replay.task_id == original.task_id
        for access, command in [(owner, body.model_copy(update={"idea": "日出"})), (colleague(owner), body)]:
            with pytest.raises(HTTPException) as error:
                await submit(access, command)
            assert error.value.detail == "task_request_conflict"


async def test_accepted_task_cannot_be_reassigned_or_marked_legacy(engine):
    from sqlalchemy import update

    async with shared(engine) as (owner, _):
        body = await setup_idea(owner, uuid4().hex)
        receipt = await submit(owner, body)
        for field, value in [("initiator_user_id", "other"), ("target_id", "other"),
                             ("operation_source", "system"), ("is_legacy", True), ("project_id", None)]:
            with pytest.raises(ValueError):
                async with owner.session() as db, db.begin():
                    setattr(await db.get(Task, receipt.task_id), field, value)
            with pytest.raises(ValueError):
                async with owner.session() as db, db.begin():
                    await db.execute(update(Task).where(Task.id == receipt.task_id).values({field: value}))
