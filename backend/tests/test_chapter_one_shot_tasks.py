"""章节任务 API 与 Worker 使用同一次已受理操作。"""

import asyncio
import json
from contextlib import asynccontextmanager
from threading import Event
from time import perf_counter
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.v1.routes.film.task_status import router as task_router
from app.api.v1.routes.studio.chapters import router as chapter_router
from app.core.db import Base
from app.core.integrations.media_provider import ProviderDataError
from app.dependencies import get_db
from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Chapter, Project
from app.task_worker import TaskWorker
from tests.services.test_task_mysql import isolated_database_url
from tests.test_script_processing_agents import _MockChatModel


@pytest.mark.asyncio
async def test_chapter_simplification_runs_without_old_route_or_dispatch(tmp_path, monkeypatch):
    engine = create_async_engine(f'sqlite+aiosqlite:///{tmp_path / "tasks.db"}')
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with sessions.begin() as db:
            db.add_all([
                Project(id="project", name="项目", style="真人都市"),
                Provider(id="provider", provider_key="openai", name="测试供应商", api_key="test-secret",
                         base_url="https://provider.invalid/v1"),
            ])
            await db.flush()
            db.add_all([
                Chapter(id="chapter", project_id="project", index=1, title="章节"),
                Model(id="model", provider_id="provider", name="gpt-4o", category="text"),
            ])
            await db.flush()
            db.add(ModelSettings(id=1, default_text_model_id="model"))

        async def database():
            async with sessions.begin() as db:
                yield db

        def legacy_dispatch(*_args):
            pytest.fail("新任务调用了旧分派")

        monkeypatch.setattr("app.task_worker.generate_script_result", legacy_dispatch)
        monkeypatch.setattr("app.task_worker.build_langchain_chat", lambda **_: _MockChatModel(
            '{"simplified_script_text":"雨停了。","simplification_summary":"保留天气转折。"}'))
        app = FastAPI()
        app.include_router(chapter_router, prefix="/api/v1/studio/chapters")
        app.include_router(task_router, prefix="/api/v1/film")
        app.dependency_overrides[get_db] = database

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            path = "/api/v1/studio/chapters/chapter/simplification/tasks"
            body = {"request_id": "simplify-once", "script_text": "下了一整晚的雨，终于停了。"}
            assert (await client.post("/api/v1/script-processing/simplify-script-async", json=body)).status_code == 404
            assert (await client.post(path, json={**body, "script_text": "   "})).status_code == 422
            accepted = await client.post(path, json=body)
            assert accepted.status_code == 201, accepted.text
            task_id = accepted.json()["data"]["task_id"]
            replay = await client.post(path, json=body)
            assert replay.json()["data"]["task_id"] == task_id
            assert (await client.post(path, json={**body, "script_text": "改文"})).status_code == 409
            busy = await client.post(path, json={**body, "request_id": "different-request", "script_text": "改文"})
            assert busy.status_code == 409 and busy.json()["detail"] == "task_target_busy"

            async with httpx.AsyncClient() as model_client:
                worker = TaskWorker(sessions, client=model_client)
                try:
                    await worker.tick()
                    await asyncio.gather(*list(worker.jobs.values()))
                finally:
                    worker.text_pool.shutdown(wait=True)

            status_path = f"/api/v1/film/tasks/{task_id}/status"
            assert (await client.get(status_path)).json()["data"]["supported_events"] == ["task.status"]
            events_path = f"/api/v1/film/tasks/{task_id}/events"
            events = await client.get(events_path)
            assert events.status_code == 200 and events.headers["content-type"].startswith("text/event-stream")
            records = [json.loads(line.removeprefix("data: ")) for line in events.text.splitlines()
                       if line.startswith("data: ")]
            assert [entry["payload"]["status"] for entry in records] == ["queued", "running", "succeeded"]
            assert [entry["cursor"] for entry in records] == [1, 2, 3]
            resumed = await client.get(events_path, headers={"Last-Event-ID": "2"})
            assert resumed.text.count("data: ") == 1 and "id: 3\n" in resumed.text
            assert (await client.get(f"{events_path}?cursor=3")).text == ""

            response = await client.get(f"/api/v1/film/tasks/{task_id}/result")
            assert response.status_code == 200
            data = response.json()["data"]
            assert data["status"] == "succeeded", data
            assert data["result"] == {"simplified_script_text": "雨停了。", "simplification_summary": "保留天气转折。"}
            assert data["operation_key"] == "script_simplify"
            assert data["output_version"] == 1
            assert data["metadata"] == {"chapter_id": "chapter"}
            assert "test-secret" not in response.text and body["script_text"] not in response.text
            next_request = await client.post(path, json={**body, "request_id": "new-input", "script_text": "改文"})
            assert next_request.status_code == 201 and next_request.json()["data"]["task_id"] != task_id

            cancel_path = "/api/v1/film/tasks/" + next_request.json()["data"]["task_id"]
            cancelled = await client.post(cancel_path + "/cancel", json={})
            assert cancelled.json()["data"]["status"] == "cancelled"
            replay_cancelled = await client.get(cancel_path + "/events", params={"cursor": 1})
            assert replay_cancelled.text.count("data: ") == 1
            assert '"status":"cancelled"' in replay_cancelled.text

            def model_failure(**_):
                raise ProviderDataError("model_configuration_changed")

            monkeypatch.setattr("app.task_worker.build_langchain_chat", model_failure)
            failure = await client.post(path, json={**body, "request_id": "failure"})
            assert failure.status_code == 201, failure.text
            failure_path = "/api/v1/film/tasks/" + failure.json()["data"]["task_id"]
            async with httpx.AsyncClient() as model_client:
                worker = TaskWorker(sessions, client=model_client)
                try:
                    await worker.tick()
                    await asyncio.gather(*list(worker.jobs.values()))
                finally:
                    worker.text_pool.shutdown(wait=True)
            events = await client.get(failure_path + "/events", params={"cursor": 2})
            assert events.text.count("data: ") == 1 and '"status":"failed"' in events.text
            failed = (await client.get(failure_path + "/result")).json()["data"]
            assert failed["status"] == "failed" and failed["error_code"]
    finally:
        await engine.dispose()


@asynccontextmanager
async def task_subscription(app, path, *, after=None):
    """Send SSE frames as ASGI receives them, without httpx's response buffering."""
    incoming, outgoing = asyncio.Queue(), asyncio.Queue()
    await incoming.put({"type": "http.request", "body": b""})
    headers = [] if after is None else [(b"last-event-id", str(after).encode())]
    scope = {"type": "http", "asgi": {"version": "3.0", "spec_version": "2.3"}, "http_version": "1.1",
             "method": "GET", "path": path, "query_string": b"", "headers": headers,
             "scheme": "http", "server": ("test", 80), "client": ("test", 1234)}
    request = asyncio.create_task(app(scope, incoming.get, outgoing.put))
    seen = []

    async def read():
        """Ignore heartbeat comments and assert the public SSE framing."""
        async with asyncio.timeout(5):
            while True:
                frame = await outgoing.get()
                if frame["type"] == "http.response.start":
                    assert frame["status"] == 200
                    continue
                body = frame["body"].decode()
                if not body:
                    return None
                if body.startswith(":"):
                    continue
                lines = body.splitlines()
                value = json.loads(lines[2].removeprefix("data: "))
                assert lines[:2] == [f"id: {value['cursor']}", f"event: {value['type']}"]
                seen.append(value["cursor"])
                return value

    try:
        yield read, seen
    finally:
        await incoming.put({"type": "http.disconnect"})
        await asyncio.wait_for(request, 5)


@pytest.mark.integration
@pytest.mark.asyncio
async def test_mysql_task_subscribers_resume_while_worker_is_running(monkeypatch):
    suffix = uuid4().hex
    chapter_id, project_id, provider_id, model_id = (f"{key}-{suffix}" for key in ("c", "p", "m", "model"))
    engine = create_async_engine(isolated_database_url(), isolation_level="READ COMMITTED")
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    class PausedModel(_MockChatModel):
        def _generate(self, *args, **kwargs):
            assert release_worker.wait(15), "worker did not receive test release"
            return super()._generate(*args, **kwargs)

    release_worker = Event()
    previous_model_id = None
    monkeypatch.setattr("app.task_worker.build_langchain_chat", lambda **_: PausedModel(
        '{"simplified_script_text":"雨停了。","simplification_summary":"保留天气转折。"}'))

    app = FastAPI()
    app.include_router(chapter_router, prefix="/api/v1/studio/chapters")
    app.include_router(task_router, prefix="/api/v1/film")

    async def database():
        async with sessions.begin() as db:
            yield db

    app.dependency_overrides[get_db] = database
    try:
        async with sessions.begin() as db:
            db.add_all([
                Project(id=project_id, name="项目", style="真人都市"),
                Provider(id=provider_id, provider_key="openai", name=f"测试供应商-{suffix}", api_key="test-secret",
                         base_url="https://provider.invalid/v1"),
            ])
            await db.flush()
            db.add_all([Chapter(id=chapter_id, project_id=project_id, index=1, title="章节"),
                        Model(id=model_id, provider_id=provider_id, name="gpt-4o", category="text")])
            await db.flush()
            settings = await db.get(ModelSettings, 1)
            previous_model_id = settings.default_text_model_id if settings else None
            if settings is None:
                db.add(ModelSettings(id=1, default_text_model_id=model_id))
            else:
                settings.default_text_model_id = model_id

        async with (httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
                    httpx.AsyncClient() as model_client):
            accepted = await client.post(f"/api/v1/studio/chapters/{chapter_id}/simplification/tasks", json={
                "request_id": suffix, "script_text": "下了一整晚的雨，终于停了。",
            })
            assert accepted.status_code == 201, accepted.text
            task_path = "/api/v1/film/tasks/" + accepted.json()["data"]["task_id"]
            events_path = task_path + "/events"
            worker = TaskWorker(sessions, client=model_client)
            jobs = []
            try:
                async with task_subscription(app, events_path) as (read, seen):
                    queued = await read()
                    assert queued["payload"]["status"] == "queued"
                    started = perf_counter()
                    await worker.tick()
                    jobs = list(worker.jobs.values())
                    tick_ms = (perf_counter() - started) * 1000
                    running = await read()
                    assert running["payload"]["status"] == "running"
                    running_ms = (perf_counter() - started) * 1000
                assert seen == [1, 2]
                assert (await client.get(task_path + "/status")).json()["data"]["status"] == "running"
                async with (task_subscription(app, events_path, after=1) as (observe, full_tail),
                            task_subscription(app, events_path, after=2) as (resume, resumed_tail)):
                    replay_started = perf_counter()
                    assert await observe() == running
                    replay_ms = (perf_counter() - replay_started) * 1000
                    completed_at = perf_counter()
                    release_worker.set()
                    first, second = await asyncio.gather(observe(), resume())
                    terminal_ms = (perf_counter() - completed_at) * 1000
                    assert first == second and first["payload"]["status"] == "succeeded"
                    assert first["payload"]["progress"] == 100
                    result = (await client.get(task_path + "/result")).json()["data"]
                    assert result["result"] == {"simplified_script_text": "雨停了。", "simplification_summary": "保留天气转折。"}
                    assert await observe() is None and await resume() is None
                    assert full_tail == [2, 3] and resumed_tail == [3]
                    print(f"Task SSE worker tick={tick_ms:.1f}ms running visibility={running_ms:.1f}ms "
                          f"one-event replay={replay_ms:.1f}ms two-subscriber terminal visibility={terminal_ms:.1f}ms")
            finally:
                release_worker.set()
                await asyncio.gather(*jobs)
                worker.text_pool.shutdown(wait=True)
    finally:
        async with sessions.begin() as db:
            settings = await db.get(ModelSettings, 1)
            if settings is not None and settings.default_text_model_id == model_id:
                settings.default_text_model_id = previous_model_id
        await engine.dispose()
