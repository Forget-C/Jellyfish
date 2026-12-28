"""正式章请求返回前终结首任务，保留外发现场与原回执。"""
import asyncio
from functools import partial
import json
import os
from time import monotonic
from threading import Event

import pytest
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import stop, workload
from .controlled import CHAPTER, provider
from .handover import inputs
from .test_admission import execute
from .test_owner_correction import call, feedback


@pytest.mark.parametrize("mysql", [
    pytest.param(False, id="sqlite"),
    pytest.param(True, id="mysql", marks=pytest.mark.skipif(
        not os.getenv(TARGET_ENV), reason="requires fresh isolated MySQL")),
])
def test_late_usage(mysql):
    from app.core.identity import Principal
    from app.core.tenant_access import TenantAccess
    from app.models.task import Task
    from app.services.task_service import TaskService

    arrived, release = Event(), Event()

    def delay(_):
        arrived.set()
        assert release.wait(30)
        return "迟到正文"

    replies = iter([(call("search_source", query="工程师"), "tool_calls"), (delay, "stop"), ("{}", "stop"), (delay, "stop")])
    usage = dict(prompt_tokens=7000, completion_tokens=1500, total_tokens=8500)
    try:
        with workload(replies, provider_handler=partial(provider, usage=usage), mysql=mysql) as (client, database, calls, launch):
            def read(path):
                return client.get(path).raise_for_status().json()["data"]

            def save(**fields):
                body = dict(fields, expected_basis_version=read(CHAPTER)["basis_version"])
                client.patch(CHAPTER, json=body).raise_for_status()

            save(raw_text=inputs().raw_text)
            save(source_identities=[dict(row, source="manual", mentioned_only=False) for row in inputs(True).identities])
            path = CHAPTER + "/analysis/tasks"
            started = monotonic()
            key = client.post(path, json={"request_id": "first"}).raise_for_status().json()["data"]["task_id"]
            worker = launch()

            async def check():
                url = isolated_mysql_url(os.environ[TARGET_ENV]) if mysql else f"sqlite+aiosqlite:///{database}"
                engine = create_async_engine(url)
                try:
                    await verify(engine)
                finally:
                    await engine.dispose()

            async def verify(engine):
                try:
                    assert arrived.wait(35)
                    assert feedback(calls[1]["request"], "search_source")["matches"]
                    async with async_sessionmaker(engine)() as db:
                        template = await db.get(Task, key)
                    principal = Principal(user=dict(user_id=template.initiator_user_id, display_name="作者"),
                                          membership=dict(tenant_id=template.tenant_id, is_tenant_admin=False))
                    access = TenantAccess(principal, engine)
                    async with access.sessions().begin() as db:
                        assert await TaskService(db).requeue_storyboard(key, worker_id=template.worker_instance_id)
                    result_path = f"/api/v1/film/tasks/{key}/result"
                    frozen = read(result_path)
                    before = read(CHAPTER)
                    assert frozen["status"] == "failed"
                    report = late_reporter(access, template)
                    held = template.execution_state["operation_usage"]
                    assert held["pending_requests"] == 1
                    for mismatch in ("scope", "owner", "call_id"):
                        assert await report(mismatch) == held
                        assert read(result_path) == frozen and read(CHAPTER) == before
                finally:
                    release.set()
                for _ in range(100):
                    async with access.session() as db:
                        row = await db.get(Task, key)
                    total = row.execution_state["operation_usage"]
                    if total["pending_requests"] == 0:
                        break
                    await asyncio.sleep(.05)
                assert await report() == total
                print(key, total)
                assert read(result_path) == frozen and read(CHAPTER) == before
                assert len(calls) == total["requests"] == 2
                assert total["input"] == 14000 and total["output"] == 3000
                late, = [c for c in row.execution_progress["calls"].values() if c["status"] == "late"]
                assert late["settled"] == dict(requests=1, input=7000, output=1500)
                retry = dict(request_id="retry", followup=dict(intent="retry", task_id=key))
                child = execute(client, worker, client.post(path, json=retry))
                operation = child["result"]["budget"]["operation"]
                used = operation["used"]
                assert operation["reserved"] == dict(input=0, output=0)
                for resource in ("requests", "input", "output"):
                    assert operation["remaining"][resource] == operation["limits"][resource] - used[resource]
                assert read(CHAPTER) == before
                print(child["task_id"], used, child.get("error"), child["result"]["budget"]["stop_reason"])
                assert used["requests"] == len(calls) == 3 and used["input"] == 21000 and used["output"] == 4500
                assert 0 < used["seconds"] <= monotonic() - started + .001
                assert read(result_path) == frozen
                assert "迟到正文" not in json.dumps([calls[2]["request"], child], ensure_ascii=False)
                after_retry = await report()
                assert await report(output=1501) == after_retry
                assert tuple(after_retry[k] for k in ("requests", "input", "output")) == (3, 21000, 4500)
                async with access.session() as db:
                    root = await db.get(Task, key)
                    assert any(item["reason"] == "conflict" for item in root.execution_progress["usage_review"])
                assert read(result_path) == frozen and read(CHAPTER) == before
                if not mysql:
                    return  # 后续接管和并发写入依赖 MySQL 行锁
                arrived.clear()
                release.clear()
                redo = dict(intent="reanalyze_with_new_budget", task_id=child["task_id"])
                accepted = client.post(path, json=dict(request_id="interrupt", followup=redo)).raise_for_status()
                interrupted = accepted.json()["data"]["task_id"]
                assert arrived.wait(30)
                worker.kill()
                worker.wait(timeout=10)
                release.set()
                async with access.session() as db:
                    current = await db.get(Task, interrupted)
                    saved = current.execution_state["used_seconds"]
                    trusted = (current.updated_at - current.started_at).total_seconds()
                await asyncio.sleep(1)
                replacement = launch()
                recovered = execute(client, replacement, accepted)
                stop(replacement)
                assert recovered["status"] == "failed" and len(calls) == 4
                async with access.session() as db:
                    current = await db.get(Task, interrupted)
                    seconds = current.execution_state["operation_seconds"][interrupted]
                    print(interrupted, saved, trusted, seconds)
                    assert seconds == max(saved, trusted)
                await interrupted_time(access, template)
                await partial_receipts(access, template)
                await partial_receipts(access, template, read=read)

            asyncio.run(check())
    finally:
        release.set()


def late_reporter(access, template):
    """在真实在途调用上复送回执，每次仅改变调用身份中的一个字段。"""
    from dataclasses import replace

    from langchain_core.messages import AIMessage
    from app.agent_execution.calls import CallRef
    from app.models.task import Task
    from app.services.directing.task_budget import ChapterBudget
    from app.services.task_service import TaskService

    (key, call), = [(k, v) for k, v in template.execution_progress["calls"].items() if not v.get("settled")]
    ref = CallRef(key, call["owner"], "model", frozenset(call["scope"]))
    old = replace(access, execution=(template.id, ref.owner))

    async def report(mismatch=None, *, output=1500, barrier=None):
        budget = ChapterBudget.for_task(template, 180)
        budget.worker_id = ref.owner
        budget.source_call = key
        budget.source_ref = ref
        if mismatch:
            value = frozenset({"other:0:46"}) if mismatch == "scope" else "other"
            budget.source_ref = replace(ref, **{mismatch: value})
        budget.remember(AIMessage(content="迟到正文"))
        budget.source_usage = dict(input=7000, output=output)
        async with old.sessions().begin() as db:
            if barrier is not None:
                assert (await db.get(Task, template.id)).status == "failed"
                await asyncio.wait_for(barrier.wait(), timeout=10)
            assert await TaskService(db).record_chapter_request(budget, ref.owner, False) is False
        async with access.session() as db:
            row = await db.get(Task, template.input_snapshot["operation_root"])
            return row.execution_state["operation_usage"]

    return report


async def partial_receipts(access, template, *, read=None):
    """同一正式入口的快照再经实际预占事务，控制完整请求恰为 10000 字节。"""
    from copy import copy
    from dataclasses import replace
    import json
    from uuid import uuid4

    from langchain_core.messages import AIMessage, HumanMessage
    from app.models.task import Task
    from app.services.chapters.source_execution import freeze_source
    from app.services.directing.task_budget import ChapterBudget
    from app.services.task_service import TaskService

    key = uuid4().hex
    async with access.sessions().begin() as db:
        row = Task(id=key, kind=template.kind, project_id=template.project_id, status="running",
                   initiator_user_id=template.initiator_user_id, target_id=template.target_id,
                   target_type=template.target_type, worker_instance_id="old",
                   input_snapshot=dict(template.input_snapshot, operation_root=key), storyboard_interaction={})
        freeze_source(row, access.principal)
        db.add(row)
        budget = ChapterBudget.for_task(row, 180)
        budget.worker_id = "old"
        budget.output_cap = 4000
    old = replace(access, execution=(key, "old"))
    body = dict(messages=[dict(role="user", content="")], max_tokens=4000)
    body["messages"][0]["content"] = "a" * (10000 - len(json.dumps(body, separators=(",", ":"))))
    budget.start_request([HumanMessage(content=body["messages"][0]["content"])])
    async with old.sessions().begin() as db:
        await TaskService(db).record_chapter_request(budget, "old", True)
    async with old.sessions().begin() as db:
        await TaskService(db).approve_chapter_dispatch(budget, body, 4000)
    call_id = budget.source_call
    async with access.sessions().begin() as db:
        row = await db.get(Task, key, with_for_update=True)
        assert row.execution_state["operation_usage"]["input"] == 10000
        assert row.execution_state["operation_usage"]["pending_output"] == 4000
        if read:
            assert await TaskService(db).requeue_storyboard(key, worker_id="old")
        else:
            row.worker_instance_id = "new"
    if read:
        path = f"/api/v1/film/tasks/{key}/result"
        frozen = read(path)
        assert frozen["status"] == "failed" and frozen["error_code"] == "chapter_request_unknown"
    budget.remember(AIMessage(content="不能采用"))

    async def report(identity=call_id, owner="old", **usage):
        attempt = copy(budget)
        attempt.source_call = identity
        attempt.source_usage = usage
        async with old.sessions().begin() as db:
            assert await TaskService(db).record_chapter_request(attempt, owner, False) is False
        if read:
            assert read(path) == frozen
        async with access.session() as db:
            row = await db.get(Task, key)
            if not read:
                assert row.worker_instance_id == "new" and not row.result
            assert not row.execution_state.get("unvalidated_responses")
            if owner != "old" or identity != call_id or usage.get("input") == 1:
                assert any(item["call_id"] == identity for item in row.execution_progress["usage_review"])
            return row.execution_state["operation_usage"]

    partial_usage = await report(input=7000)
    assert partial_usage["input"] == 7000 and partial_usage["pending_output"] == 4000
    assert partial_usage == await report(input=1, output=0)
    assert partial_usage == await report("other", output=0)
    assert partial_usage == await report(owner="wrong", output=0)
    first, second = await asyncio.gather(report(output=1500), report(output=1500))
    assert first == second == await report(input=7000, output=1500)
    assert first["requests"] == 1 and first["input"] == 7000 and first["output"] == 1500
    assert first["released_input"] == 3000 and first["released_output"] == 2500
    print(key, first)


async def interrupted_time(access, template):
    """同一章的真实领取和恢复事务。可信活动 12、7、5 秒，空档不扣。"""
    from datetime import datetime, timedelta
    from uuid import uuid4

    from app.models.task import Task
    from app.services.chapters.source_execution import freeze_source
    from app.services.directing.task_budget import ChapterBudget
    from app.services.task_service import TaskService

    key = uuid4().hex
    snapshot = dict(template.input_snapshot, operation_root=key)
    async with access.sessions().begin() as db:
        task = Task(id=key, kind=template.kind, project_id=template.project_id, status="queued",
                    initiator_user_id=template.initiator_user_id, target_id=template.target_id,
                    target_type=template.target_type, input_snapshot=snapshot, stage="queued")
        freeze_source(task, access.principal)
        db.add(task)
        service = TaskService(db)
        await db.flush()
        for worker, start, duration, total in (("one", 0, 12, 12), ("one", 60, 7, 19), ("two", 120, 5, 24)):
            assert await service.claim(key, worker_id=worker)
            budget = ChapterBudget.for_task(task, 180)
            assert budget.previously_used == total - duration
            await service.reserve_operation_time(budget, task)
            task.started_at = datetime(2025, 1, 1) + timedelta(seconds=start)
            task.updated_at = task.started_at + timedelta(seconds=duration)
            assert await service.requeue_storyboard(key, worker_id=worker, stopped=False)
            assert not await service.requeue_storyboard(key, worker_id=worker, stopped=False)
            assert task.execution_state["operation_seconds"][key] == total
        print(key, task.execution_state["operation_seconds"])
