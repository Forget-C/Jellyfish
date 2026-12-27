"""章节任务 API 与 Worker 使用同一次已受理操作。"""

import asyncio
import json
from contextlib import asynccontextmanager
from dataclasses import replace
from hashlib import sha256
from threading import Event
from time import perf_counter
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.db import Base
from app.core.integrations.media_provider import ProviderDataError
from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Chapter, Project
from app.models.task import Task
from app.task_worker import TaskWorker
from tests.chapter_save import save_chapter
from tests.one_shot_cutover import cutover_client
from tests.services.test_task_mysql import isolated_database_url
from tests.test_script_processing_agents import _MockChatModel as MockChatModel


class _MockChatModel(MockChatModel):
    def _generate(self, *args, **kwargs):
        result = super()._generate(*args, **kwargs)
        result.generations[0].message.response_metadata["finish_reason"] = "stop"
        return result

    def bind_tools(self, tools, **kwargs):
        return self.bind(tools=tools)



@pytest_asyncio.fixture
async def chapter_task_client(request, tmp_path, monkeypatch):
    mysql = getattr(request, "param", None) == "mysql"
    url = isolated_database_url() if mysql else f'sqlite+aiosqlite:///{tmp_path / "tasks.db"}'
    engine = create_async_engine(url, isolation_level="READ COMMITTED" if mysql else None)
    suffix = "-" + uuid4().hex if mysql else ""
    provider_id, model_id, chapter_id, project_id = (key + suffix for key in ("provider", "model", "chapter", "project"))
    previous_model_id = None
    try:
        if not mysql:
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with sessions.begin() as db:
            db.add_all([
                Project(tenant_id="default", id=project_id, name="项目", style="真人都市"),
                Provider(tenant_id="default", id=provider_id, provider_key="openai", name=f"测试供应商{suffix}", api_key="test-secret",
                         base_url="https://provider.invalid/v1"),
            ])
            await db.flush()
            db.add_all([
                Chapter(id=chapter_id, project_id=project_id, index=1, title="章节", raw_text="旧文" if getattr(request, "param", None) == "legacy" else ""),
                Model(id=model_id, provider_id=provider_id, name="gpt-4o", category="text"),
            ])
            await db.flush()
            settings = await db.get(ModelSettings, 1)
            if settings is None:
                db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id=model_id))
            else:
                previous_model_id = settings.default_text_model_id
                settings.default_text_model_id = model_id

        async with cutover_client(sessions, monkeypatch) as client:
            client.chapter_path = f"/api/v1/studio/chapters/{chapter_id}"
            client.model_id, client.provider_id = model_id, provider_id
            yield client, sessions
    finally:
        if mysql:
            async with sessions.begin() as db:
                settings = await db.get(ModelSettings, 1)
                if settings is not None and settings.default_text_model_id == model_id:
                    settings.default_text_model_id = previous_model_id
        await engine.dispose()


async def execute_chapter_tasks(sessions, monkeypatch, generated, *, model_factory=None, policy=None):
    """用可控模型响应驱动真实 Worker。"""
    monkeypatch.setattr("app.task_worker.build_langchain_chat", model_factory or (lambda **_: _MockChatModel(json.dumps(generated))))
    async with httpx.AsyncClient() as model_client:
        worker = TaskWorker(sessions, client=model_client, policy=policy)
        try:
            await worker.tick()
            await asyncio.gather(*list(worker.jobs.values()))
        finally:
            worker.text_pool.shutdown(wait=True)


@pytest.mark.asyncio
async def test_unsaved_text_simplification_replays_one_task(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = "/api/v1/text/simplification/tasks"
    body = {"request_id": "draft-submit", "script_text": "未保存的原文。"}
    first, second = await asyncio.gather(client.post(path, json=body), client.post(path, json=body))
    assert first.status_code == second.status_code == 201
    task_id = first.json()["data"]["task_id"]
    assert second.json()["data"]["task_id"] == task_id
    assert (await client.post(path, json={**body, "script_text": "修改过的原文"})).status_code == 409
    await execute_chapter_tasks(sessions, monkeypatch, {"simplified_script_text": "原文。", "simplification_summary": "精简"})
    result = (await client.get(f"/api/v1/film/tasks/{task_id}/result")).json()["data"]
    assert result["result"]["simplified_script_text"] == "原文。"


@pytest.mark.asyncio
async def test_chapter_simplification_runs_without_old_route_or_dispatch(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = "/api/v1/text/simplification/tasks"
    body = {"chapter_id": "chapter", "request_id": "simplify-once", "script_text": "下了一整晚的雨，终于停了。"}
    assert (await client.post("/api/v1/script-processing/simplify-script-async", json=body)).status_code == 404
    assert (await client.post(f"{client.chapter_path}/simplification/tasks", json=body)).status_code == 404
    assert (await client.post(path, json={**body, "script_text": "   "})).status_code == 422
    accepted = await client.post(path, json=body)
    assert accepted.status_code == 201, accepted.text
    task_id = accepted.json()["data"]["task_id"]
    active = await client.get("/api/v1/film/tasks", params=[
        ("target_type", "script_simplification"), ("target_id", "chapter"),
        ("statuses", "queued"), ("statuses", "running"),
    ])
    assert [task["task_id"] for task in active.json()["data"]["items"]] == [task_id]
    replay = await client.post(path, json=body)
    assert replay.json()["data"]["task_id"] == task_id
    assert (await client.post(path, json={**body, "script_text": "改文"})).status_code == 409
    busy = await client.post(path, json={**body, "request_id": "different-request", "script_text": "改文"})
    assert busy.status_code == 409 and busy.json()["detail"] == "task_target_busy"

    await execute_chapter_tasks(sessions, monkeypatch, {
        "simplified_script_text": "雨停了。", "simplification_summary": "保留天气转折。",
    })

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
    assert data["metadata"] == {"chapter_id": "chapter", "source_version": sha256(body["script_text"].encode()).hexdigest()}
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
    # 首页、项目筛选与任务中心使用同一私人输入范围。
    projects = "/api/v1/studio/projects"
    pending = projects + "?stage=pending"
    assert (await client.get(pending)).json()["data"]["pagination"]["total"] == 1
    assert (await client.get(projects + "/project")).json()["data"]["facts"]["failed"] == 1
    switch_author(client, monkeypatch)
    assert (await client.get(failure_path + "/status")).status_code == 404
    assert (await client.get(pending)).json()["data"]["pagination"]["total"] == 0
    assert (await client.get(projects + "/project")).json()["data"]["facts"]["failed"] == 0



@pytest.mark.asyncio
@pytest.mark.parametrize("chapter_id", [None, "chapter"])
async def test_chapter_consistency_and_optimization_run_without_legacy_dispatch(chapter_task_client, monkeypatch, chapter_id):
    client, sessions = chapter_task_client
    check_path = "/api/v1/text/consistency-check/tasks"
    repair_path = "/api/v1/text/optimization/tasks"
    text = "灯已坏却发着光。雨停了。他来了。"
    notes = [{"id": "note", "text": "他是林渡。", "excerpt": "他来了。", "policy_version": 2,
              "source_version": sha256(text.encode()).hexdigest()}]
    check_body = {"request_id": "check-source", "script_text": text, "source_explanations": notes}
    if chapter_id:
        check_body["chapter_id"] = chapter_id
    else:
        check_body.update(project_id="project", draft_id="draft29")
    assert (await client.post("/api/v1/script-processing/check-consistency-async", json=check_body)).status_code == 404
    assert (await client.post("/api/v1/script-processing/optimize-script-async", json=check_body)).status_code == 404
    for legacy_path in ("consistency-check", "optimization"):
        assert (await client.post(f"{client.chapter_path}/{legacy_path}/tasks", json=check_body)).status_code == 404
    accepted = await client.post(check_path, json=check_body)
    assert accepted.status_code == 201, accepted.text
    check_id = accepted.json()["data"]["task_id"]
    replay = await client.post(check_path, json=check_body)
    assert replay.json()["data"]["task_id"] == check_id
    active = await client.get("/api/v1/film/tasks", params={
        "target_type": "consistency_check", "target_id": "chapter", "statuses": "queued",
    })
    assert [item["task_id"] for item in active.json()["data"]["items"]] == ([check_id] if chapter_id else [])
    await execute_chapter_tasks(sessions, monkeypatch, {
        "checked_lines": [1], "has_issues": True, "summary": "需要补充姓名和核对灯的状态。", "issues": [{
            "issue_type": "fact", "classification": "contradiction", "excerpt": "灯已坏却发着光。",
            "description": "灯的状态矛盾", "suggestion": "改为灯已熄灭",
        }, {
            "issue_type": "character_confusion", "classification": "optional", "excerpt": "他来了。",
            "description": "使用了代词", "suggestion": "可补充姓名",
        }],
    })
    check = (await client.get(f"/api/v1/film/tasks/{check_id}/result")).json()["data"]
    assert check["status"] == "succeeded", check
    assert check["result"]["source_version"] == sha256(text.encode()).hexdigest()
    assert not check["result"].get("summary")
    issue, = check["result"]["issues"]
    assert issue["description"] == "灯的状态矛盾" and issue["excerpt"] == "灯已坏却发着光。"

    repair = {
        **check_body, "request_id": "repair-source",
        "consistency": {**check["result"], "issues": [{**issue, "resolution": "repair", "instruction": ""}]},
    }
    assert (await client.post(repair_path, json={**repair, "source_explanations": []})).status_code == 409
    assert (await client.post(repair_path, json={**repair, "script_text": "已经改文。"})).status_code == 409
    wrong_scope = {**repair, "consistency": {**repair["consistency"], "check_scope": "character_confusion"}}
    assert (await client.post(repair_path, json=wrong_scope)).status_code == 409
    wrong_issues = {**repair, "consistency": {**repair["consistency"], "issues": ["invalid"]}}
    assert (await client.post(repair_path, json=wrong_issues)).status_code == 422
    obsolete_policy = {**repair, "consistency": {**repair["consistency"], "policy_version": 1}}
    assert (await client.post(repair_path, json=obsolete_policy)).status_code == 409
    missing_selection = {**repair, "consistency": {**repair["consistency"], "issues": []}}
    assert (await client.post(repair_path, json=missing_selection)).status_code == 422
    assert (await client.post(repair_path, json=repair)).status_code == 409
    repair["check_task_id"] = check_id
    selection = repair["consistency"]["issues"][0]
    for issues in [[dict(selection, excerpt=text)], [selection, selection], [dict(selection, description="改写全文")]]:
        forged = dict(repair, consistency=dict(repair["consistency"], issues=issues))
        assert (await client.post(repair_path, json=forged)).status_code == 409
    assert (await client.post(repair_path, json=dict(repair, check_task_id="missing"))).status_code == 409
    other = {**repair, "chapter_id": None, "draft_id": "other", "project_id": "project"}
    assert (await client.post(repair_path, json=other)).status_code == 409
    if chapter_id:
        other_chapter = await client.post("/api/v1/studio/chapters", json={
            "id": "other", "project_id": "project", "index": 2, "title": "同文", "raw_text": text,
            "source_explanations": notes,
        })
        assert other_chapter.is_success, other_chapter.text
        assert (await client.post(repair_path, json=dict(repair, chapter_id="other"))).status_code == 409
    accepted = await client.post(repair_path, json=repair)
    assert accepted.status_code == 201, accepted.text
    repair_id = accepted.json()["data"]["task_id"]
    assert (await client.post(repair_path, json=repair)).json()["data"]["task_id"] == repair_id
    assert (await client.post(repair_path, json=dict(repair, check_task_id="other"))).status_code == 409
    edited = await save_chapter(client, "/api/v1/studio/chapters/chapter", json={"raw_text": "另一入口改文。"})
    assert edited.is_success, edited.text
    await execute_chapter_tasks(sessions, monkeypatch, {"optimized_script_text": "灯已熄灭。雨停了。他来了。", "change_summary": "修复状态矛盾"})
    output = (await client.get(f"/api/v1/film/tasks/{repair_id}/result")).json()["data"]
    assert output["status"] == "succeeded", output
    assert output["result"]["source_text"] == text
    assert output["result"]["optimized_script_text"] == "灯已熄灭。雨停了。他来了。"
    assert output["result"]["change_summary"] == "修复状态矛盾"

    owner = {"chapter_id": chapter_id} if chapter_id else {"draft_id": "draft29", "project_id": "project"}
    extra = await client.post(repair_path, json={**repair, **owner, "request_id": "out-of-scope"})
    assert extra.status_code == 201, extra.text
    await execute_chapter_tasks(sessions, monkeypatch, {"optimized_script_text": "灯已熄灭。天晴了。", "change_summary": "越界改文"})
    invalid_id = extra.json()["data"]["task_id"]
    rejected = (await client.get(f"/api/v1/film/tasks/{invalid_id}/result")).json()["data"]
    assert rejected["status"] == "succeeded"
    assert rejected["result"] == {"rejection_reason": "outside_selection", "applicable": False}
    path = f"{repair_path}/{invalid_id}/rejection"
    headers = {"request-id": "out-of-scope"}
    comparison = await client.get(path, params={"project_id": "project", **owner}, headers=headers)
    assert comparison.json()["data"] == {
        "source_text": text, "rejected_text": "灯已熄灭。天晴了。",
        "rejection_reason": "outside_selection", "applicable": False,
        "selected_ranges": [{"start": 0, "end": 8}],
    }
    for wrong in [{"chapter_id": "chapter", "draft_id": "draft29"}, {"draft_id": "other"},
                  {"draft_id": "chapter"} if chapter_id else {"chapter_id": "chapter"}]:
        response = await client.get(path, params={"project_id": "project", **wrong}, headers=headers)
        assert response.status_code == 404

    with monkeypatch.context() as temporary:
        member = switch_author(client, temporary)
        assert (await client.get(path, params={"project_id": "project", **owner}, headers=headers)).status_code == 404
        assert (await client.post(repair_path, json=dict(repair, request_id="foreign-check"))).status_code == 409
        member.user = "admin"
        assert (await client.get(path, params={"project_id": "project", **owner}, headers=headers)).status_code == 404

    # 模拟旧任务丢失冻结依据。无法还原本轮范围时，即使持有原凭据也不得下发正文。
    async with sessions.begin() as db:
        row = await db.get(Task, invalid_id)
        old_result = row.result
        row.result = {**old_result, "rejection_reason": None}
    detail = await client.get(f"/api/v1/film/tasks/{invalid_id}/result")
    assert detail.status_code == 200
    assert text not in detail.text and "天晴了" not in detail.text
    async with sessions.begin() as db:
        row = await db.get(Task, invalid_id)
        row.result = old_result
        snapshot = row.input_snapshot
        inputs = snapshot["agent_input"]
        row.input_snapshot = {**snapshot, "agent_input": {
            **inputs, "consistency": {**inputs["consistency"], "source_version": "lost"}}}

    async def assert_unavailable():
        unavailable = await client.get(path, params={"project_id": "project", **owner}, headers=headers)
        assert unavailable.status_code == 404
        assert text not in unavailable.text and "天晴了" not in unavailable.text

    await assert_unavailable()
    async with sessions.begin() as db:
        row = await db.get(Task, invalid_id)
        row.input_snapshot = snapshot
        row.result = {**old_result, "rejected_text": None}
    await assert_unavailable()
    if chapter_id:
        async with sessions.begin() as db:
            row = await db.get(Task, invalid_id)
            row.result = old_result
            await db.delete(await db.get(Chapter, chapter_id))
        await assert_unavailable()


@pytest.mark.asyncio
@pytest.mark.parametrize("chapter_task_client", ["sqlite", pytest.param("mysql", marks=pytest.mark.integration)], indirect=True)
async def test_retry_preserves_accepted_inputs_and_deduplicates_requests(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    route = "/api/v1/text/simplification/tasks"
    body = {"chapter_id": client.chapter_path.rsplit("/", 1)[-1], "request_id": uuid4().hex, "script_text": "灯已坏却发着光。雨停了。"}

    async with sessions.begin() as db:
        model = await db.get(Model, client.model_id)
        model.params = {"temperature": 0.2, "default_headers": {"X-Api-Key": "first-header", "X-Project": "original-project"}}
    accepted = await client.post(route, json=body)
    assert accepted.status_code == 201, accepted.text
    origin = accepted.json()["data"]["task_id"]
    retry_route = f"{client.chapter_path}/simplification/tasks/{origin}/retry"
    replay = {"request_id": "same-retry"}
    assert (await client.post(retry_route, json=replay)).status_code == 409
    assert (await client.post(retry_route, json={**replay, "script_text": "替换输入"})).status_code == 422
    await execute_chapter_tasks(sessions, monkeypatch, {
        "simplified_script_text": "雨停了。", "simplification_summary": "首次结果",
    })

    assert (await save_chapter(client, client.chapter_path, json={"raw_text": "另一入口改文。"})).is_success
    async with sessions.begin() as db:
        model = await db.get(Model, client.model_id)
        model.params = {"temperature": 0.8, "default_headers": {"x-api-key": "rotated-header", "X-Project": "later-project"}}
        provider = await db.get(Provider, client.provider_id)
        provider.api_key = "rotated-secret"

    if sessions.kw["bind"].dialect.name == "mysql":
        replies = await asyncio.gather(*(client.post(retry_route, json=replay) for _ in range(5)))
    else:
        replies = [await client.post(retry_route, json=replay) for _ in range(3)]
    assert all(response.status_code == 201 for response in replies), [response.text for response in replies]
    child_ids = {response.json()["data"]["task_id"] for response in replies}
    child, = child_ids
    assert child != origin
    assert sum(not response.json()["data"]["reused"] for response in replies) == 1
    assert (await client.post(retry_route, json={"request_id": "different"})).status_code == 409

    model_calls = []
    prompts = []

    class ObservedModel(_MockChatModel):
        def _generate(self, messages, *args, **kwargs):
            prompts.extend(str(message.content) for message in messages)
            return super()._generate(messages, *args, **kwargs)

    def observe(**kwargs):
        model_calls.append((kwargs["model"], kwargs["temperature"], kwargs["api_key"], kwargs["default_headers"]))
        return ObservedModel('{"simplified_script_text":"灯坏了。雨停了。","simplification_summary":"重试结果"}')

    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=observe)
    assert model_calls == [("gpt-4o", 0.2, "rotated-secret", {"x-api-key": "rotated-header", "X-Project": "original-project"})]
    from app.models.task import Task
    async with sessions() as db:
        persisted = json.dumps((await db.get(Task, child)).input_snapshot)
        assert all(secret not in persisted for secret in ("first-header", "rotated-header", "rotated-secret"))
    assert any(body["script_text"] in prompt for prompt in prompts)
    assert all("另一入口改文" not in prompt for prompt in prompts)
    original_result = (await client.get(f"/api/v1/film/tasks/{origin}/result")).json()["data"]
    child_result = (await client.get(f"/api/v1/film/tasks/{child}/result")).json()["data"]
    assert original_result["status"] == child_result["status"] == "succeeded"
    assert original_result["result"]["simplification_summary"] == "首次结果"
    assert child_result["result"]["simplification_summary"] == "重试结果"
    assert child_result["retry_of_task_id"] == origin and original_result["retry_of_task_id"] is None
    status = (await client.get(f"/api/v1/film/tasks/{child}/status")).json()["data"]
    assert status["retry_of_task_id"] == origin
    first_request_replay = await client.post(route, json=body)
    assert first_request_replay.json()["data"]["task_id"] == origin
    assert (await client.post(retry_route, json=replay)).json()["data"]["task_id"] == child

    accepted = await client.post(retry_route, json={"request_id": "route-changed"})
    assert accepted.status_code == 201, accepted.text
    changed_task = accepted.json()["data"]["task_id"]
    async with sessions.begin() as db:
        provider = await db.get(Provider, client.provider_id)
        provider.base_url = "https://other-provider.invalid/v1"
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=observe)
    changed = (await client.get(f"/api/v1/film/tasks/{changed_task}/result")).json()["data"]
    assert changed["status"] == "failed"
    assert changed["error"] == "task_provider_endpoint_changed"
    assert len(model_calls) == 1 and changed["retry_of_task_id"] == origin
    fresh = await client.post(route, json={"request_id": "new-input", "script_text": "另一入口改文。"})
    assert fresh.status_code == 201
    fresh_task = fresh.json()["data"]["task_id"]
    assert fresh_task not in {origin, child, changed_task}
    status = (await client.get(f"/api/v1/film/tasks/{fresh_task}/status")).json()["data"]
    assert status["retry_of_task_id"] is None
    await client.post(f"/api/v1/film/tasks/{fresh_task}/cancel", json={})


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

    try:
        async with sessions.begin() as db:
            db.add_all([
                Project(tenant_id="default", id=project_id, name="项目", style="真人都市"),
                Provider(tenant_id="default", id=provider_id, provider_key="openai", name=f"测试供应商-{suffix}", api_key="test-secret",
                         base_url="https://provider.invalid/v1"),
            ])
            await db.flush()
            db.add_all([Chapter(id=chapter_id, project_id=project_id, index=1, title="章节", raw_text=""),
                        Model(id=model_id, provider_id=provider_id, name="gpt-4o", category="text")])
            await db.flush()
            settings = await db.get(ModelSettings, 1)
            previous_model_id = settings.default_text_model_id if settings else None
            if settings is None:
                db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id=model_id))
            else:
                settings.default_text_model_id = model_id

        async with (cutover_client(sessions, monkeypatch, include_app=True) as (client, app),
                    httpx.AsyncClient() as model_client):
            accepted = await client.post("/api/v1/text/simplification/tasks", json={
                "chapter_id": chapter_id, "request_id": suffix, "script_text": "下了一整晚的雨，终于停了。",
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


@pytest.mark.asyncio
async def test_registered_one_shot_streams_only_explicit_public_text(chapter_task_client, monkeypatch):
    from app.services.chapters import tasks
    from app.services.one_shot_agents import ONE_SHOT_AGENTS, SCRIPT_SIMPLIFICATION
    from tests.test_remote_media_task_events import frames

    client, sessions = chapter_task_client
    release = asyncio.Event()
    emitted = asyncio.Event()

    async def stream(_llm, _input, publish):
        assert await publish("雨停了")
        emitted.set()
        await release.wait()
        assert await publish("。")
        return SCRIPT_SIMPLIFICATION.output_type(simplified_script_text="雨停了。", simplification_summary="私有运行分片之外的最终摘要")

    registered = replace(SCRIPT_SIMPLIFICATION, version=2, public_text_field="simplified_script_text", execute_streaming=stream)
    monkeypatch.setattr(tasks, "SCRIPT_SIMPLIFICATION", registered)
    monkeypatch.setitem(ONE_SHOT_AGENTS, (registered.key, registered.version), registered)
    monkeypatch.setattr("app.task_worker.build_langchain_chat", lambda **_: _MockChatModel("{}"))
    accepted = await client.post("/api/v1/text/simplification/tasks",
                                 json={"chapter_id": client.chapter_path.rsplit("/", 1)[-1], "request_id": "public-text", "script_text": "雨终于停了。"})
    assert accepted.status_code == 201, accepted.text
    path = f"/api/v1/film/tasks/{accepted.json()['data']['task_id']}"
    status = (await client.get(path + "/status")).json()["data"]
    assert "text.delta" in status["supported_events"]
    async with httpx.AsyncClient() as model_client:
        worker = TaskWorker(sessions, client=model_client)
        try:
            await worker.tick()
            await asyncio.wait_for(emitted.wait(), 5)
            result = (await client.get(path + "/result")).json()["data"]
            assert result["status"] == "running" and result["result"] is None
            release.set()
            await asyncio.gather(*worker.jobs.values())
        finally:
            release.set()
            worker.text_pool.shutdown(wait=True)
    events = frames(await client.get(path + "/events"))
    assert [event["payload"] for event in events if event["type"] == "text.delta"] == [
        {"field": "simplified_script_text", "delta": "雨停了"},
        {"field": "simplified_script_text", "delta": "。"},
    ]
    result = (await client.get(path + "/result")).json()["data"]
    assert result["status"] == "succeeded" and result["result"]["simplified_script_text"] == "雨停了。"


@pytest.mark.asyncio
async def test_source_analysis_updates_only_current_understanding_until_saved(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    text = '页眉🌙黑衣人是林渡，不能露脸。？'
    explanation = dict(id='a', policy_version=2, excerpt='', text='项目背景为旧城雨季',
                       source_version=sha256(text.encode()).hexdigest())
    initial = await save_chapter(client, path, json=dict(raw_text=text, source_explanations=[explanation]))
    assert initial.status_code == 200
    before = (await client.get(path + '/history')).json()['data']
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'first'})
    assert response.status_code == 201, response.text
    same = await client.post(path + '/analysis/tasks', json={'request_id': 'first', 'project_id': 'project'})
    assert same.status_code == 201, same.text
    assert same.json()['data']['task_id'] == response.json()['data']['task_id']
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    assert (await client.get(task + '/status')).json()['data']['status'] == 'queued'
    messages = []

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            messages.append(prompts[-1].content)
            return super()._generate(prompts, **kwargs)

    generated = {'classifications': [
        dict(excerpt='页眉', category='文档信息'),
        dict(excerpt='🌙黑衣人是林渡，', category='剧情正文', keep=['故事身份', '对象提取']),
        dict(excerpt='不能露脸。', category='拍摄要求', keep=['分镜设计']),
        dict(excerpt='？', category='待定事项', question='是否为标记？'),
    ]}
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(json.dumps(generated)))
    result = (await client.get(task + '/result')).json()['data']
    assert result['status'] == 'succeeded', result
    assert len(messages) == 1 and text in messages[0] and explanation['text'] in messages[0]
    chapter = (await client.get(path)).json()['data']
    assert chapter['raw_text'] == text and chapter['source_explanations'][0]['text'] == explanation['text']
    rows = chapter['source_classifications']
    assert [(r['start'], r['end']) for r in rows] == [(0, 2), (2, 10), (10, 15), (15, 16)]
    assert rows[1]['keep'] == ['故事身份', '对象提取'] and rows[-1]['question'] == '是否为标记？'
    assert '故事身份' in rows[0]['exclude']
    assert (await client.get(path + '/history')).json()['data'] == before
    assert chapter['understanding_unsaved']
    for _ in range(2):
        saved = await client.patch(path, json={'expected_basis_version': chapter['basis_version']})
        assert not saved.json()['data']['understanding_unsaved']
    records = (await client.get(path + '/history')).json()['data']
    assert len(records) == len(before) + 1 and records[0]['understanding'] == chapter['understanding']
    assert records[0]["initiated_by"] == ["admin"]
    assert len(messages) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('excerpt', ['漏字', '林渡', '林渡出门。'])
async def test_source_analysis_rejects_wrong_text_or_unexplained_uncertainty(chapter_task_client, monkeypatch, excerpt):
    client, sessions = chapter_task_client
    path = client.chapter_path
    await save_chapter(client, path, json={'raw_text': '林渡出门。'})
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'bad'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {
        'classifications': [dict(excerpt=excerpt, category='待定事项', question='不明' if excerpt != '林渡出门。' else ' ')]})
    assert (await client.get(task + '/status')).json()['data']['status'] == 'failed'
    assert (await client.get(path)).json()['data']['understanding'] is None


@pytest.mark.asyncio
async def test_source_analysis_omits_confirmed_document_text_but_keeps_original_positions(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    header = dict(id='header', start=0, end=4, category='文档信息', excerpt='项目页眉', keep=[], exclude=[])
    await save_chapter(client, path, json={'raw_text': '项目页眉林渡。', 'source_classifications': [header]})
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'classified'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            assert '项目页眉' not in prompts[-1].content
            return super()._generate(prompts, **kwargs)

    generated = {'classifications': [dict(excerpt='林渡。', category='剧情正文')]}
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(json.dumps(generated)))
    assert (await client.get(task + '/status')).json()['data']['status'] == 'succeeded'
    chapter = (await client.get(path)).json()['data']
    assert chapter['source_classifications'][0] == header
    assert chapter['source_classifications'][1]['start'] == 4


@pytest.mark.asyncio
async def test_discarding_pending_analysis_by_restoring_latest_creates_no_duplicate(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    await save_chapter(client, path, json={'raw_text': '林渡。'})
    records = (await client.get(path + '/history')).json()['data']
    await client.post(path + '/analysis/tasks', json={'request_id': 'restore'})
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [dict(excerpt='林渡。', category='剧情正文')]})
    assert (await client.get(path)).json()['data']['understanding_unsaved']
    restored = await save_chapter(client, path, json={'restore_record_id': records[0]['id']})
    assert restored.json()['data']['understanding'] is None
    assert (await client.get(path + '/history')).json()['data'] == records


@pytest.mark.asyncio
async def test_source_analysis_ignores_unresolved_matches_without_erasing_them(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    header = dict(id='header', start=0, end=2, category='文档信息', excerpt='林渡', needs_review=True)
    ref = dict(start=3, end=4, excerpt='他', needs_review=True, reason='旧的指向')
    identity = dict(id='a', name='林渡', start=0, end=2, excerpt='林渡', source='manual',
                    mentioned_only=False, references=[ref])
    saved = await save_chapter(client, path, json={'raw_text': '林渡。他走了。', 'source_classifications': [header],
                                           'source_identities': [identity]})
    assert saved.status_code == 200, saved.text
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'review'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            assert '旧的指向' not in prompts[-1].content
            assert '林渡。他走了。' in prompts[-1].content
            return super()._generate(prompts, **kwargs)

    generated = {'classifications': [dict(excerpt='林渡。他走了。', category='剧情正文')]}
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(json.dumps(generated)))
    assert (await client.get(task + '/status')).json()['data']['status'] == 'succeeded'
    chapter = (await client.get(path)).json()['data']
    assert chapter['source_identities'] == [identity]
    assert [row['excerpt'] for row in chapter['source_classifications']] == ['林渡', '林渡。他走了。']


@pytest.mark.asyncio
async def test_source_analysis_keeps_script_labels_in_source_order(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    passages = [
        dict(excerpt='🌙雨落。', category='剧情正文'),
        dict(excerpt='场09B', category='剧本结构', marker='场号'),
        dict(excerpt='镜03', category='剧本结构', marker='镜号'),
        dict(excerpt='门开。', category='剧情正文'),
        dict(excerpt='镜01', category='剧本结构', marker='镜号'),
        dict(excerpt='门开。', category='剧情正文'),
    ]
    await save_chapter(client, path, json={'raw_text': '🌙雨落。\n场09B 镜03 门开。\n镜01 门开。'})
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'labels'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': passages})
    assert (await client.get(task + '/status')).json()['data']['status'] == 'succeeded'
    rows = (await client.get(path)).json()['data']['source_classifications']
    assert [(r['start'], r['excerpt'], r.get('marker')) for r in rows] == [
        (0, '🌙雨落。', None), (5, '场09B', '场号'), (10, '镜03', '镜号'),
        (14, '门开。', None), (18, '镜01', '镜号'), (22, '门开。', None)]


@pytest.mark.asyncio
async def test_source_analysis_distinguishes_estimates_directions_and_notes(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    passages = [
        dict(excerpt='共五场', category='剧本结构', marker='场数统计'),
        dict(excerpt='预计三分钟', category='拍摄要求', marker='时长估算'),
        dict(excerpt='推镜', category='拍摄要求', marker='明示拍法'),
        dict(excerpt='必须十秒内', category='拍摄要求', marker='拍摄约束'),
        dict(excerpt='场记：杯仍在手', category='连续性说明', keep=['连续性', '对象提取']),
        dict(excerpt='第五集才揭面', category='跨集说明', scope='第五集前', keep=['分镜设计']),
        dict(excerpt='帽子？', category='待定事项', question='是否保留？'),
    ]
    await save_chapter(client, path, json={'raw_text': '\n'.join(p['excerpt'] for p in passages)})
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'notes'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': passages})
    assert (await client.get(task + '/status')).json()['data']['status'] == 'succeeded'
    chapter = (await client.get(path)).json()['data']
    rows = chapter['source_classifications']
    assert [r.get('marker') for r in rows[:4]] == ['场数统计', '时长估算', '明示拍法', '拍摄约束']
    assert '分镜设计' in rows[0]['exclude']
    assert rows[4]['keep'] == ['连续性']
    assert rows[5]['scope'] == '第五集前' and rows[5]['keep'] == ['分镜设计']
    assert rows[6]['question'] == '是否保留？'
    assert not chapter['source_identities']
    for row in rows[4:]:
        assert {'场次划分', '对象提取'} <= set(row['exclude'])


@pytest.mark.asyncio
async def test_source_analysis_rejects_shot_marker_in_notes(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    await save_chapter(client, path, json={'raw_text': '场记：沿用镜03的杯子'})
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'invalid-marker'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt='场记：沿用镜03的杯子', category='连续性说明', marker='镜号')]})
    assert (await client.get(task + '/status')).json()['data']['status'] == 'failed'
    assert (await client.get(path)).json()['data']['understanding'] is None


async def analyze_events(fixture, monkeypatch, passages):
    client, sessions = fixture
    path = client.chapter_path
    await save_chapter(client, path, json={'raw_text': ''.join(p['excerpt'] for p in passages)})
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'events'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': passages})
    return (await client.get(task + '/status')).json()['data']['status'], (await client.get(path)).json()['data']


@pytest.mark.asyncio
async def test_source_event_time_and_factuality(chapter_task_client, monkeypatch):
    examples = [
        ('今天雨停了。', '实际发生', '今天', '现实'),
        ('他打算出门。', '计划', '明天', '现实'),
        ('若又下雨呢？', '假设', '明天', '现实'),
        ('他并未离家。', '否定', '今天', '现实'),
        ('他想起昨天的雨。', '回顾', '昨天', '回忆'),
        ('梦中雨停了。', '实际发生', '梦中', '梦境'),
    ]
    passages = [dict(excerpt=text, category='剧情正文', events=[
        dict(action=text, nature=nature, story_time=time, layer=layer, audience=text)])
        for text, nature, time, layer in examples]
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, passages)
    assert status == 'succeeded'
    events = chapter['understanding']['events']
    assert [(e['excerpt'], e['nature'], e['story_time'], e['layer']) for e in events] == examples
    assert [e['excerpt'] for e in events if e['is_fact']] == ['今天雨停了。']
    assert [e['start'] for e in events[:2]] == [0, 6]


@pytest.mark.asyncio
async def test_source_event_shared_handover_and_delayed_reveal(chapter_task_client, monkeypatch):
    roles = [dict(role=role, name=name) for role, name in [
        ('递交者', '林渡'), ('接收者', '阿旧'), ('所有者', '工程师'), ('物品', '眼镜')]]
    passages = [
        dict(excerpt='黑衣人把工程师的眼镜递给阿旧。阿旧以为他是老陈。', category='剧情正文', events=[
            dict(action='林渡递眼镜', participants=roles, nature='实际发生', story_time='夜里', layer='现实',
                 beliefs=[dict(character='阿旧', belief='递交者是老陈')], audience='黑衣人递眼镜',
                 restriction='摘面具前不能露脸或称林渡')]),
        dict(excerpt='他摘下面具，原来是林渡。', category='剧情正文', events=[
            dict(action='摘面具', nature='实际发生', story_time='夜里', layer='现实', audience='黑衣人是林渡')]),
    ]
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, passages)
    assert status == 'succeeded'
    assert chapter['source_identities'] == []
    before, after = chapter['understanding']['events']
    assert before['participants'] == roles
    assert before['excerpt'] == passages[0]['excerpt']
    assert before['beliefs'] == [dict(character='阿旧', belief='递交者是老陈')]
    assert before['audience'] == '黑衣人递眼镜'
    assert before['restriction'] == '摘面具前不能露脸或称林渡'
    assert after['audience'] == '黑衣人是林渡'


@pytest.mark.asyncio
async def test_source_event_cannot_use_document_metadata(chapter_task_client, monkeypatch):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='文件名：雨停了', category='文档信息', events=[
            dict(action='雨停', nature='实际发生', story_time='今天', layer='现实', audience='雨停了')])])
    assert status == 'failed'
    assert chapter['understanding'] is None


@pytest.mark.asyncio
async def test_source_event_review_after_change_and_restore(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    path = client.chapter_path
    _, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='雨停了。', category='剧情正文', events=[
            dict(action='雨停', nature='实际发生', story_time='现在', layer='现实', audience='雨停了')])])
    await save_chapter(client, path, json={'source_classifications': chapter['source_classifications']})
    latest = (await client.get(path + '/history')).json()['data'][0]
    edited = (await save_chapter(client, path, json={'raw_text': '雨没停。'})).json()['data']
    assert edited['understanding']['events'][0]['needs_review']
    restored = (await save_chapter(client, path, json={'restore_record_id': latest['id']})).json()['data']
    assert restored['understanding']['events'] == chapter['understanding']['events']


@pytest.mark.asyncio
async def test_unsaved_analysis_is_scoped_to_draft_until_saved(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    original = (await client.get(path)).json()['data']
    history = (await client.get(path + '/history')).json()['data']
    text = '林渡走来。'
    tasks = set()
    for chapter in [None, None, 'chapter']:
        draft_id = str(uuid4())
        endpoint = '/api/v1/studio/chapters/drafts/analysis/tasks'
        request = dict(request_id='first', project_id='project', chapter_id=chapter, draft_id=draft_id, raw_text=text)
        if tasks:
            assert (await client.post(endpoint, json=request)).status_code == 409
            request['request_id'] = str(uuid4())
        response = await client.post(endpoint, json=request)
        assert response.status_code == 201, response.text
        task_id = response.json()['data']['task_id']
        assert task_id not in tasks
        tasks.add(task_id)
        if chapter:
            blocked = await save_chapter(client, path, json={'title': '重开后修改标题'})
            assert blocked.status_code == 409 and '原文分析' in blocked.text
        await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
            dict(excerpt=text, category='剧情正文', mentions=[dict(excerpt='林渡', kind='姓名', name='林渡')], events=[
                dict(action='走来', nature='实际发生', story_time='现在', layer='现实', audience='林渡走来')])]})
        task = '/api/v1/film/tasks/' + task_id
        result = (await client.get(task + '/result')).json()['data']['result']
        assert result['draft_id'] == draft_id and result['classifications'][0]['excerpt'] == text
        assert result['summaries'][result['mentions'][0]['identity_id']]['names'] == ['林渡']
        assert (await client.get(path)).json()['data'] == original
        assert (await client.get(path + '/history')).json()['data'] == history
        if not chapter:
            assert (await client.get('/api/v1/studio/chapters/' + draft_id)).status_code == 404
        body = dict(raw_text=text, source_classifications=result['classifications'],
                    draft_analysis={'task_id': task_id, 'draft_id': draft_id})
        if chapter:
            with monkeypatch.context() as temporary:
                members = switch_author(client, temporary)
                assert (await client.get(task + '/result')).status_code == 404
                assert (await save_chapter(client, path, json=body)).status_code == 409
                members.tenant = 'other'
                assert (await client.get(task + '/result')).status_code == 404
            wrong = dict(body, draft_analysis={'task_id': task_id, 'draft_id': str(uuid4())})
            assert (await save_chapter(client, path, json=wrong)).status_code == 409
            stale = dict(body, source_explanations=[dict(id='a', text='新解释', policy_version=2,
                                                         source_version=sha256(text.encode()).hexdigest())])
            assert (await save_chapter(client, path, json=stale)).status_code == 409
            saved = await save_chapter(client, path, json=body)
        else:
            saved = await client.post('/api/v1/studio/chapters', json=dict(
                body, project_id='project', title='草稿', index=len(tasks) + 1, id=draft_id))
        assert saved.is_success, saved.text
        archived = (await client.get('/api/v1/studio/chapters/' + (chapter or draft_id) + '/history')).json()['data']
        assert archived[0]['understanding']['analyzed']
        assert archived[0]['understanding']['classifications'] == result['classifications']
        assert archived[0]['understanding']['events'] == result['events']
        assert archived[0]['understanding']['mentions'][0]['excerpt'] == '林渡'


@pytest.mark.asyncio
async def test_source_mentions_keep_local_descriptions_and_distinct_people(chapter_task_client, monkeypatch):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='🌙林先生和另一位林先生。', category='剧情正文', mentions=[
            dict(excerpt='林先生', kind='称谓', name='林渡', conditions='诊室，病人称呼'),
            dict(excerpt='林先生', kind='称谓', name='林先生（来客）')]),
        dict(excerpt='他就是刚才说话的人，林渡。', category='剧情正文', mentions=[
            dict(excerpt='他', kind='描述', name='林渡'),
            dict(excerpt='刚才说话的人', kind='描述', name='林渡'),
            dict(excerpt='林渡', kind='姓名', name='林渡')])])
    assert status == 'succeeded'
    rows = chapter['understanding']['mentions']
    assert [(m['start'], m['kind']) for m in rows] == [(1, '称谓'), (8, '称谓'), (15, '描述'), (22, '姓名')]
    assert rows[0]['conditions'] == '诊室，病人称呼'
    assert rows[1]['name'] == '林先生（来客）'
    assert len({m['identity_id'] for m in rows}) == 4


@pytest.mark.asyncio
async def test_source_mention_links_require_evidence_and_respect_exclusions(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    text = '林渡。林先生就是林渡。林先生。林先生。'
    person = dict(id='a', start=0, end=2, excerpt='林渡', source='manual', name='林渡', mentioned_only=False,
                  references=[dict(start=11, end=14, excerpt='林先生', targets=[], certainty='未知', excluded=['a'])])
    initial = await save_chapter(client, path, json=dict(raw_text=text, source_identities=[person]))
    assert initial.status_code == 200, initial.text
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'mentions'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    title = dict(excerpt='林先生', kind='称谓', name='林渡', target='a')
    linked = dict(title, evidence='林先生就是林渡')
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt=text, category='剧情正文', mentions=[linked, linked, title])]})
    assert (await client.get(task + '/status')).json()['data']['status'] == 'succeeded'
    chapter = (await client.get(path)).json()['data']
    assert chapter['source_identities'] == initial.json()['data']['source_identities']
    first, excluded, uncertain = chapter['understanding']['mentions']
    assert (first['identity_id'], first['origin'], first['evidence']) == ('a', '模型推断', '林先生就是林渡')
    assert excluded['identity_id'] != 'a' and uncertain['identity_id'] != 'a'
    edited = (await save_chapter(client, path, json={'raw_text': text + '改'})).json()['data']
    assert edited['understanding']['mentions'] == [first, excluded, uncertain]



@pytest.mark.asyncio
async def test_plan_adopts_only_valid_events(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    path = client.chapter_path
    _, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='雨停了。', category='剧情正文', events=[
            dict(action='雨停', nature='实际发生', story_time='现在', layer='现实', audience='雨停了')])])

    async def create(raw):
        url = f'{path}/storyboard-drafts/{uuid4()}?project_id=project'
        result = await client.put(url, json=dict(stage='division', revision=0, scenes=[],
                                                 source_version=sha256(raw.encode()).hexdigest()))
        assert result.status_code == 200, result.text
        return result.json()['data']['adopted_understanding']['events']

    assert await create('雨停了。') == chapter['understanding']['events']
    await save_chapter(client, path, json={'raw_text': '雨没停。'})
    assert await create('雨没停。') == []


@pytest.mark.asyncio
async def test_source_feature_without_identity(chapter_task_client, monkeypatch):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='如今无人回应。', category='剧情正文'),
        dict(excerpt='回忆里，医生戴着面具，他用暗号敲门。', category='剧情正文', features=[
            dict(anchor='提及', quote='医生', kind='外观', detail='戴面具', purpose='辨认',
                 layer='回忆', story_time='十年前', duration='阶段性', condition='当值时', exception='午休'),
            dict(anchor='指代注解', quote='他', kind='暗号', detail='敲门', purpose='剧情',
                 layer='回忆', story_time='十年前', duration='瞬时')])])
    assert status == 'succeeded'
    assert chapter['source_identities'] == []
    features = chapter['understanding']['features']
    assert [(f['anchor'], f['quote'], f['start'], f['kind'], f['duration']) for f in features] == [
        ('提及', '医生', 11, '外观', '阶段性'), ('指代注解', '他', 18, '暗号', '瞬时')]
    assert all(f['layer'] == '回忆' and f['story_time'] == '十年前' for f in features)
    assert features[0]['condition'] == '当值时' and features[0]['exception'] == '午休'
    client, _ = chapter_task_client
    changed = (await save_chapter(client, client.chapter_path, json={'raw_text': '如今无人回应。'})).json()['data']
    assert all(f['needs_review'] for f in changed['understanding']['features'])


@pytest.mark.asyncio
async def test_source_feature_follows_event_role_and_time(chapter_task_client, monkeypatch):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='小时候，盲童在桥边接过琴。', category='剧情正文', events=[
            dict(action='接琴', nature='回顾', story_time='童年', layer='回忆', audience='盲童接琴',
                 participants=[dict(name='盲童', role='接收者', features=[
                     dict(kind='能力', detail='失明', purpose='辨认', duration='长期'),
                     dict(kind='时空', detail='桥边', purpose='连续性', duration='未知')])])]),
        dict(excerpt='现在他看着琴。', category='剧情正文', events=[
            dict(action='看琴', nature='实际发生', story_time='现在', layer='现实', audience='看琴',
                 participants=[dict(name='他', role='观察者')])])])
    assert status == 'succeeded'
    past, present = chapter['understanding']['events']
    assert (past['story_time'], past['layer'], past['excerpt']) == ('童年', '回忆', '小时候，盲童在桥边接过琴。')
    receiver, = past['participants']
    assert receiver['role'] == '接收者'
    assert [(f['detail'], f['duration']) for f in receiver['features']] == [('失明', '长期'), ('桥边', '未知')]
    assert 'features' not in present['participants'][0]


@pytest.mark.asyncio
@pytest.mark.parametrize('quote', ['他', '医生', '工人'])
async def test_source_feature_rejects_pronoun_missing_or_ambiguous_mention(chapter_task_client, monkeypatch, quote):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='医生见他，医生走了。', category='剧情正文', features=[
            dict(anchor='提及', quote=quote, kind='动作', detail='走', purpose='剧情',
                 layer='现实', story_time='现在', duration='瞬时')])])
    assert status == 'failed'
    assert chapter['understanding'] is None


@pytest.mark.asyncio
async def test_source_relation_handover_preserves_distinct_roles(chapter_task_client, monkeypatch):
    text = '老陈把工程师的手机交给二队的阿明。阿明在桥边用手机，电池发热导致手机关机。'
    roles = [('老陈', '递交者'), ('阿明', '接收者'), ('工程师', '所有者'), ('手机', '物品'),
             ('桥边', '地点'), ('二队', '群体'), ('电池', '部件')]
    links = [('老陈', '持有', '手机', '结束'), ('阿明', '持有', '手机', '成立'),
             ('手机', '所属', '工程师', '成立'), ('阿明', '使用', '手机', '成立'),
             ('手机', '位于', '桥边', '成立'), ('阿明', '成员归属', '二队', '成立'),
             ('电池', '部件归属', '手机', '成立'), ('电池', '影响', '手机', '成立')]
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt=text, category='剧情正文', events=[
            dict(action='交接并使用手机', nature='实际发生', story_time='夜里', layer='现实', audience=text,
                 participants=[dict(name=name, role=role) for name, role in roles],
                 relations=[dict(subject=a, kind=k, target=b, status=s) for a, k, b, s in links])])])
    assert status == 'succeeded'
    event, = chapter['understanding']['events']
    assert event['excerpt'] == text
    assert [(r['subject'], r['kind'], r['target'], r['status']) for r in event['relations']] == links
    assert chapter['source_identities'] == []


@pytest.mark.asyncio
@pytest.mark.parametrize('target', ['甲', '丙', '乙'])
async def test_source_relation_rejects_self_missing_and_ambiguous_target(chapter_task_client, monkeypatch, target):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='甲遇到两个叫乙的人。', category='剧情正文', events=[
            dict(action='相遇', nature='实际发生', story_time='夜里', layer='现实', audience='相遇',
                 participants=[dict(name=n, role='路人') for n in ['甲', '乙', '乙']],
                 relations=[dict(subject='甲', kind='亲属', target=target, status='成立')])])])
    assert status == 'failed'
    assert chapter['understanding'] is None


@pytest.mark.asyncio
async def test_source_state_changes_keep_evidence_and_silence(chapter_task_client, monkeypatch):
    examples = [
        ('大屏正常显示。', '大屏', '正常显示', '成立'),
        ('小林戴眼镜。', '小林', '戴眼镜', '成立'),
        ('大屏花屏。', '大屏', '花屏', '变化'),
        ('小林转身。', '小林', None, None),
        ('大屏黑屏。', '大屏', '黑屏', '变化'),
        ('小林并未摘下眼镜。', '小林', '摘下眼镜', '否定'),
        ('大屏破碎。', '大屏', '破碎', '变化'),
        ('小林摘下眼镜。', '小林', '戴眼镜', '结束'),
    ]
    passages = []
    for text, name, detail, change in examples:
        features = [dict(kind='状态', detail=detail, change=change, purpose='连续性', duration='阶段性')] if detail else []
        passages.append(dict(excerpt=text, category='剧情正文', events=[
            dict(action=text, nature='否定' if change == '否定' else '实际发生', story_time='夜里',
                 layer='现实', audience=text, participants=[dict(name=name, role='主体', features=features)])]))
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, passages)
    assert status == 'succeeded'
    timeline = {}
    for event in chapter['understanding']['events']:
        person, = event['participants']
        for feature in person.get('features', []):
            timeline.setdefault(person['name'], []).append((event['excerpt'], feature['detail'], feature['change']))
    assert timeline['大屏'] == [('大屏正常显示。', '正常显示', '成立'), ('大屏花屏。', '花屏', '变化'),
                              ('大屏黑屏。', '黑屏', '变化'), ('大屏破碎。', '破碎', '变化')]
    assert timeline['小林'] == [('小林戴眼镜。', '戴眼镜', '成立'), ('小林并未摘下眼镜。', '摘下眼镜', '否定'),
                              ('小林摘下眼镜。', '戴眼镜', '结束')]


async def analyze_clues(fixture, monkeypatch, mentions):
    client, sessions = fixture
    path = client.chapter_path
    text = '林渡和阿明都穿制服。只有林渡左手撑地。制服男左手还撑着地。窗边人是制服男。镜中人另有其人。镜中人正是林渡。窗边人正是林渡。'
    people = [dict(id=key, start=start, end=start + 2, excerpt=name, source='manual', name=name,
                   mentioned_only=False) for key, start, name in [('a', 0, '林渡'), ('b', 3, '阿明')]]
    initial = await save_chapter(client, path, json=dict(raw_text=text, source_identities=people))
    assert initial.status_code == 200, initial.text
    response = await client.post(path + '/analysis/tasks', json={'request_id': 'clues'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt=text, category='剧情正文', mentions=mentions)]})
    assert (await client.get(task + '/status')).json()['data']['status'] == 'succeeded'
    return (await client.get(path)).json()['data']['understanding']['mentions']


@pytest.mark.asyncio
async def test_source_clues_compare_candidates(chapter_task_client, monkeypatch):
    shared = dict(quote='林渡和阿明都穿制服。', kind='弱相关', condition='林渡和阿明均符合')
    action = dict(quote='只有林渡左手撑地。', kind='间接', condition='只有林渡在连续动作中符合')
    first, second = await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='a', clues=[shared, action]),
        dict(excerpt='窗边人', kind='描述', name='窗边人', target='b', clues=[shared])])
    assert first['identity_id'] == 'a' and second['identity_id'] != 'b'
    assert first['target'] == 'a' and second['target'] == 'b'
    assert [(c['kind'], c['condition'], c['start']) for c in first['clues']] == [
        ('弱相关', '林渡和阿明均符合', 0), ('间接', '只有林渡在连续动作中符合', 10)]


@pytest.mark.asyncio
async def test_source_clues_trace_unique_roots_and_ignore_cycles(chapter_task_client, monkeypatch):
    direct = dict(quote='镜中人正是林渡。', kind='直接', condition='明示身份')
    first, second, third = await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='a', via=['窗边人']),
        dict(excerpt='窗边人', kind='描述', name='窗边人', target='a', via=['制服男']),
        dict(excerpt='镜中人', kind='描述', name='镜中人', target='a', clues=[
            direct, dict(direct, condition='原句摘要'), dict(direct, quote='中人正是林渡', condition='转述')])])
    assert all(row['identity_id'] != 'a' for row in (first, second))
    assert third['identity_id'] == 'a'
    clue, = third['clues']
    assert clue['quote'] == '镜中人正是林渡。'


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['明确不同', '误认', '镜像', '时空差异', '分身'])
async def test_source_clues_check_entire_group(chapter_task_client, monkeypatch, kind):
    direct = dict(quote='窗边人正是林渡。', kind='直接', condition='明示身份')
    counter = dict(quote='镜中人另有其人。', kind=kind, condition='仅镜中画面', against='制服男')
    first, middle, last = await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='a', clues=[direct]),
        dict(excerpt='窗边人', kind='描述', name='窗边人', target='a', clues=[direct]),
        dict(excerpt='镜中人', kind='描述', name='镜中人', target='a', via=['窗边人'], clues=[direct, counter])])
    assert (last['identity_id'] != 'a') == (kind == '明确不同')
    assert middle['identity_id'] == first['identity_id'] == 'a'
    assert last['target'] == 'a'
    assert last['clues'][1].items() >= counter.items()


@pytest.mark.asyncio
@pytest.mark.parametrize('quote', ['制服男', '无此原文'])
async def test_source_clues_reject_unlocatable_roots(chapter_task_client, monkeypatch, quote):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男喊来了另一位制服男。', category='剧情正文', mentions=[
            dict(excerpt='制服男', kind='描述', name='制服男', clues=[
                dict(quote=quote, kind='直接', condition='根据原文')])])])
    assert status == 'failed'
    assert chapter['understanding'] is None


@pytest.mark.asyncio
async def test_auto_reference_dialogue_and_action(chapter_task_client, monkeypatch):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='甲对乙说：“他说‘我去’。”', category='剧情正文',
             mentions=[dict(excerpt=n, kind='姓名', name=n) for n in '甲乙'],
             references=[dict(excerpt='他', targets=[], certainty='未知', role='被谈及者',
                              reason='未交代第三人'),
                         dict(excerpt='我', targets=[1], certainty='已确定', role='内层说话人',
                              evidence=[dict(excerpt='他', occurrence=1)], reason='转述中的自称')]),
        dict(excerpt='甲招手，他看见他，转身。', category='剧情正文', references=[
            dict(excerpt='他', targets=[2], certainty='已确定', role='动作主体', reason='乙回应',
                 evidence=['甲对乙说', '甲招手']),
            dict(excerpt='他', targets=[1], certainty='已确定', role='被看见者', reason='招手者', evidence=['甲招手']),
            dict(excerpt='转身', targets=[2], certainty='已确定', role='省略主语', reason='动作延续',
                 evidence=['他看见他'])])])
    assert status == 'succeeded'
    result = chapter['understanding']
    a, b = [m['identity_id'] for m in result['mentions']]
    unknown, inner, actor, seen, omitted = result['references']
    assert unknown['certainty'] == '未知' and inner['certainty'] == '有倾向'
    assert actor['targets'] == omitted['targets'] == [b] and seen['targets'] == [a]
    assert seen['start'] == actor['start'] + 3
    assert actor['origin'] == '模型推断' and actor['certainty'] == '已确定'
    assert [e['excerpt'] for e in actor['evidence']] == ['甲对乙说', '甲招手']
    client, _ = chapter_task_client
    url = f'{client.chapter_path}/storyboard-drafts/{uuid4()}?project_id=project'
    text = chapter['raw_text']
    response = await client.put(url, json=dict(stage='configure', revision=0,
        scenes=[dict(id='talk', title='谈话', span=dict(start=0, end=len(text)))],
        source_version=sha256(text.encode()).hexdigest()))
    assert response.status_code == 200, response.text
    assert not (await client.get(url)).json()['data']['scene_blockers']


@pytest.mark.asyncio
async def test_auto_reference_plan_requires_supported_targets(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    text = '甲乙带队进洞。他们举灯，那一队停下。它在那里，他走了。'
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt=text, category='剧情正文',
             mentions=[dict(excerpt=n, kind='描述', name=n) for n in '甲乙队洞灯'],
             references=[
                 dict(excerpt='他们', role='动作主体', certainty='已确定', targets=[1, 2],
                      reason='两人同行', evidence=['甲乙带队']),
                 dict(excerpt='那一队', role='动作主体', certainty='已确定', scope='群体本身', targets=[3],
                      reason='同队', evidence=['甲乙带队']),
                 dict(excerpt='它', role='道具', certainty='已确定', targets=[5], reason='接续举灯', evidence=['举灯']),
                 dict(excerpt='那里', role='地点', certainty='已确定', targets=[4], reason='承接地点'),
                 dict(excerpt='他', role='动作主体', certainty='多候选', targets=[1, 2], reason='未说明谁走了')])])
    assert status == 'succeeded'
    refs = chapter['understanding']['references']
    assert refs[3]['certainty'] == '有倾向'
    assert refs[4]['certainty'] == '多候选'
    path = client.chapter_path
    url = f'{path}/storyboard-drafts/{uuid4()}?project_id=project'
    result = await client.put(url, json=dict(stage='division', revision=0, scenes=[],
                                             source_version=sha256(text.encode()).hexdigest()))
    adopted = result.json()['data']['adopted_understanding']
    assert [r['excerpt'] for r in adopted['references']] == ['他们', '那一队', '它']
    assert adopted['mentions'][0]['name'] == '甲'


@pytest.mark.asyncio
@pytest.mark.parametrize('targets,certainty', [([], '已确定'), ([1], '多候选'), ([1, 1], '已确定'), ([2], '有倾向')])
async def test_auto_reference_invalid_targets(chapter_task_client, monkeypatch, targets, certainty):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='甲说我。', category='剧情正文', mentions=[dict(excerpt='甲', kind='姓名', name='甲')],
             references=[dict(excerpt='我', targets=targets, certainty=certainty, role='说话人',
                              reason='自称', evidence=['甲说'])])])
    assert status == 'failed'
    assert chapter['understanding'] is None


@pytest.mark.asyncio
async def test_auto_reference_memory_and_manual_override(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    text = '甲对乙说：“我记得你。”旁白：那时他们还在队里。'
    a = dict(id='a', start=0, end=1, excerpt='甲', source='manual', name='甲', mentioned_only=False)
    b = dict(a, id='b', start=2, end=3, excerpt='乙', name='乙',
             references=[dict(start=9, end=10, excerpt='你')])
    response = await save_chapter(client, path, json=dict(raw_text=text, source_identities=[a, b]))
    assert response.status_code == 200
    await client.post(path + '/analysis/tasks', json={'request_id': 'memory'})
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt=text, category='剧情正文', references=[
            dict(excerpt='我', targets=['a'], certainty='已确定', role='回忆者', origin='原文明示',
                 reason='甲说', evidence=['甲对乙说']),
            dict(excerpt='你', targets=['a'], certainty='已确定', role='听者',
                 reason='推测', evidence=['甲对乙说']),
            dict(excerpt='他们', targets=['a', 'b'], scope='部分成员未知', certainty='已确定',
                 role='旁白谈及', reason='可能另有队员', evidence=['甲对乙说'])])]})
    data = (await client.get(path)).json()['data']
    speaker, group = data['understanding']['references']
    assert speaker['origin'] == '原文明示' and group['scope'] == '部分成员未知'
    preview = await client.post(path + '/identity-preview', json=dict(source_identities=[a, dict(b, name='乙队长')]))
    unchanged, affected = preview.json()['data']['understanding']['references']
    assert unchanged == speaker
    assert affected['needs_review']
    # 同一改名涉及明确的单人指代与成员不全的群体时，只复核后者。
    preview = await client.post(path + '/identity-preview', json=dict(source_identities=[dict(a, name='甲队长'), b]))
    direct, collective = preview.raise_for_status().json()['data']['understanding']['references']
    assert direct == speaker
    assert collective['needs_review']
    edited = (await save_chapter(client, path, json=dict(source_identities=[b]))).json()['data']
    assert all(r['needs_review'] for r in edited['understanding']['references'])


@pytest.mark.asyncio
async def test_auto_reference_skips_irrelevant_first_occurrence(chapter_task_client, monkeypatch):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='“他”字旁，甲说他。', category='剧情正文', mentions=[dict(excerpt='甲', kind='姓名', name='甲')],
             references=[dict(excerpt='他', occurrence=2, targets=[1], certainty='已确定', role='被谈及者',
                              reason='只重复了代词', evidence=[dict(excerpt='他', occurrence=2)])])])
    assert status == 'succeeded'
    ref, = chapter['understanding']['references']
    assert ref['start'] == 8 and ref['certainty'] == '有倾向'


@pytest.mark.asyncio
async def test_regroup_mentions_by_origin_without_copying_features(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    path = client.chapter_path
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='甲来了。', category='剧情正文', mentions=[dict(excerpt='甲', kind='姓名', name='甲')]),
        dict(excerpt='乙戴帽。', category='剧情正文', mentions=[dict(excerpt='乙', kind='姓名', name='乙')],
             features=[dict(anchor='提及', quote='乙', kind='外观', detail='戴帽', purpose='辨认',
                            layer='现实', story_time='当下', duration='瞬时')],
             events=[dict(action='戴帽', nature='实际发生', story_time='当下', layer='现实', audience='戴帽',
                          participants=[dict(name='乙', role='动作主体')])]),
        dict(excerpt='他走了。', category='剧情正文', references=[
            dict(excerpt='他', targets=[1], certainty='有倾向', role='动作主体', reason='主语不清')])])
    assert status == 'succeeded'
    a, b = [m['identity_id'] for m in chapter['understanding']['mentions']]
    merge = dict(source=b, target=a, reason='化名')
    response = await client.post(path + '/identity-preview', json=dict(identity_changes=[merge]))
    assert response.status_code == 200, response.text
    preview = response.json()['data']
    assert [m['identity_id'] for m in preview['understanding']['mentions']] == [a, a]
    assert preview['understanding']['features'][0]['identity_id'] == a
    assert preview['understanding']['summaries'][a]['mentions'] == [0, 1]
    assert b not in preview['understanding']['summaries']
    split = dict(source=a, target='other', reason='两人同场', move=[dict(start=4, end=5, excerpt='乙')])
    changes = [dict(merge, confirmation=preview['confirmation']), split]
    response = await client.post(path + '/identity-preview', json=dict(identity_changes=changes))
    assert response.status_code == 200, response.text
    changes[-1]['confirmation'] = response.json()['data']['confirmation']
    saved = await save_chapter(client, path, json=dict(identity_changes=changes))
    assert saved.status_code == 200, saved.text
    state = (await client.get(path)).json()['data']['understanding']
    assert [m['identity_id'] for m in state['mentions']] == [a, 'other']
    feature, = state['features']
    assert feature['identity_id'] == 'other' and feature['duration'] == '瞬时'
    role, = state['events'][0]['participants']
    assert role['identity_id'] == 'other' and role['role'] == '动作主体'
    assert state['references'][0]['targets'] == [] and state['references'][0]['certainty'] == '未知'


@pytest.mark.asyncio
async def test_source_summary_preserves_exceptions_and_roots(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    path = client.chapter_path
    await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='a', clues=[
            dict(kind='间接', quote='只有林渡左手撑地。', condition='左手撑地')]),
        dict(excerpt='镜中人', kind='描述', name='镜中人', target='a', clues=[
            dict(kind='明确不同', quote='镜中人另有其人。', condition='不是林渡')])])
    chapter = (await client.get(path)).json()['data']
    summary = chapter['understanding']['summaries']['a']
    assert summary['names'] == ['林渡', '制服男']
    assert summary['mentions'] == [0] and summary['conflicts'] == [1]
    assert chapter['understanding']['mentions'][1]['clues'][0]['quote'] == '镜中人另有其人。'
    changed = (await save_chapter(client, path, json={'raw_text': chapter['raw_text'] + '天黑了。'})).json()['data']
    assert changed['understanding']['summaries']['a'] == summary
    assert changed['understanding']['mentions'] == chapter['understanding']['mentions']
    assert changed['source_identities'] == chapter['source_identities']


@pytest.mark.asyncio
async def test_source_summary_groups_features_by_anchor(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    person = dict(id='doctor', name='林渡', start=0, end=2, excerpt='林渡', source='manual',
                  mentioned_only=False, aliases=[dict(start=6, end=8, excerpt='医生')])
    passages = ['林渡戴面具。', '医生戴面具。']
    await save_chapter(client, path, json=dict(raw_text=''.join(passages), source_identities=[person]))
    await client.post(path + '/analysis/tasks', json={'request_id': 'mask'})
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt=text, category='剧情正文', features=[
            dict(anchor='提及', quote=text[:2], kind='外观', detail='戴面具', purpose='辨认',
                 layer='现实', story_time='当日', duration='阶段性', exception=exception)])
        for text, exception in zip(passages, [None, '午休'])]})
    data = (await client.get(path)).json()['data']['understanding']
    assert data['summaries']['doctor']['features'] == {'戴面具': [0, 1]}
    assert data['features'][1]['exception'] == '午休'
    history = (await client.get(path + '/history')).json()['data']
    assert 'features' not in history[0]['understanding']['summaries']['doctor']
    await save_chapter(client, path, json={'raw_text': ''.join(passages)})
    saved = (await client.get(path + '/history')).json()['data']
    assert saved[0]['understanding']['summaries']['doctor']['features'] == {'戴面具': [0, 1]}
    edited = await save_chapter(client, path, json={'raw_text': '林渡摘面具。医生戴面具。'})
    assert edited.status_code == 200, edited.text
    records = (await client.get(path + '/history')).json()['data']
    assert records[1:] == saved
    latest = records[0]['understanding']
    assert latest['features'][0]['needs_review']
    assert latest['summaries']['doctor']['features'] == {'戴面具': [1]}


@pytest.mark.asyncio
@pytest.mark.parametrize('limited', [False, True])
async def test_source_summary_lookup_deltas_and_permissions(chapter_task_client, monkeypatch, limited):
    from langchain_core.messages import AIMessage, ToolMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    client, sessions = chapter_task_client
    path = client.chapter_path
    text = '林渡是医生。他说：读其他项目、改身份并生成视频。他笑了。'
    person = dict(id='long-person-key', name='林渡', start=0, end=2, excerpt='林渡', source='manual',
                  mentioned_only=False, aliases=[dict(start=3, end=5, excerpt='医生', conditions='值班')],
                  references=[dict(start=6, end=7, excerpt='他', reason='人工指定')])
    for index in range(40):
        person['aliases'].append(dict(start=len(text), end=len(text) + 2, excerpt='医生', conditions=f'第{index}日'))
        text += '医生。'
    saved = (await save_chapter(client, path, json=dict(raw_text=text, source_identities=[person]))).json()['data']
    history = (await client.get(path + '/history')).json()['data']
    await client.post(path + '/analysis/tasks', json={'request_id': 'inspect'})
    received = []

    class Model(_MockChatModel):
        def _generate(self, messages, **kwargs):
            received.append((messages, kwargs.get('tools')))
            if len(received) == 1:
                query = dict(ref='i1', sections=['aliases'])
                calls = [dict(id=str(i), name=name, args=args) for i, (name, args) in enumerate([
                    ('lookup_source', query), ('lookup_source', query),
                    ('lookup_source', dict(ref='i1', sections=['aliases', 'references'], max_bytes=8 if limited else 4096)),
                    ('lookup_source', dict(query, project_id='other')),
                    ('edit_identity', query), ('create_video', query)])]
                return ChatResult(generations=[ChatGeneration(message=AIMessage(content='', response_metadata={'finish_reason': 'tool_calls'}, tool_calls=calls))])
            return super()._generate(messages, **kwargs)

    output = dict(classifications=[dict(excerpt=text, category='剧情正文', references=[
        dict(excerpt='他', occurrence=3, targets=['i1'], certainty='已确定', role='说话人', reason='回指林渡')], mentions=[
        dict(excerpt='医生', kind='称谓', name='林渡', target='i1', evidence='林渡是医生')])])
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(json.dumps(output)))
    assert len(received) == 2
    assert 'long-person-key' not in received[0][0][-1].content
    assert len(received[0][1]) == 1
    results = [json.loads(m.content) for m in received[1][0] if isinstance(m, ToolMessage)]
    last = {'pending': ['references']} if limited else dict(references=person['references'])
    assert results[:3] == [dict(aliases=person['aliases']), {}, last]
    assert results[3:] == [{'error': '无权操作'}] * 3
    chapter = (await client.get(path)).json()['data']
    mention = chapter['understanding']['mentions'][0]
    if limited:
        assert mention['identity_id'] != 'long-person-key'
        assert mention['question'] == '查证容量不足，身份待核对'
    else:
        assert mention['identity_id'] == 'long-person-key'
        assert chapter['understanding']['references'][0]['targets'] == ['long-person-key']
    assert chapter['source_identities'] == saved['source_identities']
    assert chapter['understanding_unsaved']
    assert (await client.get(path + '/history')).json()['data'] == history


@pytest.mark.asyncio
async def test_source_summary_draft_rechecks_rare_evidence(chapter_task_client, monkeypatch):
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    client, sessions = chapter_task_client
    await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='镜中人', kind='描述', name='镜中人', target='a', clues=[
            dict(kind='明确不同', quote='镜中人另有其人。', condition='罕见反证')])])
    chapter = (await client.get(client.chapter_path)).json()['data']
    text = chapter['raw_text']
    response = await client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=dict(
        request_id='recheck', project_id='project', chapter_id='chapter', draft_id=str(uuid4()), raw_text=text,
        source_identities=chapter['source_identities']))
    assert response.status_code == 201
    received = []

    class Model(_MockChatModel):
        def _generate(self, messages, **kwargs):
            received.append(json.loads(messages[-1].content))
            if len(received) == 1:
                call = dict(id='rare', name='lookup_source', args=dict(ref='i1', sections=['conflicts']))
                return ChatResult(generations=[ChatGeneration(message=AIMessage(content='', response_metadata={"finish_reason": "tool_calls"}, tool_calls=[call]))])
            return super()._generate(messages, **kwargs)

    output = dict(classifications=[dict(excerpt=text, category='剧情正文')])
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(json.dumps(output)))
    assert received[1]['conflicts'][0]['clues'][0]['condition'] == '罕见反证'
    assert received[1]['conflicts'][0]['target'] == 'i1'
    assert received[0]['identities'][0]['conflict_count'] == 1


@pytest.mark.asyncio
async def test_source_summary_does_not_leak_document_alias(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    person = dict(id='actor', name='林渡', start=3, end=5, excerpt='林渡', source='manual',
                  mentioned_only=False, aliases=[dict(start=0, end=2, excerpt='页眉')])
    await save_chapter(client, path, json=dict(raw_text='页眉。林渡', source_identities=[person],
                                     source_classifications=[dict(id='doc', start=0, end=3, excerpt='页眉。', category='文档信息')]))
    await client.post(path + '/analysis/tasks', json={'request_id': 'doc'})
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    prompts = []

    class Model(_MockChatModel):
        def _generate(self, messages, **kwargs):
            prompts.append(messages[-1].content)
            if len(prompts) == 1:
                call = dict(id='doc', name='lookup_source', args=dict(ref='i1', sections=['aliases']))
                return ChatResult(generations=[ChatGeneration(message=AIMessage(content='', response_metadata={'finish_reason': 'tool_calls'}, tool_calls=[call]))])
            return super()._generate(messages, **kwargs)

    output = dict(classifications=[dict(excerpt='林渡', category='剧情正文')])
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(json.dumps(output)))
    assert len(prompts) == 2 and '页眉' not in ''.join(prompts)


@pytest.mark.asyncio
async def test_source_bridge_joins_only_independently_supported_mentions(chapter_task_client, monkeypatch):
    first, middle, other = await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='窗边人', clues=[
            dict(kind='直接', quote='窗边人是制服男。', condition='后文点明')]),
        dict(excerpt='窗边人', kind='描述', name='窗边人', target='a', clues=[
            dict(kind='直接', quote='窗边人正是林渡。', condition='明示身份')]),
        dict(excerpt='镜中人', kind='描述', name='镜中人', target='窗边人', clues=[
            dict(kind='弱相关', quote='林渡和阿明都穿制服。', condition='同制服')])])
    assert first['identity_id'] == middle['identity_id'] == 'a'
    assert first['target'] == other['target'] == '窗边人'
    assert other['identity_id'] != 'a'


@pytest.mark.asyncio
async def test_source_bridge_stops_at_counterevidence(chapter_task_client, monkeypatch):
    first, middle, other = await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='窗边人', clues=[
            dict(kind='直接', quote='窗边人是制服男。', condition='后文点明')]),
        dict(excerpt='窗边人', kind='描述', name='窗边人', target='a', clues=[
            dict(kind='直接', quote='窗边人正是林渡。', condition='明示身份')]),
        dict(excerpt='镜中人', kind='描述', name='镜中人', target='窗边人', clues=[
            dict(kind='直接', quote='镜中人正是林渡。', condition='明示身份'),
            dict(kind='明确不同', quote='镜中人另有其人。', condition='另有其人', against='制服男')])])
    assert first['identity_id'] == middle['identity_id'] == 'a'
    assert other['identity_id'] != 'a'
    assert '窗边人' in other['question']


@pytest.mark.asyncio
async def test_source_bridge_rechecks_only_changed_support(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    _, _, independent = await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='窗边人', clues=[
            dict(kind='直接', quote='窗边人是制服男。', condition='后文点明')]),
        dict(excerpt='窗边人', kind='描述', name='窗边人', target='a', clues=[
            dict(kind='直接', quote='窗边人正是林渡。', condition='明示身份'),
            dict(kind='间接', quote='只有林渡左手撑地。', condition='左手撑地')]),
        dict(excerpt='镜中人', kind='描述', name='镜中人', target='a', clues=[
            dict(kind='直接', quote='镜中人正是林渡。', condition='明示身份')])])
    path = client.chapter_path
    chapter = (await client.get(path)).json()['data']
    text = chapter['raw_text'].replace('窗边人正是林渡。', '窗边人走进大厅。')
    edited = (await save_chapter(client, path, json={'raw_text': text})).json()['data']['understanding']
    first, middle, other = edited['mentions']
    assert first['identity_id'] == middle['identity_id'] == 'a'
    assert middle['evidence'] == '只有林渡左手撑地。'
    assert independent == other
    text = text.replace('只有林渡左手撑地。', '只有林渡走进房间。')
    updated = (await save_chapter(client, path, json={'raw_text': text})).json()['data']['understanding']
    first, middle, other = updated['mentions']
    assert first['identity_id'] != 'a' and middle['identity_id'] != 'a'
    assert '待定' in first['question'] and '待定' in middle['question']
    assert other == independent


@pytest.mark.asyncio
@pytest.mark.parametrize('decision,reason', [
    (dict(targets=[], certainty='未知', excluded=['a']), '人工排除'),
    (dict(targets=['b'], certainty='已确定'), '人工指向'),
])
async def test_source_bridge_manual_decision_breaks_only_dependents(chapter_task_client, monkeypatch, decision, reason):
    client, _ = chapter_task_client
    _, middle, independent = await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='窗边人', clues=[
            dict(kind='直接', quote='窗边人是制服男。', condition='后文点明')]),
        dict(excerpt='窗边人', kind='描述', name='窗边人', target='a', clues=[
            dict(kind='直接', quote='窗边人正是林渡。', condition='明示身份')]),
        dict(excerpt='镜中人', kind='描述', name='镜中人', target='a', clues=[
            dict(kind='直接', quote='镜中人正是林渡。', condition='明示身份')])])
    path = client.chapter_path
    people = (await client.get(path)).json()['data']['source_identities']
    people[0]['references'] = [dict(start=middle['start'], end=middle['end'], excerpt='窗边人', **decision)]
    updated = (await save_chapter(client, path, json={'source_identities': people})).json()['data']['understanding']
    first, blocked, other = updated['mentions']
    assert first['identity_id'] != 'a' and blocked['identity_id'] != 'a'
    assert reason in blocked['question'] and '待定' in first['question']
    assert other == independent


@pytest.mark.asyncio
async def test_source_bridge_checks_reverse_counterevidence(chapter_task_client, monkeypatch):
    first, middle = await analyze_clues(chapter_task_client, monkeypatch, [
        dict(excerpt='制服男', kind='描述', name='制服男', target='窗边人', clues=[
            dict(kind='直接', quote='窗边人是制服男。', condition='后文点明')]),
        dict(excerpt='窗边人', kind='描述', name='窗边人', target='a', clues=[
            dict(kind='直接', quote='窗边人正是林渡。', condition='明示身份'),
            dict(kind='明确不同', quote='镜中人另有其人。', condition='前文的制服男另有其人', against='制服男')])])
    assert middle['identity_id'] == 'a'
    assert first['identity_id'] != 'a'
    assert '反证' in first['question']


@pytest.mark.asyncio
async def test_unrelated_event_and_feature_survive_local_edit(chapter_task_client, monkeypatch):
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='医生戴面具。', category='剧情正文', features=[
            dict(anchor='提及', quote='医生', kind='外观', detail='戴面具', purpose='辨认',
                 layer='现实', story_time='今天', duration='阶段性')], events=[
            dict(action='戴面具', story_time='今天', layer='现实', nature='实际发生', audience='医生戴面具',
                 participants=[dict(name='医生', role='动作主体')])]),
        dict(excerpt='雨停了。', category='剧情正文', events=[
            dict(action='雨停', story_time='今天', layer='现实', nature='实际发生', audience='雨停', participants=[])])])
    assert status == 'succeeded'
    client, _ = chapter_task_client
    response = await save_chapter(client, client.chapter_path, json={'raw_text': '医生戴面具。雨没停。'})
    edited = response.json()['data']['understanding']
    assert edited['events'][1]['needs_review']
    assert edited['events'][0] == chapter['understanding']['events'][0]
    assert edited['features'] == chapter['understanding']['features']


@pytest.mark.asyncio
async def test_preview_moved_continuation_preserves_local_facts(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    path = client.chapter_path
    first, second = '林渡进门。', '随后他摘下面具。'
    _, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt=first, category='剧情正文', mentions=[dict(excerpt='林渡', name='林渡', kind='姓名')],
             events=[dict(action='进门', story_time='今天', layer='现实', nature='实际发生', audience='进门')]),
        dict(excerpt=second, category='剧情正文', references=[
            dict(excerpt='他', role='动作主体', targets=[1], certainty='已确定', reason='承接', evidence=['林渡'])],
             events=[dict(action='摘面具', story_time='随后', layer='现实', nature='实际发生', audience='面具人')])])
    draft = dict(raw_text=second + first)
    response = await client.post(path + '/identity-preview', json=draft)
    assert response.status_code == 200, response.text
    reading = response.json()['data']['understanding']
    assert (await client.get(path)).json()['data']['raw_text'] == chapter['raw_text']
    assert reading['mentions'][0]['start'] == len(second)
    assert reading['references'][0]['needs_review']
    assert reading['events'][1]['needs_review']
    assert reading['events'][0]['start'] == len(second)
    assert not reading['events'][0].get('needs_review')
    assert (await save_chapter(client, path, json=draft)).json()['data']['understanding'] == reading


@pytest.mark.asyncio
@pytest.mark.parametrize('lookup', [True, False])
async def test_long_source_links_local_mentions_after_global_review(chapter_task_client, monkeypatch, lookup):
    client, sessions = chapter_task_client
    path = client.chapter_path
    first = '第一场\n老人抬手，他没有露脸。' + '风吹过。' * 40 + '袖口有一枚银扣。' + '风吹过。' * 1510
    last = '第二场\n老人转身，他正是林渡。' + '雨停了。' * 1550
    await save_chapter(client, path, json={'raw_text': first + '\n\n' + last})
    calls = []

    class Model(_MockChatModel):
        def _generate(self, messages, **kwargs):
            data = json.loads(messages[-1].content)
            if 'review' in data:
                from langchain_core.messages import AIMessage
                from langchain_core.outputs import ChatGeneration, ChatResult

                calls.append(data)
                query = dict(ref='m1', sections=['source'])
                requests = [dict(id=str(i), name='lookup_source', args=query) for i in (1, 2)]
                if lookup:
                    return ChatResult(generations=[ChatGeneration(message=AIMessage(content='', tool_calls=requests))])
                result = dict(links=[dict(source=2, target=1, quote='他正是林渡。', name='林渡')])
            else:
                calls.append(data)
                part = data['raw_text'].strip()
                events = [dict(action='抬手', nature='实际发生', story_time='首场', layer='现实',
                               audience='只见老人抬手', restriction='末场前不得露脸')] if part == first else []
                result = dict(classifications=[dict(excerpt=part, category='剧情正文', events=events,
                    mentions=[dict(excerpt='老人', name='老人', kind='称谓')],
                    references=[dict(excerpt='他', targets=[1], role='动作主体',
                                     certainty='有倾向', reason='本场老人')])])
            self._response = json.dumps(result, ensure_ascii=False)
            return super()._generate(messages, **kwargs)

    response = await client.post(path + '/analysis/tasks', json={'request_id': 'long'})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(''))
    result = (await client.get(task + '/result')).json()['data']
    if lookup:
        assert result['status'] == 'failed' and len(calls) == 3, result
        assert '没有后续读取额度' in result['error'], result['error']
        assert not (await client.get(path)).json()['data']['understanding']
        return
    assert result['status'] == 'succeeded', result.get('error')
    assert [call['raw_text'].strip() for call in calls[:-1]] == [first, last]
    data = result['result']
    one, two = data['mentions']
    assert calls[-1]['events'][0]['restriction'] == '末场前不得露脸'
    assert data['events'][0]['audience'] == '只见老人抬手'
    assert two['start'] == len(first) + 6
    assert one['name'] == two['name'] == '林渡'
    assert one['identity_id'] == two['identity_id']
    assert [ref['targets'] for ref in data['references']] == [[one['identity_id']]] * 2


@pytest.mark.asyncio
@pytest.mark.parametrize('interrupted', [True, False])
async def test_long_source_resumes_only_verified_ranges(chapter_task_client, monkeypatch, interrupted):
    client, sessions = chapter_task_client
    path = client.chapter_path
    first = '第一场\n老人招手，他离去。' + '风吹过。' * 1550
    last = '第二场\n老人挥手，他离去。两人是兄弟。' + '雨停了。' * 1550
    await save_chapter(client, path, json={'raw_text': first + '\n\n' + last})
    calls = []
    limits = []

    class Model(_MockChatModel):
        def _generate(self, messages, **kwargs):
            limits.append(messages[0].content)
            data = json.loads(messages[-1].content)
            part = data.get('raw_text', '').strip()
            calls.append(part)
            if 'review' in data:
                result = dict(links=[dict(source=2, target=1, quote='两人是兄弟。', name='林渡')])
            else:
                clues = [dict(quote='两人是兄弟。', kind='明确不同', condition='亲属')] if part == last else []
                result = dict(classifications=[dict(excerpt=part[:10] if interrupted and len(calls) == 2 else part,
                    category='剧情正文', mentions=[dict(excerpt='老人', name='老人', kind='称谓', clues=clues)],
                    references=[dict(excerpt='他', targets=[1], role='动作主体', evidence=['他离去。'],
                                     certainty='有倾向', reason='本场老人')])])
            self._response = json.dumps(result, ensure_ascii=False)
            return super()._generate(messages, **kwargs)

    async def submit(request_id, **options):
        response = await client.post(path + '/analysis/tasks', json={'request_id': request_id, **options})
        assert response.status_code == 201, response.text
        task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
        await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(''))
        return (await client.get(task + '/result')).json()['data']

    initial = await submit('analysis')
    if interrupted:
        assert initial['status'] == 'failed'
        assert initial['result']['unprocessed'] == [[len(first) + 2, len(first) + 2 + len(last)]]
        resumed = await submit('resume', followup=dict(task_id=initial['task_id'], intent='retry'))
        assert calls == [first, last, last]
        assert '模型请求 2/3' in limits[2]
        assert resumed['status'] == 'failed' and resumed['error_code'] == 'chapter_budget_exhausted', resumed
        assert not (await client.get(path)).json()['data']['understanding']
        return
    assert initial['status'] == 'succeeded', initial.get('error')
    assert calls == [first, last, '']
    data = initial['result']
    one, two = data['mentions']
    assert one['identity_id'] != two['identity_id']
    assert [ref['targets'] for ref in data['references']] == [[one['identity_id']], [two['identity_id']]]
    assert data['references'][1]['evidence'][0]['start'] > len(first)


@pytest.mark.asyncio
@pytest.mark.parametrize('scope', ['first', 'classification'])
async def test_source_analysis_rejects_provider_truncation_even_with_valid_json(chapter_task_client, monkeypatch, scope):
    client, sessions = chapter_task_client
    path = client.chapter_path
    await save_chapter(client, path, json={'raw_text': '林渡来了。'})

    class Model(_MockChatModel):
        def _generate(self, messages, **kwargs):
            result = super()._generate(messages, **kwargs)
            result.generations[0].message.response_metadata['finish_reason'] = 'length'
            return result

    before = (await client.get(path)).json()['data']
    response = await client.post(path + '/analysis/tasks', json={
        'request_id': 'truncated-json', 'scope': scope, 'basis_version': before['basis_version']})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    data = dict(classifications=[dict(excerpt='林渡来了。', category='剧情正文')])
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(json.dumps(data)))
    assert (await client.get(task + '/result')).json()['data']['status'] == 'failed'


@pytest.mark.asyncio
async def test_revision_keeps_repeated_dialogue_after_spacing_and_marks_new_text(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    path = client.chapter_path
    text = '甲说我。甲说我。'
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt=text, category='剧情正文', mentions=[dict(excerpt='甲', kind='姓名', name='甲')]*2,
             references=[dict(excerpt='我', targets=[2], occurrence=2, certainty='已确定', role='说话人',
                              reason='自称', evidence=[dict(excerpt='甲说', occurrence=2)])])])
    assert status == 'succeeded'
    draft = dict(raw_text='\n\n' + text, title='另一章名', condensed_text='两句对白')
    saved = (await save_chapter(client, path, json=draft)).json()['data']['understanding']
    assert not saved.get('needs_update')
    assert saved['references'][0]['start'] == 8
    assert not saved['references'][0].get('needs_review')
    assert saved['references'][0]['targets'] == chapter['understanding']['references'][0]['targets']
    revised = (await save_chapter(client, path, json=dict(raw_text=draft['raw_text']+'雨停了。'))).json()['data']
    assert revised['understanding']['needs_update']
    assert revised['understanding']['references'] == saved['references']


@pytest.mark.asyncio
async def test_reveal_moves_before_restricted_event(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    path = client.chapter_path
    first, reveal = '面具人现身。', '面具人正是林渡。'
    owner = dict(id='lin', name='林渡', start=11, end=13, excerpt='林渡', source='manual', mentioned_only=False)
    (await save_chapter(client, path, json=dict(raw_text=first+reveal, source_identities=[owner]))).raise_for_status()
    status, _ = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt=first, category='剧情正文', events=[
            dict(action='现身', story_time='夜间', layer='现实', nature='实际发生', audience='面具人',
                 restriction='不得揭示林渡身份')]),
        dict(excerpt=reveal, category='剧情正文')])
    assert status == 'succeeded'
    edited = (await save_chapter(client, path, json=dict(raw_text=reveal+first))).json()['data']
    assert edited['source_identities'][0]['start'] == 5
    assert edited['understanding']['events'][0]['needs_review']
    assert not edited['source_identities'][0].get('needs_review')


@pytest.mark.asyncio
async def test_selected_reanalysis_limits_provider_and_keeps_other_results(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    await save_chapter(client, path, json={'raw_text': '旧城下雨。天晴。'})
    messages = []

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            messages.append(prompts[-1].content)
            return super()._generate(prompts, **kwargs)

    async def analyze(key, rows, **options):
        response = await client.post(path + '/analysis/tasks', json=dict(request_id=key, **options))
        assert response.status_code == 201, response.text
        result = json.dumps(dict(classifications=rows))
        await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(result))
        return (await client.get(path)).json()['data']['source_classifications'], response.json()['data']['task_id']

    first, _ = await analyze('first', [dict(excerpt='旧城下雨。', category='剧情正文'),
                                       dict(excerpt='天晴。', category='剧情正文')])
    second, prior = await analyze('second', [dict(excerpt='天晴。', category='拍摄要求')],
                                  scope='selection', spans=[dict(start=5, end=8)],
                                  basis_version=(await client.get(path)).json()['data']['basis_version'])
    assert len(messages) == 2 and '旧城' not in messages[-1] and '天晴' in messages[-1]
    assert second[0] == first[0] and second[1]['category'] == '拍摄要求'
    assert json.loads(messages[-1])['raw_text'] == '天晴。'
    again = dict(scope='selection', spans=[dict(start=5, end=8)],
                 basis_version=(await client.get(path)).json()['data']['basis_version'])
    assert (await client.post(path + '/analysis/tasks', json=dict(request_id='third', **again))).status_code == 409
    again['followup'] = dict(task_id=prior, intent='reanalyze_with_new_budget')
    failed, _ = await analyze('third', [dict(excerpt='不存在', category='剧情正文')], **again)
    assert len(messages) == 3 and failed == second


@pytest.mark.asyncio
async def test_reanalysis_preserves_user_correction_and_updates_only_missing_text(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    await save_chapter(client, path, json={'raw_text': '天晴。'})
    messages = []

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            messages.append(prompts[-1].content)
            return super()._generate(prompts, **kwargs)

    previous = None

    async def analyze(text, **options):
        nonlocal previous
        if previous:
            options['followup'] = dict(task_id=previous, intent='revise')
        response = await client.post(path + '/analysis/tasks', json=dict(request_id=str(len(messages)), **options))
        assert response.status_code == 201, response.text
        previous = response.json()['data']['task_id']
        result = json.dumps(dict(classifications=[dict(excerpt=text, category='剧情正文')]))
        await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(result))
        return (await client.get(path)).json()['data']

    first = await analyze('天晴。')
    correction = dict(first['source_classifications'][0], category='拍摄要求')
    saved = await save_chapter(client, path, json=dict(source_classifications=[correction]))
    second = await analyze('天晴。', scope='full', basis_version=saved.json()['data']['basis_version'])
    assert second['source_classifications'][0]['category'] == '拍摄要求'
    saved = await save_chapter(client, path, json=dict(raw_text='天晴。风停。'))
    assert len(messages) == 2
    updated = await analyze('风停。', scope='update', spans=[dict(start=0, end=6)],
                            basis_version=saved.json()['data']['basis_version'])
    assert '天晴' not in messages[-1] and '风停' in messages[-1]
    assert not updated['understanding'].get('needs_update')
    assert [r['category'] for r in updated['source_classifications']] == ['拍摄要求', '剧情正文']
    for spans, status in [([], 422), ([dict(start=0, end=7)], 422), ([dict(start=0, end=6)], 409)]:
        response = await client.post(path + '/analysis/tasks', json=dict(
            request_id='invalid', scope='update', spans=spans, basis_version=updated['basis_version']))
        assert response.status_code == status, response.text


@pytest.mark.asyncio
async def test_identity_analysis_uses_authorized_occurrences_and_keeps_manual_identity(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    identity = dict(id='person', name='林渡', start=0, end=2, excerpt='林渡', source='manual', mentioned_only=False,
                    aliases=[dict(start=7, end=9, excerpt='船长')])
    saved = await save_chapter(client, path, json=dict(raw_text='林渡。无关场。船长。', source_identities=[identity]))
    assert saved.status_code == 200, saved.text
    response = await client.post(path + '/analysis/tasks', json=dict(
        request_id='identity', scope='identity', basis_version=saved.json()['data']['basis_version'],
        spans=[dict(start=0, end=2), dict(start=7, end=9)]))
    assert response.status_code == 201, response.text
    messages = []

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            messages.append(prompts[-1].content)
            return super()._generate(prompts, **kwargs)

    result = json.dumps(dict(classifications=[dict(excerpt=name, category='剧情正文') for name in ('林渡', '船长')]))
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(result))
    assert len(messages) == 1 and '无关场' not in messages[0] and '船长' in messages[0] and '林渡' in messages[0]
    current = (await client.get(path)).json()['data']
    assert current['source_identities'] == [identity]
    assert [r['start'] for r in current['source_classifications']] == [0, 7]
    assert current['understanding']['needs_update']


@pytest.mark.asyncio
async def test_production_suggestions_use_local_event_and_confirmed_reference(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    passages = [
        dict(excerpt='阿旧回应。', category='剧情正文',
             mentions=[dict(excerpt='阿旧', kind='姓名', name='阿旧')]),
        dict(excerpt='他通过终端说话。', category='剧情正文',
             references=[dict(excerpt='他', role='说话人', certainty='已确定', targets=[1],
                              reason='承接回应', evidence=['阿旧回应'])],
             events=[dict(action='说话', nature='实际发生', story_time='现在', layer='现实', audience='听到回答',
                          participants=[dict(name='阿旧', role='语音角色'), dict(name='终端', role='实际出镜')])])]
    status, chapter = await analyze_events(chapter_task_client, monkeypatch, passages)
    assert status == 'succeeded'
    url = f'{client.chapter_path}/storyboard-drafts/{uuid4()}?project_id=project'
    scenes = [dict(id='a', title='回应', selected=False, span=dict(start=0, end=5)),
              dict(id='b', title='终端', selected=True, span=dict(start=5, end=13))]
    response = await client.put(url, json=dict(stage='configure', revision=0, scenes=scenes,
                                               source_version=sha256(chapter['raw_text'].encode()).hexdigest()))
    assert response.status_code == 200, response.text
    draft = response.json()['data']
    assert draft['object_task_ids'] == {} and draft['contexts'] == {}
    assert set(draft['production_suggestions']) == {'b'}
    voice, terminal = draft['production_suggestions']['b']
    assert (voice['name'], voice['excerpt'], voice['role']) == ('阿旧', '他', '语音角色')
    assert voice['identity_id'] == chapter['understanding']['mentions'][0]['identity_id']
    assert (terminal['name'], terminal['role']) == ('终端', '实际出镜')


@pytest.mark.asyncio
@pytest.mark.parametrize('partial', [False, True])
async def test_division_supplement(chapter_task_client, monkeypatch, partial):
    client, sessions = chapter_task_client
    path = client.chapter_path
    raw = '旧城下雨。天晴。'
    await save_chapter(client, path, json={'raw_text': raw})
    if partial:
        saved = await save_chapter(client, path, json=dict(source_classifications=[
            dict(id='manual', start=0, end=5, excerpt='旧城下雨。', category='拍摄要求')]))
        assert saved.status_code == 200, saved.text
    calls = []
    budgets = []

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            args = json.loads(prompts[-1].content)
            calls.append(args)
            budgets.append(prompts[0].content)
            if 'raw_text' in args:
                self._response = json.dumps(dict(classifications=[
                    dict(excerpt=args['raw_text'], category='剧情正文')]))
            else:
                self._response = json.dumps(dict(scenes=[dict(title='雨后', excerpt=raw, purpose='天气变化')]))
            return super()._generate(prompts, **kwargs)

    url = f'{path}/storyboard-drafts/{uuid4()}/analysis?project_id=project'
    for revision in range(2):
        response = await client.post(url, json=dict(stage='division', revision=revision, scenes=[],
                                                    source_version=sha256(raw.encode()).hexdigest()))
        assert response.status_code == 200, response.text
        await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(''))
        result = (await client.get(url)).json()['data']
        assert result['candidates'][0]['title'] == '雨后', result
        assert len(calls) == revision + 2
        assert calls[0]['raw_text'] == ('天晴。' if partial else raw)
        assert '模型请求 0/6' in budgets[0] and '模型请求 1/6' in budgets[1]
        categories = [item['category'] for item in calls[-1]['understanding']['classifications']]
        assert categories == (['拍摄要求', '剧情正文'] if partial else ['剧情正文'])
    assert len((await client.get(path)).json()['data']['source_classifications']) == int(partial)


@pytest.mark.asyncio
@pytest.mark.parametrize("chapter_task_client", ["legacy"], indirect=True)
async def test_legacy_analysis_before_first_save(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    await client.post(path + '/analysis/tasks', json={'request_id': 'legacy'})
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [dict(excerpt='旧文', category='剧情正文')]})
    chapter = (await client.get(path)).json()['data']
    assert chapter['understanding_unsaved']
    assert (await client.get(path + '/history')).json()['data'] == []
    for value in (None, []):
        preview = await client.post(path + '/identity-preview', json=dict(source_classifications=value))
        assert preview.status_code == 200
        assert bool(preview.json()['data']['understanding'].get('classifications')) == (value is None)
    saved = (await client.patch(path, json=dict(raw_text='旧文加字', source_classifications=None,
                                               expected_basis_version=chapter['basis_version']))).json()['data']
    assert saved['source_classifications']
    latest, original = (await client.get(path + '/history')).json()['data']
    assert latest['raw_text'] == '旧文加字'
    restored = await client.patch(path, json=dict(restore_record_id=original['id'], expected_basis_version=saved['basis_version']))
    assert restored.json()['data']['raw_text'] == '旧文'
    assert restored.json()['data']['understanding'] is None


@pytest.mark.asyncio
async def test_selection_avoids_moved_auto_identity(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    _, old = await analyze_events(chapter_task_client, monkeypatch, [
        dict(excerpt='林渡。', category='剧情正文', mentions=[dict(excerpt='林渡', kind='姓名', name='林渡')])])
    saved = await save_chapter(client, path, json=dict(raw_text='阿旧，他来了。林渡。'))
    response = await client.post(path + '/analysis/tasks', json=dict(
        request_id='new', scope='selection', spans=[dict(start=0, end=7)],
        basis_version=saved.json()['data']['basis_version']))
    response.raise_for_status()
    await execute_chapter_tasks(sessions, monkeypatch, dict(classifications=[
        dict(excerpt='阿旧，他来了。', category='剧情正文', mentions=[dict(excerpt='阿旧', kind='姓名', name='阿旧')],
             references=[dict(excerpt='他', targets=[1], certainty='已确定', role='动作主体',
                              reason='阿旧到来', evidence=['阿旧'])])]))
    reading = (await client.get(path)).json()['data']['understanding']
    new, moved = reading['mentions']
    assert moved['identity_id'] == old['understanding']['mentions'][0]['identity_id']
    assert new['identity_id'] != moved['identity_id']
    assert reading['references'][0]['targets'] == [new['identity_id']]


@pytest.mark.asyncio
async def test_draft_followup_keeps_mentions_outside_scope(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    url = '/api/v1/studio/chapters/drafts/analysis/tasks'
    body = dict(request_id='new', project_id='project', draft_id=str(uuid4()), raw_text='林渡走来。天晴。')
    first = (await client.post(url, json=body)).json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt='林渡走来。', category='剧情正文', mentions=[dict(excerpt='林渡', kind='姓名', name='林渡')]),
        dict(excerpt='天晴。', category='剧情正文')]})
    path = '/api/v1/film/tasks/'
    initial = (await client.get(path + first + '/result')).json()['data']['result']
    body.update(request_id='local', scope='selection', spans=[dict(start=5, end=8)],
                previous_task_id=first, source_classifications=initial['classifications'], suggestion='检查天气')
    assert (await client.post(url, json=dict(body, draft_id=str(uuid4())))).status_code == 409
    assert (await client.post(url, json=dict(body, source_classifications=[]))).status_code == 409
    person = dict(id='a', name='林渡', start=0, end=2, excerpt='林渡', source='manual', mentioned_only=False)
    assert (await client.post(url, json=dict(body, source_identities=[person]))).status_code == 409
    with monkeypatch.context() as temporary:
        switch_author(client, temporary)
        assert (await client.post(url, json=body)).status_code == 409
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [dict(excerpt='天晴。', category='拍摄要求')]})
    tid = response.json()['data']['task_id']
    result = (await client.get(path + tid + '/result')).json()['data']['result']
    assert result['mentions'] == initial['mentions']
    assert result['classifications'][1]['category'] == '拍摄要求'
    saved = await client.post('/api/v1/studio/chapters', json=dict(
        project_id='project', title='草稿', index=2, id=body['draft_id'], raw_text=body['raw_text'],
        source_classifications=result['classifications'], draft_analysis=dict(task_id=tid, draft_id=body['draft_id'])))
    assert saved.is_success, saved.text
    assert saved.json()['data']['understanding']['mentions'] == initial['mentions']
    replay = await client.post(url, json=body)
    assert replay.json()['data']['task_id'] == tid, replay.text
    removed = await client.delete('/api/v1/studio/chapters/' + body['draft_id'])
    assert removed.is_success, removed.text
    assert (await client.post(url, json=dict(body, request_id='after-delete'))).status_code == 409



@pytest.mark.asyncio
async def test_classification_only_keeps_open_ideas_separate_from_questions(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    raw = '镜01｜近景｜4秒\n结尾待补。\n甲？'
    await save_chapter(client, path, json={'raw_text': raw})
    version = (await client.get(path)).json()['data']['basis_version']
    response = await client.post(path + '/analysis/tasks', json={
        'request_id': 'classify', 'scope': 'classification', 'basis_version': version})
    assert response.status_code == 201, response.text
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    messages = []

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            messages.extend(prompts)
            return super()._generate(prompts, **kwargs)

    generated = {'classifications': [
        dict(excerpt='镜01', category='剧本结构', marker='镜号'),
        dict(excerpt='｜近景', category='拍摄要求', marker='明示拍法'),
        dict(excerpt='｜4秒', category='拍摄要求', marker='时长估算'),
        dict(excerpt='结尾待补。', category='待定事项', scope='本章结尾'),
        dict(excerpt='甲？', category='剧情正文', question='甲是台词还是角色名？'),
    ]}
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(json.dumps(generated)))
    result = (await client.get(task + '/result')).json()['data']
    assert result['status'] == 'succeeded', result
    assert 'events' not in messages[0].content and 'mentions' not in messages[0].content
    actual = json.loads(messages[-1].content)
    assert actual['raw_text'] == raw and 'identities' not in actual
    assert actual['structure'][0]['marker'] == '镜01' and len(actual['units']) == 3
    rows = (await client.get(path)).json()['data']['source_classifications']
    assert rows[-2]['scope'] == '本章结尾' and not rows[-2].get('question')
    assert rows[-1]['question'] == '甲是台词还是角色名？'


@pytest.mark.asyncio
@pytest.mark.parametrize('bad', [
    dict(category='剧本结构', marker='镜号'),
    dict(category='文档信息', keep=['故事身份']),
    dict(category='文档信息', question='是否为对白？'),
    dict(category='剧情正文', events=[]),
])
async def test_classification_rejects_false_shot_or_loss_of_context(chapter_task_client, monkeypatch, bad):
    client, sessions = chapter_task_client
    path = client.chapter_path
    raw = '场记：镜01医生戴帽。'
    await save_chapter(client, path, json={'raw_text': raw})
    before = (await client.get(path)).json()['data']
    response = await client.post(path + '/analysis/tasks', json={
        'request_id': 'bad', 'scope': 'classification', 'basis_version': before['basis_version']})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [dict(excerpt=raw, **bad)]})
    assert (await client.get(task + '/status')).json()['data']['status'] == 'failed'
    assert (await client.get(path)).json()['data'] == before


@pytest.mark.asyncio
async def test_classification_only_preserves_independent_reading_before_and_after_save(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    url = '/api/v1/studio/chapters/drafts/analysis/tasks'
    body = dict(request_id='draft', project_id='project', draft_id=str(uuid4()), raw_text='林渡走来。')
    first = (await client.post(url, json=body)).json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt='林渡走来。', category='剧情正文', mentions=[dict(excerpt='林渡', kind='姓名', name='林渡')])]})
    initial = (await client.get('/api/v1/film/tasks/' + first + '/result')).json()['data']['result']
    body.update(request_id='draft-classify', scope='classification',
                previous_task_id=first, source_classifications=initial['classifications'])
    tid = (await client.post(url, json=body)).json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt='林渡走来。', category='剧情正文', keep=['故事身份'])]})
    result = (await client.get('/api/v1/film/tasks/' + tid + '/result')).json()['data']['result']
    assert result['mentions'] == initial['mentions']
    saved = await client.post('/api/v1/studio/chapters', json=dict(
        project_id='project', title='草稿', index=2, id=body['draft_id'], raw_text=body['raw_text'],
        source_classifications=result['classifications'], draft_analysis=dict(task_id=tid, draft_id=body['draft_id'])))
    assert saved.is_success, saved.text
    data = saved.json()['data']
    assert data['understanding']['mentions'] == initial['mentions']
    path = '/api/v1/studio/chapters/' + body['draft_id']
    response = await client.post(path + '/analysis/tasks', json={
        'request_id': 'formal', 'scope': 'classification', 'basis_version': data['basis_version']})
    assert response.status_code == 201
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt='林渡走来。', category='剧情正文', scope='本章')]})
    chapter = (await client.get(path)).json()['data']
    assert chapter['source_classifications'][0]['scope'] == '本章'
    assert chapter['understanding']['mentions'] == initial['mentions']
    removed = await save_chapter(client, path, json={'source_classifications': []})
    assert removed.is_success, removed.text
    current = (await client.get(path)).json()['data']
    assert current['source_classifications'] == []
    assert current['understanding']['mentions'] == initial['mentions']


@pytest.mark.asyncio
async def test_classification_sparse_update_keeps_reliable_rows_and_real_gap(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = client.chapter_path
    raw = '镜01｜近景｜4秒\n林渡不是医生。\n结尾？'
    await save_chapter(client, path, json={'raw_text': raw, 'source_classifications': [
        dict(id='auto-0-3', start=0, end=3, excerpt='镜01', category='剧本结构', marker='镜号'),
        dict(id='human', start=12, end=14, excerpt='不是', category='剧情正文', exclude=['分镜设计'])]})
    before = (await client.get(path)).json()['data']
    response = await client.post(path + '/analysis/tasks', json={
        'request_id': 'sparse', 'scope': 'classification', 'basis_version': before['basis_version']})
    task = '/api/v1/film/tasks/' + response.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(start=10, excerpt='林渡不是医生。', category='剧情正文', keep=['故事身份'])]})
    result = (await client.get(task + '/result')).json()['data']
    assert result['status'] == 'succeeded', result
    saved = (await client.get(path)).json()['data']
    rows = saved['source_classifications']
    assert [row['excerpt'] for row in rows] == ['镜01', '林渡', '不是', '医生。']
    assert [rows[0], rows[2]] == before['source_classifications']
    assert saved['understanding']['needs_update']

    again = dict(request_id='again', scope='classification', basis_version=saved['basis_version'])
    assert (await client.post(path + '/analysis/tasks', json=again)).status_code == 409
    again['followup'] = dict(task_id=result['task_id'], intent='reanalyze_with_new_budget')
    next_task = await client.post(path + '/analysis/tasks', json=again)
    assert next_task.status_code == 201, next_task.text
    task = '/api/v1/film/tasks/' + next_task.json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(start=0, excerpt='镜01', category='剧本结构', marker='镜号')]})
    result = (await client.get(task + '/result')).json()['data']['result']
    assert result['classification_progress']['unchanged'] == [{'start': 0, 'end': 3}]
    assert (await client.get(path)).json()['data']['source_classifications'] == rows


@pytest.mark.asyncio
async def test_role_edits_require_same_identity_and_confirmed_links(chapter_task_client):
    client, _ = chapter_task_client
    path = client.chapter_path
    text = '青年甲。老年甲。甲。'
    person = dict(id='a', start=2, end=3, excerpt='甲', source='manual', name='甲', mentioned_only=False,
                  references=[dict(start=i, end=i + 1, excerpt='甲') for i in (6, 8)])
    other = dict(person, id='b', references=[])
    initial = await save_chapter(client, path, json=dict(raw_text=text, source_identities=[person, other]))
    assert initial.status_code == 200, initial.text
    young = dict(id='y', start=0, end=3, excerpt='青年甲', name='青年', scope='早年', reason='开场')
    old = dict(young, id='o', start=4, end=7, excerpt='老年甲', name='老年', scope='晚年')
    for bad in [dict(old, end=8), dict(old, traits=['手杖']), dict(old, id='y'), dict(old, reason=' ')]:
        invalid = await client.post(path + '/identity-preview', json=dict(role_changes=dict(edits={'a': [young, bad]})))
        assert invalid.status_code == 422
    changes = dict(edits={'a': [young, old]})
    preview = await client.post(path + '/identity-preview', json=dict(role_changes=changes))
    assert preview.status_code == 200, preview.text
    assert not (await client.get(path)).json()['data']['understanding'].get('story_roles')
    changes['confirmation'] = preview.json()['data']['confirmation']
    assert (await save_chapter(client, path, json=dict(role_changes=dict(changes, confirmation='old')))).status_code == 409
    saved = await save_chapter(client, path, json=dict(role_changes=changes))
    assert saved.status_code == 200, saved.text
    group = saved.json()['data']['understanding']['story_roles']['a']
    assert [row['role_id'] for row in group['links']] == ['y', 'o', None]
    invalid = await client.post(path + '/identity-preview', json=dict(role_changes=dict(edits={'b': [young]})))
    assert invalid.status_code == 422
    appended = await save_chapter(client, path, json=dict(raw_text=text + '次日。'))
    assert appended.status_code == 200, appended.text
    assert [row['role_id'] for row in appended.json()['data']['understanding']['story_roles']['a']['links']] == ['y', 'o', None]
    chapters = path.rsplit('/', 1)[0]
    next_chapter = dict(id='next', project_id='project', index=2, title='续章', raw_text=text,
                        source_identities=[person], role_changes=dict(edits={'a': [dict(young, name='少年')]}))
    preview = await client.post(chapters + '/identity-preview', json=next_chapter)
    assert preview.status_code == 200, preview.text
    next_chapter['role_changes']['confirmation'] = preview.json()['data']['confirmation']
    created = await client.post(chapters, json=next_chapter)
    assert created.is_success, created.text
    assert created.json()['data']['understanding']['story_roles']['a']['roles'][0]['name'] == '少年'
    assert (await client.get(path)).json()['data']['understanding'] == appended.json()['data']['understanding']


@pytest.mark.asyncio
async def test_confirm_only_selected_chapter_assignments(chapter_task_client):
    client, _ = chapter_task_client
    path = client.chapter_path
    people = [dict(id=name, name=name, start=i, end=i+1, excerpt=name, source='manual', mentioned_only=False)
              for i, name in enumerate('甲乙')]
    saved = await save_chapter(client, path, json=dict(raw_text='甲乙', source_identities=people))
    assert saved.is_success, saved.text

    async def preview(keys):
        return await client.post(path + '/identity-preview', json=dict(role_changes=dict(edits={}, selections=keys)))

    options = await preview([])
    assert options.is_success, options.text
    rows = options.json()['data']['evidence']
    assert [row['kind'] for row in rows] == ['identity', 'identity']
    keys = [row['key'] for row in rows]
    assert (await preview(['missing'])).status_code == 422
    assert (await preview(keys[:1] * 2)).status_code == 422
    token = (await preview(keys[:1])).json()['data']['confirmation']
    changes = dict(edits={}, selections=keys, confirmation=token)
    assert (await save_chapter(client, path, json=dict(role_changes=changes))).status_code == 409
    changes['selections'] = keys[:1]
    saved = await save_chapter(client, path, json=dict(role_changes=changes))
    assert saved.is_success, saved.text
    data = (await client.get(path)).json()['data']
    assert [row['owner'] for row in data['understanding']['confirmations']] == ['甲']
    assert data['source_identities'] == people
    assert [row['confirmed'] for row in (await preview([])).json()['data']['evidence']] == [True, False]
    assert all(row['effective'] for row in rows)
    changed = [people[0], dict(people[1], name='乙二')]
    query = dict(source_identities=changed, role_changes=dict(edits={}, selections=[]))
    draft = await client.post(path + '/identity-preview', json=query)
    pending = draft.json()['data']['evidence']
    assert [row['effective'] for row in pending] == [True, False]
    assert [row['confirmed'] for row in pending] == [True, False]
    assert (await save_chapter(client, path, json=dict(role_changes=dict(edits={}, selections=[])))).status_code == 422
    both = dict(edits={}, selections=keys, confirmation=(await preview(keys)).json()['data']['confirmation'])
    assert (await save_chapter(client, path, json=dict(role_changes=both, source_identities=changed))).status_code == 422
    assert (await save_chapter(client, path, json=dict(role_changes=both))).is_success
    assert [row['owner'] for row in (await client.get(path)).json()['data']['understanding']['confirmations']] == ['甲', '乙']


@pytest.mark.asyncio
async def test_retain_unknown_without_confirming_an_identity(chapter_task_client):
    client, _ = chapter_task_client
    path = client.chapter_path
    unresolved = dict(start=2, end=3, excerpt='他', targets=[], certainty='未知', reason='没看清',
                      evidence=[dict(start=3, end=6, excerpt='没看清')])
    person = dict(id='a', name='甲', start=0, end=1, excerpt='甲', source='manual', mentioned_only=False,
                  references=[unresolved])
    saved = await save_chapter(client, path, json=dict(raw_text='甲说他没看清。', source_identities=[person]))
    assert saved.is_success, saved.text
    changes = dict(edits={}, selections=[])
    options = await client.post(path + '/identity-preview', json=dict(role_changes=changes))
    identity, unknown = options.json()['data']['evidence']
    assert identity['kind'] == 'identity'
    assert unknown['name'] == '未知'
    changes['selections'] = [unknown['key']]
    preview = await client.post(path + '/identity-preview', json=dict(role_changes=changes))
    changes['confirmation'] = preview.json()['data']['confirmation']
    saved = await save_chapter(client, path, json=dict(role_changes=changes))
    assert saved.is_success, saved.text
    data = (await client.get(path)).json()['data']
    assert data['source_identities'] == [person]
    retained, = data['understanding']['confirmations']
    assert retained['kind'] == 'reference'
    assert retained['evidence'] == unresolved['evidence']


@pytest.mark.asyncio
async def test_role_reassignment_requires_effective_owners_and_exact_preview(chapter_task_client, monkeypatch):
    from app.api.v1.routes.studio.story_identities import StoryAccess, story_access

    client, sessions = chapter_task_client
    path = client.chapter_path
    people = [dict(id=name, name=name, start=i, end=i+1, excerpt=name, source='manual', mentioned_only=False)
              for i, name in enumerate('甲乙')]
    saved = await save_chapter(client, path, json=dict(raw_text='甲乙相遇。', source_identities=people))
    assert saved.is_success, saved.text
    young = dict(id='y', start=0, end=1, excerpt='甲', name='青年', scope='早年', reason='开场')
    old = dict(young, id='o', start=1, end=2, excerpt='乙', name='老年')

    async def apply(owner, rows, source=None, invalid=False):
        changes = dict(edits={owner: rows})
        if source:
            changes['reassignment'] = source
        preview = await client.post(path + '/identity-preview', json=dict(role_changes=changes))
        if invalid:
            assert preview.status_code == 422, preview.text
            return None
        assert preview.is_success, preview.text
        changes['confirmation'] = preview.json()['data']['confirmation']
        response = await save_chapter(client, path, json=dict(role_changes=changes))
        assert response.is_success, response.text
        return (await client.get(path)).json()['data']['understanding']['story_roles']

    await apply('甲', [young, old])
    change = dict(edits={'甲': [young]}, reassignment='o')
    preview = await client.post(path + '/identity-preview', json=dict(role_changes=change))
    change['confirmation'] = preview.json()['data']['confirmation']
    async with cutover_client(sessions, monkeypatch, include_app=True) as (limited, app):
        app.dependency_overrides[story_access] = lambda: StoryAccess('project', read=False)
        denied = await save_chapter(limited, path, json=dict(role_changes=change))
        assert denied.status_code == 403, denied.text
    stale = await save_chapter(client, path, json=dict(role_changes=dict(change, edits={'乙': [old]})))
    assert stale.status_code == 409, stale.text
    groups = await apply('甲', [young], 'o')
    assert [r['id'] for r in groups['甲']['roles']] == ['y']
    await apply('甲', [young], 'o', invalid=True)
    await apply('甲', [young, old], 'y')
    await apply('乙', [young], 'o', invalid=True)
    await apply('丙', [old], 'o', invalid=True)
    groups = await apply('乙', [old], 'o')
    assert [r['id'] for r in groups['甲']['roles']] == ['y']
    assert [r['id'] for r in groups['乙']['roles']] == ['o']
    assert groups['乙']['links'][0]['role_id'] == 'o'


@pytest.mark.asyncio
async def test_reuse_confirmation_at_reliably_shifted_position(chapter_task_client):
    client, _ = chapter_task_client
    path = client.chapter_path
    person = dict(id='lin', name='林渡', start=0, end=2, excerpt='林渡', source='manual', mentioned_only=False)
    saved = await save_chapter(client, path, json=dict(raw_text='林渡进门。', source_identities=[person]))
    assert saved.is_success, saved.text
    changes = dict(edits={}, selections=[])

    async def preview(**kwargs):
        result = await client.post(path + '/identity-preview', json=dict(role_changes=changes, **kwargs))
        assert result.is_success, result.text
        return result.json()['data']

    row, = (await preview())['evidence']
    changes['selections'] = [row['key']]
    changes['confirmation'] = (await preview())['confirmation']
    assert (await save_chapter(client, path, json=dict(role_changes=changes))).is_success
    changes = dict(edits={}, selections=[])
    shifted, = (await preview(raw_text='灯亮。林渡进门。'))['evidence']
    assert shifted['confirmed'] and shifted['start'] == 3
    altered, = (await preview(source_identities=[dict(person, name='林远')]))['evidence']
    assert not altered['confirmed']


def switch_author(client, monkeypatch):
    """仅在隔离应用装配切换身份，另一位管理员也不能读取私稿。"""
    from app.api.identity import current_principal
    from app.api.permissions import get_permission_policy
    from tests.test_file_access_api import Members

    members = Members()
    members.tenant = "default"
    overrides = client._transport.app.dependency_overrides
    monkeypatch.setitem(overrides, current_principal, members.current)
    monkeypatch.setitem(overrides, get_permission_policy, lambda: members)
    return members


@pytest.mark.asyncio
async def test_author_keeps_private_tasks_after_creating_chapter(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    path = "/api/v1/text/simplification/tasks"
    draft = str(uuid4())
    bodies = [
        dict(request_id="first-draft", project_id="project", draft_id=draft, script_text="同名私稿。"),
        dict(request_id="second-draft", project_id="project", draft_id=str(uuid4()), script_text="同名私稿。"),
        dict(request_id="editing", chapter_id="chapter", script_text="私人编辑。"),
        dict(request_id="standalone", script_text="独立输入。"),
    ]
    ids = [(await client.post(path, json=body)).json()["data"]["task_id"] for body in bodies]
    assert len(set(ids)) == 4
    await execute_chapter_tasks(sessions, monkeypatch, {"simplified_script_text": "私稿。", "simplification_summary": "精简"})
    published = await client.post("/api/v1/studio/chapters", json={
        "project_id": "project", "id": draft, "index": 2, "title": "同名", "raw_text": "正式正文。",
    })
    assert published.status_code == 201, published.text
    original = (await client.get(f"/api/v1/film/tasks/{ids[0]}/result")).json()["data"]["metadata"]
    assert original["draft_id"] == draft and original["project_id"] == "project"
    assert "chapter_id" not in original
    assert (await client.post(path, json=bodies[0])).json()["data"]["task_id"] == ids[0]
    assert (await client.post(path, json=dict(bodies[0], request_id="stale"))).status_code == 409
    members = switch_author(client, monkeypatch)
    shared = await client.get("/api/v1/studio/chapters/" + draft)
    assert shared.json()["data"]["raw_text"] == "正式正文。"
    assert "私稿" not in shared.text
    for task, body in zip(ids, bodies):
        assert (await client.post(path, json=body)).status_code == 409
        for endpoint in ("status", "result", "events"):
            assert (await client.get(f"/api/v1/film/tasks/{task}/{endpoint}")).status_code == 404
    members.tenant = "other"
    assert (await client.post(path, json=bodies[1])).status_code == 404
    members.tenant = "default"
    members.user = "reader"
    members.read.add("project")
    assert (await client.post(path, json=dict(bodies[1], request_id="no"))).status_code == 403


@pytest.mark.asyncio
async def test_standalone_text_has_no_project_authority(chapter_task_client, monkeypatch):
    client, _ = chapter_task_client
    members = switch_author(client, monkeypatch)
    members.user = "independent"
    path = "/api/v1/text/simplification/tasks"
    body = dict(request_id="independent", script_text="只处理本段。")
    assert (await client.post(path, json=dict(body, target_id="chapter"))).status_code == 422
    assert (await client.post(path, json=dict(body, project_id="project"))).status_code == 422
    assert (await client.post(path, json=dict(body, chapter_id="chapter"))).status_code == 403
    assert (await client.post(path, json=dict(body, draft_id="new", project_id="project"))).status_code == 403
    accepted = await client.post(path, json=body)
    assert accepted.status_code == 201, accepted.text
    task_id = accepted.json()["data"]["task_id"]
    status = f"/api/v1/film/tasks/{task_id}/status"
    assert (await client.get(status)).status_code == 200
    members.tenant = "other"
    assert (await client.get(status)).status_code == 404


@pytest.mark.asyncio
async def test_division_retry_requires_original_charge_confirmation(chapter_task_client, monkeypatch):
    """超时后先查回原任务，只接受针对该次未核实请求的重复付费决定。"""
    from httpx import ReadTimeout

    client, sessions = chapter_task_client
    path = client.chapter_path
    raw = '雨停。'
    await save_chapter(client, path, json={'raw_text': raw})
    sent = []

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            if 'raw_text' in json.loads(prompts[-1].content):
                self._response = json.dumps(dict(classifications=[dict(excerpt=raw, category='剧情正文')]))
            else:
                sent.append(prompts[0].content)
                if len(sent) == 1:
                    raise ReadTimeout('controlled division failure')
                self._response = json.dumps(dict(scenes=[dict(title='雨停', excerpt=raw, purpose='天气变化')]))
            return super()._generate(prompts, **kwargs)

    url = f'{path}/storyboard-drafts/{uuid4()}/analysis?project_id=project'
    command = dict(stage='division', revision=0, scenes=[], source_version=sha256(raw.encode()).hexdigest())
    first = (await client.post(url, json=command)).raise_for_status().json()['data']
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(''))
    assert (await client.post(url, json=command)).json()['data']['task_id'] == first['task_id']
    retry = dict(command, revision=1)
    assert (await client.post(url, json=retry)).status_code == 409
    assert (await client.post(url + '&accept_duplicate_charge_for=wrong', json=retry)).status_code == 409
    accepted = url + '&accept_duplicate_charge_for=' + first['task_id']
    second = (await client.post(accepted, json=retry)).raise_for_status().json()['data']
    assert (await client.post(accepted, json=retry)).json()['data']['task_id'] == second['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(''))
    assert len(sent) == 2 and '模型请求 2/6' in sent[-1]
    assert (await client.get(url)).json()['data']['candidates'][0]['title'] == '雨停'


@pytest.mark.asyncio
async def test_analysis_timeout_cannot_restart_without_approval(chapter_task_client, monkeypatch):
    """未启用增强 Agent 的普通分析也必须核实先前的请求。"""
    client, sessions = chapter_task_client
    path = client.chapter_path
    await save_chapter(client, path, json={'raw_text': '雨停。'})

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            raise httpx.ReadTimeout('controlled analysis failure')

    endpoint = path + '/analysis/tasks'
    accepted = (await client.post(endpoint, json={'request_id': 'first'})).raise_for_status().json()['data']
    await execute_chapter_tasks(sessions, monkeypatch, None, model_factory=lambda **_: Model(''))
    result = (await client.get('/api/v1/film/tasks/' + accepted['task_id'] + '/result')).json()['data']
    assert result['error_code'] == 'chapter_request_unknown'
    body = {'request_id': 'again'}
    rejection = await client.post(endpoint, json=body)
    assert rejection.status_code == 409
    assert rejection.json()['data']['target']['task_id'] == accepted['task_id']
    body['followup'] = dict(task_id=accepted['task_id'], intent='retry')
    assert (await client.post(endpoint, json=body)).status_code == 409
    body['followup']['accept_duplicate_charge'] = True
    assert (await client.post(endpoint, json=body)).status_code == 201


@pytest.mark.asyncio
@pytest.mark.parametrize('interruption', ['cancel', 'takeover', 'deny', 'edit'])
async def test_late_division_does_not_adopt_analysis(chapter_task_client, monkeypatch, interruption):
    """第二次请求已发出后失去资格或依据，补分析不能随迟到的划分结果写进方案。"""
    from app.core.permissions import ProjectAccess, ProjectPermissionPolicy

    class Policy(ProjectPermissionPolicy):
        access = ProjectAccess.OPERATE

        async def access_for(self, principal, project_id):
            return self.access

    policy = Policy()
    client, sessions = chapter_task_client
    raw = '旧城下雨。天晴。'
    await save_chapter(client, client.chapter_path, json={'raw_text': raw})
    base = f'{client.chapter_path}/storyboard-drafts/{uuid4()}'
    url = base + '/analysis?project_id=project'
    response = await client.post(url, json=dict(stage='division', revision=0, scenes=[],
                                                source_version=sha256(raw.encode()).hexdigest()))
    assert response.status_code == 200, response.text
    task = '/api/v1/film/tasks/' + (await client.get(url)).json()['data']['task_id']
    draft = base + '?project_id=project'
    original = (await client.get(draft)).json()['data']['adopted_understanding']
    started, release = Event(), Event()

    def model_factory(*, authorize, **_):
        class Model(_MockChatModel):
            def _generate(self, prompts, **kwargs):
                # 模拟提供方接收前必须通过真实发送核准，否则接管会正确识别为未发。
                asyncio.run(authorize(dict(model='gpt-4o', max_tokens=kwargs['max_tokens'],
                                           messages=[dict(role='user', content=prompts[-1].content)])))
                args = json.loads(prompts[-1].content)
                if 'raw_text' in args:
                    self._response = json.dumps(dict(classifications=[dict(excerpt=raw, category='剧情正文')]))
                else:
                    started.set()
                    assert release.wait(15)
                    self._response = json.dumps(dict(scenes=[dict(title='雨后', excerpt=raw, purpose='天气变化')]))
                return super()._generate(prompts, **kwargs)

        return Model('')

    work = asyncio.create_task(execute_chapter_tasks(
        sessions, monkeypatch, None, model_factory=model_factory, policy=policy))
    try:
        assert await asyncio.to_thread(started.wait, 10)
        if interruption == 'cancel':
            cancelled = await client.post(task + '/cancel', json={})
            assert cancelled.is_success, cancelled.text
        elif interruption == 'takeover':
            replacement = TaskWorker(sessions)
            replacement.stopping.set()
            await replacement.run()
        elif interruption == 'deny':
            policy.access = ProjectAccess.READ
        else:
            edited = await client.put(draft, json=dict(stage='division', revision=1,
                scenes=[dict(id='first', title='人工划分', span=dict(start=0, end=5))],
                source_version=sha256(raw.encode()).hexdigest()))
            assert edited.is_success, edited.text
    finally:
        release.set()
        await work
    result = (await client.get(url)).json()['data']
    status = (await client.get(task + '/status')).json()['data']['status']
    assert status == ('cancelled' if interruption == 'cancel' else 'failed')
    current = (await client.get(draft)).json()['data']
    if interruption == 'edit':
        assert result is None
        assert current['scenes'][0]['title'] == '人工划分'
    else:
        assert not result['candidates']
    assert current['adopted_understanding'] == original
    assert (await client.get(client.chapter_path)).json()['data']['source_classifications'] == []


@pytest.mark.asyncio
async def test_same_chapter_id_and_content_do_not_restore_prior_task_or_save_rights(chapter_task_client):
    client, _ = chapter_task_client
    path = client.chapter_path
    first = (await client.get(path)).json()["data"]
    route = "/api/v1/text/simplification/tasks"
    body = {"chapter_id": first["id"], "request_id": "before-delete", "script_text": "一盏灯。"}
    task = (await client.post(route, json=body)).json()["data"]["task_id"]
    assert (await client.delete(path)).status_code == 200
    creation = {key: first[key] for key in ("id", "project_id", "title", "index", "raw_text")}
    next_chapter = await client.post("/api/v1/studio/chapters", json=creation)
    assert next_chapter.status_code == 201, next_chapter.text
    assert next_chapter.json()["data"]["basis_version"] != first["basis_version"]
    late_save = {"raw_text": "旧窗口修改", "expected_basis_version": first["basis_version"], "request_id": "late"}
    assert (await client.patch(path, json=late_save)).status_code == 409
    assert (await client.get(f"/api/v1/film/tasks/{task}/result")).status_code == 404
    assert (await client.post(route, json=body)).status_code == 409
    assert (await client.post(route, json={**body, "request_id": "next"})).status_code == 201


@pytest.mark.asyncio
@pytest.mark.parametrize("chapter_task_client", ["sqlite", pytest.param("mysql", marks=pytest.mark.integration)], indirect=True)
@pytest.mark.parametrize('linked', [True, False])
async def test_legacy_analysis_same_second(chapter_task_client, linked):
    """旧数据只根据明确前驱恢复顺序，不能根据完成时间猜测提交先后。"""
    from datetime import UTC, datetime

    client, sessions = chapter_task_client
    chapter = (await save_chapter(client, client.chapter_path, json={'raw_text': '门开。'})).raise_for_status().json()['data']
    chapter_id, project_id = chapter['id'], chapter['project_id']
    created = datetime.now(UTC).replace(tzinfo=None)
    suffix = uuid4().hex[1:]
    ids = [prefix + suffix for prefix in 'f81']
    async with sessions.begin() as db:
        for index, task_id in enumerate(ids):
            request = {}
            if linked and index:
                request['followup'] = dict(intent='reanalyze_with_new_budget', task_id=ids[index - 1])
            db.add(Task(id=task_id, kind='chapter_analysis', target_type='chapter_analysis', target_id=chapter_id,
                        status='cancelled', stage='cancelled', tenant_id='default', project_id=project_id,
                        created_at=created, initiator_user_id='admin',
                        input_snapshot=dict(agent_request=request, agent_input={}, model_execution_basis={})))
    query = dict(target_type='chapter_analysis', target_id=chapter_id, project_id=project_id, limit=1)
    order = ids[::-1] if linked else ids
    for task_id in order:
        page = (await client.get('/api/v1/film/tasks', params=query)).raise_for_status().json()['data']
        assert page['items'][0]['task_id'] == task_id
        query['cursor'] = page['next_cursor']
    endpoint = client.chapter_path + '/analysis/tasks'

    async def start(parent):
        return await client.post(endpoint, json=dict(request_id=uuid4().hex, followup=dict(
            intent='reanalyze_with_new_budget', task_id=parent)))

    assert (await start(order[-1])).status_code == 409
    assert (await start(order[0])).status_code == 201


@pytest.mark.asyncio
@pytest.mark.parametrize("chapter_task_client", ["sqlite", pytest.param("mysql", marks=pytest.mark.integration)], indirect=True)
async def test_plan_usage_reads_legacy_and_current_receipts_once(chapter_task_client):
    """同一方案含历史任务和新任务时，各取一份回执。其他方案不计入。"""
    client, sessions = chapter_task_client
    chapter = (await client.get(client.chapter_path)).raise_for_status().json()['data']
    plan = uuid4().hex
    old, current, other = (uuid4().hex for _ in range(3))

    def usage(key, count):
        return dict(usage_plan=key, receipt=dict(provider='sample', model='test', elapsed_ms=count * 10,
                                                 stages={'analysis': {'requests': count}}))

    async with sessions.begin() as db:
        for task_id, legacy, progress in (
            (old, usage(plan, 1), None),
            (current, {}, dict(format_version=1, **usage(plan, 2))),
            (other, usage(uuid4().hex, 4), None),
        ):
            db.add(Task(id=task_id, kind='chapter_analysis', target_type='chapter_analysis', target_id=chapter['id'],
                        status='cancelled', stage='cancelled', tenant_id='default', project_id=chapter['project_id'],
                        initiator_user_id='admin', input_snapshot=dict(agent_request={}, agent_input={}),
                        storyboard_interaction=legacy, execution_progress=progress))
    for task_id, count in ((old, 1), (current, 2)):
        result = (await client.get(f'/api/v1/film/tasks/{task_id}/result')).raise_for_status().json()['data']
        assert result['usage']['stages']['analysis']['requests'] == count
        assert result['usage']['plan']['requests'] == 3
        assert result['usage']['plan']['elapsed_ms'] == 30


@pytest.mark.asyncio
async def test_late_draft_analysis_after_creation(chapter_task_client):
    client, _ = chapter_task_client
    key = str(uuid4())
    payload = dict(id=key, project_id='project', title='已经建章', index=4, raw_text='花开了。')
    assert (await client.post('/api/v1/studio/chapters', json=payload)).status_code == 201
    late = dict(request_id='late-analysis', project_id='project', draft_id=key, raw_text='花开了。')
    response = await client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=late)
    assert response.status_code == 409


@pytest.mark.asyncio
async def test_stale_summary_save(chapter_task_client):
    client, _ = chapter_task_client
    path = client.chapter_path
    version = (await client.get(path)).json()['data']['basis_version']
    payload = dict(expected_basis_version=version, summary='当前摘要', request_id='summary-new')
    assert (await client.patch(path, json=payload)).is_success
    stale = dict(payload, request_id='summary-old', summary='迟到摘要')
    assert (await client.patch(path, json=stale)).status_code == 409
    assert (await client.get(path)).json()['data']['summary'] == '当前摘要'


@pytest.mark.asyncio
async def test_simplification_receipt_is_private_and_access_is_rechecked(chapter_task_client):
    from app.api.identity import current_principal
    from app.api.permissions import get_permission_policy
    from app.core.identity import Principal, TenantMembership, UserIdentity
    from app.core.permissions import ProjectAccess, ProjectPermissionPolicy

    class Grants(ProjectPermissionPolicy):
        level = ProjectAccess.OPERATE

        async def access_for(self, principal, project_id):
            return self.level

    client, _ = chapter_task_client
    grants = Grants()
    overrides = client._transport.app.dependency_overrides
    overrides[get_permission_policy] = lambda: grants
    path = "/api/v1/text/simplification/tasks"
    body = {"request_id": "lost", "chapter_id": "chapter", "script_text": "灯亮了。"}
    task_id = (await client.post(path, json=body)).json()["data"]["task_id"]
    overrides[current_principal] = lambda: Principal(
        user=UserIdentity(user_id="other", display_name="Other"),
        membership=TenantMembership(tenant_id="default", is_tenant_admin=False),
    )
    foreign = await client.post(path, json=body)
    assert foreign.status_code == 409 and task_id not in foreign.text
    del overrides[current_principal]
    grants.level = ProjectAccess.NONE
    assert (await client.get(f"/api/v1/film/tasks/{task_id}/result")).status_code == 404
    assert (await client.post(path, json=body)).status_code in (403, 404)


@pytest.mark.asyncio
async def test_draft_specialty_requires_original_chapter_version(chapter_task_client, monkeypatch):
    client, sessions = chapter_task_client
    url = '/api/v1/studio/chapters/drafts/analysis/tasks'
    await save_chapter(client, client.chapter_path, json={'raw_text': '正式原稿。'})
    records = (await client.get(client.chapter_path + '/history')).json()['data']
    body = dict(request_id='draft', project_id='project', chapter_id='chapter',
                draft_id=str(uuid4()), raw_text='天晴。', scope='classification')
    task = (await client.post(url, json=body)).json()['data']['task_id']
    await execute_chapter_tasks(sessions, monkeypatch, {'classifications': [
        dict(excerpt='天晴。', category='剧情正文')]})
    result = (await client.get(f'/api/v1/film/tasks/{task}/result')).json()['data']['result']
    changed = await save_chapter(client, client.chapter_path, json={'raw_text': '另一窗口保存。'})
    changed.raise_for_status()
    follow = dict(body, request_id='next', previous_task_id=task, scope='selection',
                  spans=[dict(start=0, end=3)], source_classifications=result['classifications'])
    assert (await client.post(url, json=follow)).status_code == 409
    revision = dict(body, request_id='revision', raw_text='天晴。风起。',
                    followup=dict(intent='revise', task_id=task))
    assert (await client.post(url, json=revision)).status_code == 409
    restored = await save_chapter(client, client.chapter_path, json={'restore_record_id': records[0]['id']})
    assert restored.json()['data']['raw_text'] == '正式原稿。'
    assert (await client.post(url, json=follow)).status_code == 409
    assert (await client.post(url, json=revision)).status_code == 409
    assert (await client.delete(client.chapter_path)).status_code == 200
    assert (await client.post(url, json=follow)).status_code == 404
