"""章节任务 API 与 Worker 使用同一次已受理操作。"""

import asyncio
import json
from hashlib import sha256

import httpx
import pytest
import pytest_asyncio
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


@pytest_asyncio.fixture
async def chapter_task_client(tmp_path, monkeypatch):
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
        app = FastAPI()
        app.include_router(chapter_router, prefix="/api/v1/studio/chapters")
        app.include_router(task_router, prefix="/api/v1/film")
        app.dependency_overrides[get_db] = database

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            yield client, sessions
    finally:
        await engine.dispose()


async def execute_chapter_tasks(sessions, monkeypatch, generated):
    """用可控模型响应驱动真实 Worker。"""
    monkeypatch.setattr("app.task_worker.build_langchain_chat", lambda **_: _MockChatModel(json.dumps(generated)))
    async with httpx.AsyncClient() as model_client:
        worker = TaskWorker(sessions, client=model_client)
        try:
            await worker.tick()
            await asyncio.gather(*list(worker.jobs.values()))
        finally:
            worker.text_pool.shutdown(wait=True)


@pytest.mark.asyncio
async def test_chapter_simplification_runs_without_old_route_or_dispatch(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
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

    await execute_chapter_tasks(sessions, monkeypatch, {
        "simplified_script_text": "雨停了。", "simplification_summary": "保留天气转折。",
    })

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


@pytest.mark.asyncio
async def test_chapter_consistency_and_optimization_run_without_legacy_dispatch(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    check_path = "/api/v1/studio/chapters/chapter/consistency-check/tasks"
    repair_path = "/api/v1/studio/chapters/chapter/optimization/tasks"
    text = "灯已坏却发着光。雨停了。"
    check_body = {"request_id": "check-source", "script_text": text, "source_explanations": []}
    assert (await client.post("/api/v1/script-processing/check-consistency-async", json=check_body)).status_code == 404
    assert (await client.post("/api/v1/script-processing/optimize-script-async", json=check_body)).status_code == 404
    accepted = await client.post(check_path, json=check_body)
    assert accepted.status_code == 201, accepted.text
    check_id = accepted.json()["data"]["task_id"]
    await execute_chapter_tasks(sessions, monkeypatch, {
        "has_issues": True, "issues": [{
            "issue_type": "fact", "classification": "contradiction", "excerpt": "灯已坏却发着光。",
            "description": "灯的状态矛盾", "suggestion": "改为灯已熄灭",
        }],
    })
    check = (await client.get(f"/api/v1/film/tasks/{check_id}/result")).json()["data"]
    assert check["status"] == "succeeded", check
    assert check["result"]["source_version"] == sha256(text.encode()).hexdigest()
    issue, = check["result"]["issues"]
    assert issue["description"] == "灯的状态矛盾" and issue["excerpt"] == "灯已坏却发着光。"

    repair = {
        **check_body, "request_id": "repair-source",
        "consistency": {**check["result"], "issues": [{**issue, "resolution": "repair", "instruction": ""}]},
    }
    assert (await client.post(repair_path, json={**repair, "script_text": "已经改文。"})).status_code == 409
    missing_selection = {**repair, "consistency": {**repair["consistency"], "issues": []}}
    assert (await client.post(repair_path, json=missing_selection)).status_code == 422
    accepted = await client.post(repair_path, json=repair)
    assert accepted.status_code == 201, accepted.text
    repair_id = accepted.json()["data"]["task_id"]
    edited = await client.patch("/api/v1/studio/chapters/chapter", json={"raw_text": "另一入口改文。"})
    assert edited.is_success, edited.text
    await execute_chapter_tasks(sessions, monkeypatch, {"optimized_script_text": "灯已熄灭。雨停了。", "change_summary": "修复状态矛盾"})
    output = (await client.get(f"/api/v1/film/tasks/{repair_id}/result")).json()["data"]
    assert output["status"] == "succeeded", output
    assert output["result"]["source_text"] == text
    assert output["result"]["optimized_script_text"] == "灯已熄灭。雨停了。"
    assert output["result"]["change_summary"] == "修复状态矛盾"

    extra = await client.post(repair_path, json={**repair, "request_id": "out-of-scope"})
    assert extra.status_code == 201, extra.text
    await execute_chapter_tasks(sessions, monkeypatch, {"optimized_script_text": "灯已熄灭。天晴了。", "change_summary": "越界改文"})
    invalid_id = extra.json()["data"]["task_id"]
    failed = (await client.get(f"/api/v1/film/tasks/{invalid_id}/result")).json()["data"]
    assert failed["status"] == "failed" and failed["result"] is None
