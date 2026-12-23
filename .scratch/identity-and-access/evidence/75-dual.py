"""S02d V6 一次性实验，运行条件见第 75 票。只对临时空库和本机临时桶使用。"""
import asyncio
from contextlib import AsyncExitStack, asynccontextmanager
from http.server import ThreadingHTTPServer
import os
from threading import Thread
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.identity import get_identity_provider
from app.api.permissions import get_permission_policy
from app.config import settings
from app.core.identity import Principal, TenantMembership, UserIdentity
from app.core.tenant_access import TenantAccess
from app.main import create_app
from app.dependencies import get_db
from app.services.file_cleanup import FileCleaner
from app.task_worker import TaskWorker
from tests.agent_validation.controlled import provider
from tests.isolated_mysql import isolated_mysql_url
from tests.test_task_admission import Policy


class Member:
    def __init__(self, tag):
        self.subject = Principal(user=UserIdentity(user_id="user-" + tag, display_name=tag),
                                 membership=TenantMembership(tenant_id="tenant-" + tag, is_tenant_admin=True))

    async def current(self):
        return self.subject

    async def resolve(self, *, tenant_id, user_id):
        assert tenant_id == self.subject.membership.tenant_id and user_id == self.subject.user.user_id
        return self.subject


@asynccontextmanager
async def workspace(side, tag):
    """装配层提供独立引擎。相同的 get_tenant_db 和 TaskWorker 从可信主体绑定存储。"""
    base = isolated_mysql_url(os.environ["JELLYFISH_TEST_MYSQL_URL"])
    endpoint = urlsplit(settings.s3_endpoint_url or "")
    if (base.host != "127.0.0.1" or base.database != "jellyfish_check_s02d_75_a"
            or endpoint.scheme != "http" or endpoint.hostname != "127.0.0.1" or not endpoint.port
            or settings.s3_bucket_name != "s02d75-test" or settings.s3_base_path != "s02d75"
            or settings.database_url != "sqlite+aiosqlite:///:memory:" or settings.s3_orphan_cleanup_scope):
        raise ValueError("仅可使用 V6 临时装配")
    engine = create_async_engine(base.set(database=base.database[:-1] + side), isolation_level="READ COMMITTED")
    member, policy = Member(tag), Policy()
    app = create_app()
    app.dependency_overrides.update({get_db: lambda: engine, get_permission_policy: lambda: policy,
                                     get_identity_provider: lambda: member})
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1/") as client:
            yield client, member, policy, engine
    finally:
        await engine.dispose()


async def request(client, method, path, **kwargs):
    response = await client.request(method, path, **kwargs)
    assert response.is_success, (path, response.status_code, response.text)
    return response.json()["data"]


async def setup(client, tag, key):
    await request(client, "POST", "studio/projects", json=dict(id=key, name=tag, style="真人都市"))
    await request(client, "POST", "studio/chapters", json=dict(
        id=key, project_id=key, index=1, title=tag, raw_text="初稿", request_id="create-" + key))
    chapter = "studio/chapters/" + key
    original = await request(client, "GET", chapter)
    body = dict(raw_text=tag, request_id=key, expected_basis_version=original["basis_version"])
    await request(client, "PATCH", chapter, json=body)
    await request(client, "PATCH", chapter, json=body)
    await request(client, "POST", "studio/entities/actor", json=dict(id=key, project_id=key, name=tag))
    file = await request(client, "POST", "studio/files/upload", files={"file": ("same.png", tag.encode(), "image/png")},
                         data={"project_id": key, "usage_kind": "upload"})
    await request(client, "POST", f"studio/entities/actor/{key}/images", json={"file_id": file["id"]})
    return file["id"]


async def check(client, tag, key, file, other):
    assert (await request(client, "GET", "studio/projects/" + key))["name"] == tag
    chapter = "studio/chapters/" + key
    saved = await request(client, "GET", chapter)
    receipt = await request(client, "GET", chapter + "/receipts/" + key)
    assert saved["raw_text"] == receipt["raw_text"] == tag
    assert saved["basis_version"] == receipt["basis_version"]
    records = await request(client, "GET", chapter + "/history")
    assert len(records) == 2 and records[0]["saved_by"] == "user-" + tag
    actor = "studio/entities/actor/" + key
    assert (await request(client, "GET", actor))["name"] == tag
    images = await request(client, "GET", actor + "/images")
    # 首次创建会预留空图片槽位，仅比较真实文件关联。
    assert [row["file_id"] for row in images["items"] if row["file_id"]] == [file]
    assert (await client.get(f"studio/files/{file}/download")).content == tag.encode()
    assert (await client.get(f"studio/files/{other}/download")).status_code == 404
    return saved["basis_version"]


async def exercise(space, tag, key):
    client = space[0]
    calls = []
    cases = iter([('{"candidate":"' + tag + '完稿"}', 'stop')] * 3)
    with ThreadingHTTPServer(("127.0.0.1", 0), provider(calls, cases)) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            await request(client, "POST", "llm/providers", json=dict(
                id=key, provider_key="openai", name=tag, api_key="local", status="active",
                base_url=f"http://127.0.0.1:{server.server_port}/v1"))
            await request(client, "POST", "llm/models", json=dict(id=key, provider_id=key, name="text", category="text"))
            await request(client, "PUT", "llm/model-settings", json=dict(default_text_model_id=key))
            body = dict(project_id=key, draft_id="draft-" + key, request_id=key, idea=tag, draft="初稿")
            accepted = await request(client, "POST", "text/idea/tasks", json=body)
            path = "film/tasks/" + accepted["task_id"]
            await restart(space, path)
            result = await request(client, "GET", path + "/result")
            assert result["result"]["candidate"] == tag + "完稿", result
            assert (await request(client, "POST", "text/idea/tasks", json=body))["task_id"] == accepted["task_id"]
            assert len(calls) == 1 and tag in str(calls[0]["request"])
            return path
        finally:
            await asyncio.to_thread(server.shutdown)
            thread.join()


async def restart(space, path):
    """受理后先真实占位，阻塞第一次恢复，再由新 Worker 重启接管。"""
    client, member, policy, engine = space
    reserved, release = asyncio.Event(), asyncio.Event()

    class WaitForRestart:
        async def resolve(self, **binding):
            reserved.set()
            await release.wait()
            return await member.resolve(**binding)

    sessions = async_sessionmaker(engine, expire_on_commit=False)
    old = TaskWorker(sessions, identity_provider=WaitForRestart(), policy=policy)
    await old.tick()
    jobs = list(old.jobs.values())
    try:
        await asyncio.wait_for(reserved.wait(), 10)
        fresh = TaskWorker(sessions, identity_provider=member, policy=policy)
        task = asyncio.create_task(fresh.run())
        try:
            async with asyncio.timeout(25):
                while True:
                    state = await request(client, "GET", path + "/status")
                    if state["status"] not in ("running", "queued"):
                        break
                    await asyncio.sleep(.1)
            assert state["status"] == "succeeded", state
        finally:
            fresh.stopping.set()
            await task
    finally:
        release.set()
        await asyncio.gather(*jobs)
        old.text_pool.shutdown()


async def inspect_task(client, path, other):
    result = await request(client, "GET", path + "/result")
    events = await client.get(path + "/events?cursor=0")
    assert events.status_code == 200 and path.split("/")[-1] in events.text and "succeeded" in events.text
    for endpoint in ("/result", "/events", "/status"):
        assert (await client.get(other + endpoint)).status_code == 404
    return result, events.text


async def interrupt_save(space, key, basis):
    """仅在甲库注入写回执失败，核实同事务正文及历史一并回滚。"""
    from sqlalchemy.exc import DBAPIError

    client, _, _, engine = space
    trigger = "v6_" + key
    failed = "failed-" + key
    async with engine.begin() as connection:
        await connection.exec_driver_sql(f"""CREATE TRIGGER {trigger} BEFORE INSERT ON chapter_save_receipts
            FOR EACH ROW BEGIN IF NEW.request_id = '{failed}' THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='V6 interrupted'; END IF; END""")
    path = "studio/chapters/" + key
    try:
        try:
            await client.patch(path, json=dict(request_id=failed, expected_basis_version=basis, raw_text="失败"))
        except DBAPIError as error:
            assert "V6 interrupted" in str(error)
        else:
            raise AssertionError("未触发回执故障")
    finally:
        async with engine.begin() as connection:
            await connection.exec_driver_sql(f"DROP TRIGGER {trigger}")
    assert await request(client, "GET", path + "/receipts/" + failed) is None


async def cleanup(space):
    from app.core.contracts.storage import StoredFileMissing

    client, member, policy, engine = space
    item = await request(client, "POST", "studio/files/upload", files={"file": ("unused.png", b"unused", "image/png")})
    store = TenantAccess(member.subject, engine, policy=policy).storage
    key = "files/" + item["id"] + ".png"
    assert await store.download_file(key=key) == b"unused"
    await request(client, "DELETE", "studio/files/" + item["id"])
    await FileCleaner(async_sessionmaker(engine)).run_once()
    try:
        await store.get_file_info(key=key)
    except StoredFileMissing:
        return
    raise AssertionError("待删除对象仍在")


async def main():
    key = uuid4().hex
    tags = ("甲" + key[:6], "乙" + key[:6])
    async with AsyncExitStack() as stack:
        spaces = [await stack.enter_async_context(workspace(side, tag)) for side, tag in zip("ab", tags)]
        clients = [s[0] for s in spaces]
        files = await asyncio.gather(*(setup(c, t, key) for c, t in zip(clients, tags)))
        bases = await asyncio.gather(*(check(c, t, key, f, o) for c, t, f, o in zip(clients, tags, files, reversed(files))))
        assert bases[0] != bases[1]
        print(key, tags, files, bases)
        paths = await asyncio.gather(*(exercise(s, t, key) for s, t in zip(spaces, tags)))
        print(paths)
        before = await asyncio.gather(*(inspect_task(c, p, o) for c, p, o in zip(clients, paths, reversed(paths))))

        await interrupt_save(spaces[0], key, bases[0])
        await cleanup(spaces[0])

    async with AsyncExitStack() as stack:
        for side, tag, f, other, path, wrong, basis, snapshot in zip(
            "ab", tags, files, reversed(files), paths, reversed(paths), bases, before
        ):
            client, *_ = await stack.enter_async_context(workspace(side, tag))
            assert await check(client, tag, key, f, other) == basis
            assert await inspect_task(client, path, wrong) == snapshot
            assert await request(client, "GET", f"studio/chapters/{key}/receipts/failed-{key}") is None
        print("V6 passed")


if __name__ == "__main__":
    asyncio.run(main())
