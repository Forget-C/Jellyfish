"""从公开创意生成到实际调度和公开状态，验证领取后的原主体恢复。"""

import asyncio
from dataclasses import replace
from http.server import ThreadingHTTPServer
import os
import sys
from threading import Thread
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.identity import current_principal
from app.api.permissions import get_permission_policy
from app.core.identity import IdentityUnavailable, InvalidMembership, SingleUserIdentityProvider
from app.core.permissions import ProjectAccess, SingleUserPermissionPolicy
from app.core.tenant_access import TenantAccess
from app.dependencies import get_db
from app.main import app
from app.task_worker import TaskWorker
from tests.agent_validation.controlled import provider
from tests.test_task_admission import Policy, setup_idea
from tests.test_tenant_access import engine, shared


class Members:
    def __init__(self, *tenants):
        self.members = {t.principal.membership.tenant_id: t.principal for t in tenants}

    async def resolve(self, *, tenant_id, user_id):
        principal = self.members[tenant_id]
        assert principal.user.user_id == user_id
        return principal


async def enqueue(client, owner, patch, base_url, *, simplify=False):
    async def database():
        async with owner.session() as db, db.begin():
            yield db

    patch.setitem(app.dependency_overrides, get_db, database)
    patch.setitem(app.dependency_overrides, current_principal, lambda: owner.principal)
    patch.setitem(app.dependency_overrides, get_permission_policy, lambda: owner.policy)
    body = await setup_idea(owner, uuid4().hex, base_url=base_url)
    if simplify:
        from app.models.studio import Chapter
        async with owner.session() as db, db.begin():
            db.add(Chapter(id="chapter", project_id=body.project_id, index=1, title="章节", raw_text="原文"))
        response = await client.post("/api/v1/text/simplification/tasks", json={
            "request_id": body.request_id, "chapter_id": "chapter", "script_text": "原文",
        })
    else:
        response = await client.post("/api/v1/text/idea/tasks", json=body.model_dump())
    assert response.status_code == 201, response.text
    return "/api/v1/film/tasks/" + response.json()["data"]["task_id"]


async def drain(worker):
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())


@pytest.fixture
def loopback():
    receipts = []
    cases = iter([('{"candidate":"创作完成"}', 'stop')] * 4)
    with ThreadingHTTPServer(("127.0.0.1", 0), provider(receipts, cases)) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/v1", receipts
        finally:
            server.shutdown()
            thread.join()


async def test_demoted_in_queue_cannot_start_or_revive(engine, monkeypatch, loopback):
    async with shared(engine) as (a, _), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        policy = Policy()
        path = await enqueue(client, replace(a, policy=policy), monkeypatch, loopback[0])
        policy.level = ProjectAccess.READ
        worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False), identity_provider=Members(a), policy=policy)
        await drain(worker)
        assert (await client.get(path + "/status")).json()["data"]["status"] == "failed"
        policy.level = ProjectAccess.OPERATE
        await drain(worker)
        response = await client.get(path + "/result")
        assert response.json()["data"]["error_code"] == "task_access_denied"
        assert not loopback[1]


async def test_unavailable_identity_rechecks_after_restart(engine, monkeypatch, loopback):
    class Pending:
        async def resolve(self, **_):
            raise IdentityUnavailable

    async with shared(engine) as (a, _), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        policy = Policy()
        path = await enqueue(client, replace(a, policy=policy), monkeypatch, loopback[0])
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        await drain(TaskWorker(sessions, identity_provider=Pending(), policy=policy))
        assert (await client.get(path + "/status")).json()["data"]["status"] == "queued"
        assert not loopback[1]
        worker = TaskWorker(sessions, identity_provider=Members(a), policy=policy)
        try:
            await drain(worker)
            result = (await client.get(path + "/result")).json()["data"]
            assert result["status"] == "succeeded", result
            assert result["result"]["candidate"] == "创作完成"
            assert len(loopback[1]) == 1
        finally:
            worker.text_pool.shutdown()


async def test_restart_releases_old_reservation_and_rechecks_both_tenants(engine, monkeypatch, loopback):
    """原执行者卡在授权检查时重启。新执行者拒绝 A，B 继续且只发一次。"""
    blocked, release = asyncio.Event(), asyncio.Event()

    class Suspended(Members):
        async def resolve(self, **binding):
            blocked.set()
            await release.wait()
            return await super().resolve(**binding)

    class Current(Members):
        async def resolve(self, **binding):
            if binding["tenant_id"] == "Tenant":
                raise InvalidMembership
            return await super().resolve(**binding)

    async with shared(engine) as (a, b), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        policy = Policy()
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        first = await enqueue(client, replace(a, policy=policy), monkeypatch, loopback[0])
        previous = TaskWorker(sessions, identity_provider=Suspended(a), policy=policy)
        await previous.tick()
        pending = list(previous.jobs.values())
        await asyncio.wait_for(blocked.wait(), timeout=10)
        with monkeypatch.context() as second:
            other = await enqueue(client, replace(b, policy=policy), second, loopback[0])
            current = TaskWorker(sessions, identity_provider=Current(a, b), policy=policy)
            running = asyncio.create_task(current.run())
            try:
                async with asyncio.timeout(15):
                    while True:
                        status = (await client.get(other + "/status")).json()["data"]["status"]
                        if status not in {"queued", "running"}:
                            break
                        await asyncio.sleep(.05)
                assert status == "succeeded"
            finally:
                current.stopping.set()
                await running
                release.set()
                await asyncio.gather(*pending)
                previous.text_pool.shutdown()
        assert (await client.get(first + "/result")).json()["data"]["error_code"] == "task_access_denied"
        assert len(loopback[1]) == 1


async def test_default_worker_process_dispatches_only_once(engine, monkeypatch, loopback):
    """正式启动方式只在生成的隔离数据库上读取同一份任务。"""
    async with shared(engine), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        admin = TenantAccess(await SingleUserIdentityProvider().current(), engine, policy=SingleUserPermissionPolicy())
        path = await enqueue(client, admin, monkeypatch, loopback[0])
        environment = dict(os.environ, DATABASE_URL=engine.url.render_as_string(hide_password=False),
                           S3_ENDPOINT_URL="http://127.0.0.1:1", S3_BUCKET_NAME="s02d-worker-test",
                           S3_ACCESS_KEY_ID="local", S3_SECRET_ACCESS_KEY="local",
                           S3_ORPHAN_CLEANUP_SCOPE="", OTEL_EXPORTER_OTLP_TRACES_ENDPOINT="")
        process = await asyncio.create_subprocess_exec(sys.executable, "-m", "app.task_worker", env=environment)
        try:
            async with asyncio.timeout(40):
                while process.returncode is None:
                    status = (await client.get(path + "/status")).json()["data"]["status"]
                    if status not in {"queued", "running"}:
                        break
                    await asyncio.sleep(.2)
            assert process.returncode is None
            assert status == "succeeded"
            assert len(loopback[1]) == 1
        finally:
            if process.returncode is None:
                process.terminate()
            await process.wait()


async def test_parallel_threads_keep_each_original_tenant(engine, monkeypatch, loopback):
    """同名用户并行执行，各自模型和任务只对本租户可见。"""
    async with shared(engine) as (a, b), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        policy = Policy()
        first = await enqueue(client, replace(a, policy=policy), monkeypatch, loopback[0])
        with monkeypatch.context() as second:
            other = await enqueue(client, replace(b, policy=policy), second, loopback[0])
            worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False),
                                identity_provider=Members(a, b), policy=policy)
            try:
                await drain(worker)
            finally:
                worker.text_pool.shutdown()
            assert (await client.get(other + "/status")).json()["data"]["status"] == "succeeded"
            assert (await client.get(first + "/status")).status_code == 404
        assert (await client.get(first + "/status")).json()["data"]["status"] == "succeeded"
        assert (await client.get(other + "/status")).status_code == 404
        assert len(loopback[1]) == 2


async def test_membership_lost_after_claim_prevents_first_request(engine, monkeypatch, loopback):
    """领取时资格有效，开始实际外发前原成员已失效。"""
    class Departed(Members):
        async def resolve(self, **binding):
            if not self.members:
                raise InvalidMembership
            member = await super().resolve(**binding)
            self.members.clear()
            return member

    async with shared(engine) as (a, _), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        policy = Policy()
        path = await enqueue(client, replace(a, policy=policy), monkeypatch, loopback[0])
        worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False), identity_provider=Departed(a), policy=policy)
        try:
            await drain(worker)
            assert not loopback[1]
            result = (await client.get(path + "/result")).json()["data"]
            assert result["error_code"] == "task_access_denied"
        finally:
            worker.text_pool.shutdown()


async def test_cancel_requires_current_operator_and_keeps_independent_admission(engine, monkeypatch, loopback):
    async with shared(engine) as (a, _), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        policy = Policy()
        owner = replace(a, policy=policy)
        path = await enqueue(client, owner, monkeypatch, loopback[0])
        independent = await enqueue(client, owner, monkeypatch, loopback[0])
        policy.level = ProjectAccess.READ
        denied = await client.post(path + "/cancel", json={})
        assert denied.status_code == 403, denied.text
        assert (await client.get(path + "/status")).json()["data"]["status"] == "queued"
        policy.level = ProjectAccess.OPERATE
        stopped = await client.post(path + "/cancel", json={})
        assert stopped.json()["data"]["effective_immediately"]
        worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False), identity_provider=Members(a), policy=policy)
        try:
            await drain(worker)
        finally:
            worker.text_pool.shutdown()
        assert (await client.get(path + "/status")).json()["data"]["status"] == "cancelled"
        assert (await client.get(independent + "/status")).json()["data"]["status"] == "succeeded"
        assert len(loopback[1]) == 1


@pytest.mark.parametrize("lost", ["write", "read", "membership"])
async def test_changed_access_after_last_request_discards_candidate(engine, monkeypatch, loopback, lost):
    """提供方已接收唯一请求，原成员在交付前失去资格；恢复后不再发或交付。"""
    endpoint, receipts = loopback

    class ActivePolicy(Policy):
        async def access_for(self, principal, project_id):
            if receipts and lost != "membership":
                return ProjectAccess.READ if lost == "write" else ProjectAccess.NONE
            return ProjectAccess.OPERATE

    class ActiveMembers(Members):
        async def resolve(self, **binding):
            if receipts and lost == "membership":
                raise InvalidMembership
            return await super().resolve(**binding)

    async with shared(engine) as (a, _), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        path = await enqueue(client, replace(a, policy=Policy()), monkeypatch, endpoint)
        worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False),
                            identity_provider=ActiveMembers(a), policy=ActivePolicy())
        try:
            await drain(worker)
            worker.identity_provider, worker.policy = Members(a), Policy()
            await drain(worker)
            result = (await client.get(path + "/result")).json()["data"]
            assert result["status"] == "failed"
            assert result["error_code"] == "task_access_denied"
            assert "创作完成" not in str(result)
            assert len(receipts) == 1
        finally:
            worker.text_pool.shutdown()


@pytest.mark.parametrize("outcome", [ProjectAccess.READ, ProjectAccess.OPERATE, "cancel"])
async def test_temporary_failure_rechecks_delivery_without_repeating_request(engine, monkeypatch, loopback, outcome):
    """实收后权限系统短暂离线，恢复时再决定同一结果能否交付。"""
    from app.core.permissions import PermissionUnavailable

    endpoint, receipts = loopback
    interrupted = asyncio.Event()
    restored = asyncio.Event()

    class FlakyPolicy(Policy):
        async def access_for(self, principal, project_id):
            if not receipts:
                return ProjectAccess.OPERATE
            if not restored.is_set():
                interrupted.set()
                raise PermissionUnavailable
            return outcome

    async with shared(engine) as (a, _), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        path = await enqueue(client, replace(a, policy=Policy()), monkeypatch, endpoint)
        worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False),
                            identity_provider=Members(a), policy=FlakyPolicy())
        job = asyncio.create_task(drain(worker))
        try:
            await asyncio.wait_for(interrupted.wait(), 5)
            async with asyncio.timeout(3):
                while True:
                    state = (await client.get(path + "/status")).json()["data"]
                    if state["stage"] == "checking_access" or job.done():
                        break
                    await asyncio.sleep(.02)
            assert state["status"] == "running" and state["stage"] == "checking_access"
            if outcome == "cancel":
                (await client.post(path + "/cancel", json={})).raise_for_status()
            else:
                restored.set()
            await asyncio.wait_for(asyncio.shield(job), 4)
            result = (await client.get(path + "/result")).json()["data"]
            if outcome == "cancel":
                assert result["status"] == "cancelled"
            elif outcome == ProjectAccess.READ:
                assert result["error_code"] == "task_access_denied"
            else:
                assert result["result"]["candidate"] == "创作完成"
            assert len(receipts) == 1
        finally:
            restored.set()
            await job
            worker.text_pool.shutdown()


@pytest.mark.parametrize("target_type", [None, "missing_image_slot", "character_look_image_slot", "unknown"])
async def test_worker_rejects_missing_target_before_loading_model(engine, target_type):
    """未完成归属的任务不能使用后台执行者的会话补齐业务目标。"""
    from app.models.task import Task
    from app.services.task_service import TaskService

    async with shared(engine) as (a, _):
        async with a.session() as db, db.begin():
            task = await TaskService(db).submit(kind="text_chat", snapshot={}, target_type=target_type,
                                                target_id="unknown" if target_type else None)
        worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False), identity_provider=Members(a), policy=Policy())
        try:
            await drain(worker)
            async with a.session() as db:
                row = await db.get(Task, task.id)
                assert row.error_code == "task_access_denied"
                assert row.started_at is None
        finally:
            worker.text_pool.shutdown()


async def test_private_receipt_follows_initiator_and_membership(engine, monkeypatch, loopback):
    """同一任务完成后，项目管理资格和同一用户的另一成员资格均不取得私人回执。"""
    from app.api.identity import get_identity_provider
    from app.core.identity import Principal, TenantMembership, UserIdentity

    def member(tenant, user, admin=False):
        return Principal(user=UserIdentity(user_id=user, display_name=user),
                         membership=TenantMembership(tenant_id=tenant, is_tenant_admin=admin))

    operator = member("Tenant", "A2")
    others = [member("Tenant", "A1", True), member("Tenant", "A3"), member("Tenant", "A4"),
              member("tenant", "B1", True), member("tenant", "A2", True)]

    class Directory:
        active = operator

        async def current(self):
            return self.active

        async def resolve(self, *, tenant_id, user_id):
            return next(p for p in [operator, *others]
                        if (p.membership.tenant_id, p.user.user_id) == (tenant_id, user_id))

    class Grants(Policy):
        async def access_for(self, principal, project_id):
            return {"A3": ProjectAccess.READ, "A4": ProjectAccess.NONE}.get(principal.user.user_id,
                                                                           ProjectAccess.OPERATE)

    members, grants = Directory(), Grants()
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: engine)
    monkeypatch.setitem(app.dependency_overrides, get_identity_provider, lambda: members)
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: grants)
    async with shared(engine) as (a, _), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        body = await setup_idea(replace(a, principal=operator, policy=grants), uuid4().hex, base_url=loopback[0])
        accepted = await client.post("/api/v1/text/idea/tasks", json=body.model_dump())
        task_id = accepted.raise_for_status().json()["data"]["task_id"]
        center = "/api/v1/film/tasks"
        path = f"{center}/{task_id}"
        worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False), identity_provider=members, policy=grants)
        try:
            members.active = others[-1]
            await drain(worker)
            for principal in others:
                members.active = principal
                listing = await client.get(center, params={"target_id": body.draft_id})
                assert listing.raise_for_status().json()["data"]["items"] == []
                for suffix in ("/status", "/result", "/events?cursor=1"):
                    assert (await client.get(path + suffix)).status_code == 404
            members.active = operator
            listing = await client.get(center, params={"target_id": body.draft_id})
            assert [item["task_id"] for item in listing.json()["data"]["items"]] == [task_id]
            result = (await client.get(path + "/result")).json()["data"]
            assert result["result"]["candidate"] == "创作完成"
            assert result["initiator_user_id"] == "A2"
            assert "succeeded" in (await client.get(path + "/events?cursor=1")).text
            assert len(loopback[1]) == 1
        finally:
            worker.text_pool.shutdown()


@pytest.mark.parametrize("cancel", [False, True])
async def test_simplification_rechecks_chapter_before_dispatch(engine, monkeypatch, loopback, cancel):
    from app.core.permissions import PermissionUnavailable

    class ChapterPolicy(Policy):
        async def allows(self, principal, action, resource):
            if resource.kind == "chapter" and action == "execute":
                if cancel:
                    raise PermissionUnavailable
                return False
            return await super().allows(principal, action, resource)

    async with shared(engine) as (a, _), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        path = await enqueue(client, replace(a, policy=Policy()), monkeypatch, loopback[0], simplify=True)
        worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False),
                            identity_provider=Members(a), policy=ChapterPolicy())
        job = asyncio.create_task(drain(worker))
        try:
            if cancel:
                async with asyncio.timeout(8):
                    while True:
                        state = (await client.get(path + "/status")).json()["data"]
                        if state["stage"] == "checking_access" or job.done():
                            break
                        await asyncio.sleep(.05)
                assert state["status"] == "running" and state["stage"] == "checking_access"
                (await client.post(path + "/cancel", json={})).raise_for_status()
            await asyncio.wait_for(job, 8)
            assert not loopback[1]
            result = (await client.get(path + "/result")).json()["data"]
            assert result["usage"] is None
            if cancel:
                assert result["status"] == "cancelled"
            else:
                assert result["error_code"] == "task_access_denied"
        finally:
            if not job.done():
                job.cancel()
            worker.text_pool.shutdown()
