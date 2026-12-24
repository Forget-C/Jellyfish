"""公开任务受理与重试，受限数据访问仅补核后台恢复所需的持久化字段。"""

from dataclasses import replace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.core.contracts.chapter_idea import IdeaRequest
from app.core.permissions import ProjectAccess, ProjectPermissionPolicy
from app.models.llm import Model, ModelSettings, Provider
from app.models.task import Task
from app.services.chapters.tasks import create_idea_task
from tests.test_tenant_access import engine, project, shared
from tests.test_tenant_requests import colleague


class Policy(ProjectPermissionPolicy):
    level = ProjectAccess.OPERATE

    async def access_for(self, principal, project_id):
        return self.level


async def setup_idea(access, key, *, base_url="http://127.0.0.1"):
    parent = project()
    async with access.session() as db, db.begin():
        provider_id = uuid4().hex
        db.add(parent)
        db.add(Provider(id=provider_id, provider_key="openai", name=provider_id,
                        base_url=base_url, api_key="local"))
        await db.flush()
        db.add(Model(id=provider_id, category="text", name="text", provider_id=provider_id))
        await db.flush()
        from sqlalchemy import select
        settings = await db.scalar(select(ModelSettings))
        if settings is None:
            settings = ModelSettings()
            db.add(settings)
        settings.default_text_model_id = provider_id
    return IdeaRequest(project_id=parent.id, draft_id=key, request_id=key, idea="雨夜", draft="初稿")


async def submit(access, body):
    async with access.session() as db, db.begin():
        return await create_idea_task(db, body)


async def test_admission_freezes_identity_and_basis(engine):
    async with shared(engine) as tenants:
        key = uuid4().hex
        accepted = set()
        for tenant in tenants:
            access = replace(tenant, policy=Policy())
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
    async with shared(engine) as (tenant, _):
        owner = replace(tenant, policy=Policy())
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

    async with shared(engine) as (tenant, _):
        owner = replace(tenant, policy=Policy())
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


async def test_linked_retry_requires_original_owner(engine):
    from app.services.task_service import TaskService

    async with shared(engine) as (tenant, _):
        owner = replace(tenant, policy=Policy())
        body = await setup_idea(owner, uuid4().hex)
        original = await submit(owner, body)
        async with owner.session() as db, db.begin():
            await TaskService(db).finish(original.task_id, error_code="test_error")
        retry = body.model_copy(update={"retry_of_task_id": original.task_id, "request_id": uuid4().hex})
        with pytest.raises(HTTPException) as error:
            await submit(colleague(owner), retry)
        assert error.value.status_code in {404, 409}
        child = await submit(owner, retry)
        assert child.task_id != original.task_id
        assert (await submit(owner, retry)).task_id == child.task_id


async def test_read_after_downgrade_cannot_replay_or_retry(engine, monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from app.api.identity import current_principal
    from app.api.permissions import get_permission_policy
    from app.dependencies import get_db
    from app.main import app
    from app.services.task_service import TaskService

    async with shared(engine) as (tenant, _):
        policy = Policy()
        owner = replace(tenant, policy=policy)
        body = await setup_idea(owner, uuid4().hex)

        async def database():
            async with owner.session() as db, db.begin():
                yield db

        monkeypatch.setitem(app.dependency_overrides, get_db, database)
        monkeypatch.setitem(app.dependency_overrides, current_principal, lambda: owner.principal)
        monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: policy)
        path = "/api/v1/text/idea/tasks"
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post(path, json=body.model_dump())
            assert response.status_code == 201
            key = response.json()["data"]["task_id"]
            async with owner.session() as db, db.begin():
                await TaskService(db).finish(key, error_code="interrupted")
            policy.level = ProjectAccess.READ
            status = f"/api/v1/film/tasks/{key}/status"
            assert (await client.get(status)).json()["data"]["status"] == "failed"
            assert (await client.post(path, json=body.model_dump())).status_code == 403
            retry = dict(body.model_dump(), retry_of_task_id=key, request_id=uuid4().hex)
            assert (await client.post(path, json=retry)).status_code == 403
            policy.level = ProjectAccess.NONE
            assert (await client.get(status)).status_code == 404


async def test_identity_required_before_admission(engine, monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from sqlalchemy.ext.asyncio import AsyncSession
    from app.api.identity import get_identity_provider
    from app.core.identity import MissingIdentity, SingleUserIdentityProvider
    from app.core.tenant_access import TenantAccess
    from app.dependencies import get_db
    from app.main import app

    class Missing:
        async def current(self):
            raise MissingIdentity

    async def database():
        async with AsyncSession(engine) as db:
            yield db

    async with shared(engine):
        admin = TenantAccess(await SingleUserIdentityProvider().current(), engine)
        body = await setup_idea(admin, uuid4().hex)
        monkeypatch.setitem(app.dependency_overrides, get_db, database)
        path = "/api/v1/text/idea/tasks"
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            with monkeypatch.context() as patch:
                patch.setitem(app.dependency_overrides, get_identity_provider, Missing)
                assert (await client.post(path, json=body.model_dump())).status_code == 401
            response = await client.post(path, json=body.model_dump())
            assert response.status_code == 201
            receipt = response.json()["data"]
            assert not receipt["reused"]
            async with admin.session() as db:
                task = await db.get(Task, receipt["task_id"])
                assert task.initiator_user_id == "admin" and not task.is_legacy


async def test_operation_source_is_separate_from_worker_and_input(engine):
    from app.core.contracts.task import OperationSource
    from app.services.task_service import TaskService

    async with shared(engine) as (owner, _):
        for source in OperationSource:
            async with owner.session() as db, db.begin():
                task = await TaskService(db).submit(kind="text_chat", snapshot={"operation_source": "ignored"},
                                                    operation_source=source)
                assert await TaskService(db).claim(task.id, worker_id="worker")
            async with owner.session() as db:
                restored = await db.get(Task, task.id)
                assert restored.operation_source == source.value
                assert restored.worker_instance_id == "worker"
                assert restored.initiator_user_id == "same"


async def test_same_request_concurrent_admission(engine):
    import asyncio

    async with shared(engine) as (tenant, _):
        owner = replace(tenant, policy=Policy())
        body = await setup_idea(owner, uuid4().hex)
        first, second = await asyncio.gather(submit(owner, body), submit(owner, body))
        assert first.task_id == second.task_id
        assert first.reused != second.reused


async def test_claim_needs_original_member_or_explicit_scheduler_restoration(engine):
    from app.core.permissions import PermissionUnavailable
    from app.services.task_claim import scheduler_session
    from app.services.task_service import TaskService

    async with shared(engine) as (tenant, _):
        owner = replace(tenant, policy=Policy())
        receipt = await submit(owner, await setup_idea(owner, uuid4().hex))
        async with colleague(owner).session() as db, db.begin():
            assert not await TaskService(db).claim(receipt.task_id, worker_id="other")
        async with scheduler_session(engine, owner.principal.membership.tenant_id) as db, db.begin():
            with pytest.raises(PermissionUnavailable):
                await TaskService(db).claim(receipt.task_id, worker_id="scheduler")
        async with owner.session() as db, db.begin():
            assert await TaskService(db).claim(receipt.task_id, worker_id="owner")
