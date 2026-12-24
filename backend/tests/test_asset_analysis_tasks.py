"""公开的资产任务入口贯穿真实 Worker 和结果读取。"""

import asyncio
import json
from dataclasses import replace

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.contracts.task_presentation import TaskResultPresentation
from app.core.db import Base
from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Actor, Costume, Project, Prop, Scene
from app.models.task import Task
from app.services.one_shot_agents import ASSET_ANALYSIS_AGENTS, ONE_SHOT_AGENTS
from app.task_worker import TaskWorker
from tests.one_shot_cutover import cutover_client
from tests.test_script_processing_agents import _MockChatModel


@pytest_asyncio.fixture
async def asset_task_client(tmp_path, monkeypatch):
    engine = create_async_engine(f'sqlite+aiosqlite:///{tmp_path / "asset-tasks.db"}')
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with sessions.begin() as db:
            db.add_all([
                Project(tenant_id="default", id="project", name="项目", style="真人都市"),
                Provider(tenant_id="default", id="provider", provider_key="openai", name="测试供应商",
                         api_key="secret", base_url="https://provider.invalid/v1"),
            ])
            await db.flush()
            db.add_all([
                Actor(tenant_id="default", id="asset", name="人物", project_id="project"), Scene(tenant_id="default", id="asset", name="场景"),
                Prop(tenant_id="default", id="asset", name="道具"), Costume(tenant_id="default", id="asset", name="服装"),
                Model(id="model", provider_id="provider", name="gpt-4o", category="text"),
            ])
            await db.flush()
            db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id="model"))

        async with cutover_client(sessions, monkeypatch) as client:
            yield client, sessions
    finally:
        await engine.dispose()


async def process_task(sessions, monkeypatch, candidates):
    model_output = json.dumps({"suggestions": candidates, "issues": ["可补充细节"]})
    monkeypatch.setattr("app.task_worker.build_langchain_chat", lambda **_: _MockChatModel(model_output))
    async with httpx.AsyncClient() as model_client:
        worker = TaskWorker(sessions, client=model_client)
        try:
            await worker.tick()
            await asyncio.gather(*list(worker.jobs.values()))
        finally:
            worker.text_pool.shutdown(wait=True)


@pytest.mark.asyncio
@pytest.mark.parametrize(("entity_type", "operation", "field", "value"), [
    ("actor", "character-portrait", "hair", "短发"),
    ("scene", "scene-info", "spatial_layout", "狭长走廊"),
    ("prop", "prop-info", "materials", "黄铜"),
    ("costume", "costume-info", "colors", "深蓝"),
])
async def test_asset_analysis_uses_new_task_chain(asset_task_client, monkeypatch, entity_type, operation, field, value):
    client, sessions = asset_task_client
    samples = {"actor": "留短发", "scene": "经过狭长走廊", "prop": "黄铜钥匙", "costume": "深蓝外套"}
    path = f"/api/v1/studio/entities/{entity_type}/asset/analysis/tasks"
    body = {"request_id": "analyze", "description": samples[entity_type], "context": "当前资产"}
    assert (await client.post(f"/api/v1/script-processing/analyze-{operation}-async", json=body)).status_code == 404
    accepted = await client.post(path, json=body)
    assert accepted.status_code == 201, accepted.text
    task_id = accepted.json()["data"]["task_id"]
    assert (await client.post(path, json=body)).json()["data"]["task_id"] == task_id
    assert (await client.post(path, json={**body, "description": "改变描述"})).status_code == 409

    inferred = {"field": "supplementary_info", "value": "可补充磨损细节", "source": "inferred", "evidence": ""}
    explicit = {"field": field, "value": value, "source": "explicit", "evidence": samples[entity_type]}
    await process_task(sessions, monkeypatch, [explicit, inferred])
    response = (await client.get(f"/api/v1/film/tasks/{task_id}/result")).json()["data"]
    assert response["status"] == "succeeded", response
    assert response["result"] == {"suggestions": [explicit, inferred], "issues": ["可补充细节"]}
    assert response["metadata"] == {"asset_type": entity_type, "asset_id": "asset"}
    task_page = (await client.get("/api/v1/film/tasks", params={"target_id": f"{entity_type}_image:asset"})).json()
    item, = task_page["data"]["items"]
    assert item["task_id"] == task_id and item["source"]["kind"] == entity_type
    assert item["project_id"] == ("project" if entity_type == "actor" else None)


@pytest.mark.asyncio
@pytest.mark.parametrize("violation", ["field", "duplicate", "evidence"])
async def test_asset_analysis_never_returns_unvalidated_candidates(asset_task_client, monkeypatch, violation):
    client, sessions = asset_task_client
    base = {"field": "hair", "value": "短发", "source": "explicit", "evidence": "短发"}
    invalid = {
        "field": [{**base, "field": "unknown"}], "duplicate": [base, base],
        "evidence": [{**base, "evidence": "原文没有这句话"}],
    }[violation]
    path = "/api/v1/studio/entities/actor/asset/analysis/tasks"
    response = await client.post(path, json={"request_id": "invalid-output", "description": "短发"})
    assert response.status_code == 201, response.text
    task_id = response.json()["data"]["task_id"]
    await process_task(sessions, monkeypatch, invalid)
    result = (await client.get(f"/api/v1/film/tasks/{task_id}/result")).json()["data"]
    assert result["status"] == "failed" and result["result"] is None


@pytest.mark.asyncio
async def test_task_details_keep_the_output_and_presentation_used_when_admitted(asset_task_client, monkeypatch):
    client, sessions = asset_task_client
    path = "/api/v1/studio/entities/actor/asset/analysis/tasks"
    request = {"request_id": "before-change", "description": "她留着短发"}
    original = await client.post(path, json=request)
    assert original.status_code == 201, original.text
    original_id = original.json()["data"]["task_id"]
    original_path = f"/api/v1/film/tasks/{original_id}/result"
    running = (await client.get(original_path)).json()["data"]
    assert running["result"] is None
    original_presentation = running["presentation"]
    suggestions, issues = original_presentation["sections"]
    assert (suggestions["kind"], suggestions["field"], suggestions["label"]) == ("list", "suggestions", "资产建议")
    assert [definition["field"] for definition in suggestions["fields"]] == ["field", "value", "source", "evidence"]
    assert suggestions["fields"][0]["value_labels"]["hair"] == "发型发色"
    assert suggestions["fields"][2]["value_labels"]["explicit"] == "原文明示"

    current = ASSET_ANALYSIS_AGENTS["actor"]
    changed = TaskResultPresentation.model_validate({"sections": [
        {**suggestions, "label": "新版资产建议", "fields": [
            {**suggestions["fields"][0], "value_labels": {"hair": "新版发型"}}, *suggestions["fields"][1:],
        ]}, issues,
    ]})
    updated = replace(current, version=2, presentation=changed)
    monkeypatch.setitem(ASSET_ANALYSIS_AGENTS, "actor", updated)
    monkeypatch.setitem(ONE_SHOT_AGENTS, (updated.key, updated.version), updated)
    candidate = {"field": "hair", "value": "短发", "source": "explicit", "evidence": "留着短发"}
    await process_task(sessions, monkeypatch, [candidate])
    second = await client.post(path, json={**request, "request_id": "after-change"})
    assert second.status_code == 201, second.text
    await process_task(sessions, monkeypatch, [candidate])

    old = (await client.get(original_path)).json()["data"]
    new = (await client.get(f"/api/v1/film/tasks/{second.json()['data']['task_id']}/result")).json()["data"]
    assert old["output_version"] == 1 and old["presentation"] == original_presentation
    assert new["output_version"] == 2 and new["presentation"] == changed.model_dump(mode="json")
    assert old["result"]["suggestions"] == new["result"]["suggestions"] == [candidate]
    assert "secret" not in json.dumps(old)


@pytest.mark.asyncio
async def test_historical_asset_result_without_a_presentation_remains_readable(asset_task_client, monkeypatch):
    client, sessions = asset_task_client
    accepted = await client.post("/api/v1/studio/entities/actor/asset/analysis/tasks",
                                 json={"request_id": "legacy", "description": "她留着短发"})
    task_id = accepted.json()["data"]["task_id"]
    candidate = {"field": "hair", "value": "短发", "source": "explicit", "evidence": "留着短发"}
    await process_task(sessions, monkeypatch, [candidate])
    async with sessions.begin() as db:
        row = await db.get(Task, task_id)
        row.input_snapshot = {key: value for key, value in row.input_snapshot.items() if key not in {"task_result_presentation", "agent_output_version"}}

    response = (await client.get(f"/api/v1/film/tasks/{task_id}/result")).json()["data"]
    assert response["output_version"] is None and response["result"]["suggestions"] == [candidate]
    assert response["presentation"]["sections"][0]["fields"][0]["value_labels"]["hair"] == "发型发色"


@pytest.mark.asyncio
async def test_recreating_actor_cannot_reclaim_analysis(asset_task_client, monkeypatch):
    """同一项目同一名称与编号的新对象只接受自己的任务。"""
    client, sessions = asset_task_client
    entities = "/api/v1/studio/entities/actor"
    path = entities + "/asset/analysis/tasks"
    body = {"request_id": "old", "description": "留短发", "context": "当前资产"}
    first = await client.post(path, json=body)
    assert first.status_code == 201, first.text
    task = first.json()["data"]["task_id"]
    blocked = await client.delete(entities + "/asset")
    assert blocked.status_code == 409 and "任务" in blocked.json()["detail"], blocked.text
    await process_task(sessions, monkeypatch, [])
    assert (await client.get(f"/api/v1/film/tasks/{task}/result")).json()["data"]["status"] == "succeeded"
    assert (await client.delete(entities + "/asset")).status_code == 200
    replacement = await client.post(entities, json={"id": "asset", "project_id": "project", "name": "人物"})
    assert replacement.status_code == 201, replacement.text
    for endpoint in ("status", "events", "result"):
        assert (await client.get(f"/api/v1/film/tasks/{task}/{endpoint}")).status_code == 404
    assert (await client.get("/api/v1/film/tasks")).json()["data"]["items"] == []
    assert (await client.post(path, json=body)).status_code == 409
    current = await client.post(path, json={**body, "request_id": "new"})
    assert current.status_code == 201, current.text
    assert current.json()["data"]["task_id"] != task
    candidate = {"field": "hair", "value": "短发", "source": "explicit", "evidence": "留短发"}
    await process_task(sessions, monkeypatch, [candidate])
    result = await client.get(f"/api/v1/film/tasks/{current.json()['data']['task_id']}/result")
    assert result.json()["data"]["status"] == "succeeded"
    assert (await client.get(f"/api/v1/film/tasks/{task}/status")).status_code == 404
