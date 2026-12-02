"""章节任务 API 与 Worker 使用同一次已受理操作。"""

import asyncio

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.v1.routes.film.task_status import router as task_router
from app.api.v1.routes.studio.chapters import router as chapter_router
from app.core.db import Base
from app.dependencies import get_db
from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Chapter, Project
from app.task_worker import TaskWorker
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
    finally:
        await engine.dispose()
