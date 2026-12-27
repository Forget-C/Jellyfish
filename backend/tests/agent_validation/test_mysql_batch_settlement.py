"""M-02 线索任务终结后，逐场并行提取、补报和冲突回执。"""
import asyncio
import json
import os
from threading import Event

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from .controlled import provider, wait_for, workload
from .shooting_baseline import stream_provider
from .test_mysql_late_usage import late_reporter
from .test_shooting_batch import data, prepare


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason="requires fresh isolated MySQL")
@pytest.mark.parametrize("late_index", [0, 1])
def test_batch_settlement(late_index):
    order = []
    gates = {name: Event() for name in ("红伞", "蓝帽")}

    def extract(request):
        name = json.loads(request["messages"][-1]["content"])["script_text"][:2]
        order.append(name)
        assert gates[name].wait(45)
        prop = dict(kind="prop", name=name, excerpt=name, description="旧物")
        return json.dumps(dict(objects=[prop]))

    def handler(receipts, case):
        usage = dict(prompt_tokens=7000, completion_tokens=1500, total_tokens=8500)
        stream = stream_provider(receipts, case, usage=[usage] * 3)

        class Provider(provider(receipts, iter([('{"clues":[]}', "stop")]), usage=usage)):
            def do_POST(self):
                if receipts:
                    stream.do_POST(self)
                else:
                    super().do_POST()

        return Provider

    with workload(extract, provider_handler=handler, mysql=True) as (client, _, calls, launch):
        path, body = prepare(client, "红伞落地。蓝帽落地。")
        body["targets"] = dict.fromkeys("ab")
        query = dict(project_id="project")

        def submit():
            return data(client.post(path + "/object-batch", params=query, json=body))

        def result(task):
            return data(client.get(f"/api/v1/film/tasks/{task}/result"))

        accepted = submit()
        root, = accepted["clue_tasks"]
        tasks = accepted["object_task_ids"]
        page = data(client.get("/api/v1/film/tasks", params=query))
        group, = [row["task_id"] for row in page["items"] if row["target_type"] == "storyboard_organization"]
        assert submit() == accepted
        worker = launch()
        try:
            wait_for(worker, lambda: len(order) == 2)
            assert set(order) == gates.keys()
            frozen = result(root)
            assert frozen["status"] == "succeeded"
            late, peer = order[late_index], order[1 - late_index]
            keys = {"红伞": tasks["a"], "蓝帽": tasks["b"]}
            failed, success = keys[late], keys[peer]
            asyncio.run(verify(root, failed, success, gates[late], result))
        finally:
            for gate in gates.values():
                gate.set()
        wait_for(worker, lambda: result(success)["status"] in ("failed", "succeeded"))
        assert result(success)["result"]["objects"][0]["name"] == peer
        assert result(failed)["error_code"] == "chapter_request_unknown"
        wait_for(worker, lambda: result(group)["status"] in ("succeeded", "failed", "cancelled"))
        assert submit()["object_task_ids"] == tasks
        draft = data(client.get(path, params=query))
        assert draft["object_task_ids"] == tasks and not draft["clue_tasks"]
        current = result(root)
        assert current["result"] == frozen["result"] and current["status"] == frozen["status"]
        assert current["usage"]["stages"] == frozen["usage"]["stages"]
        for task in (root, failed, success):
            plan = result(task)["usage"]["plan"]
            assert plan["requests"] == len(calls) == 3
            assert (plan["input_tokens"], plan["output_tokens"]) == (21000, 4500)
        assert all(call["http"] == 200 for call in calls)
        print(root, order, late, plan)


async def verify(root, failed, success, gate, result):
    from app.core.identity import Principal
    from app.core.tenant_access import TenantAccess
    from app.models.task import Task
    from app.services.task_service import TaskService

    engine = create_async_engine(isolated_mysql_url(os.environ[TARGET_ENV]))
    try:
        async with async_sessionmaker(engine)() as db:
            template = await db.get(Task, failed)
            peer = await db.get(Task, success)
            held = (await db.get(Task, root)).execution_state["operation_usage"]
        assert template.input_snapshot["operation_root"] == peer.input_snapshot["operation_root"] == root
        assert held["pending_requests"] == 2
        other, = peer.execution_progress["calls"].values()
        principal = Principal(user=dict(user_id=template.initiator_user_id, display_name="作者"),
                              membership=dict(tenant_id=template.tenant_id, is_tenant_admin=False))
        access = TenantAccess(principal, engine)
        async with access.sessions().begin() as db:
            assert await TaskService(db).requeue_storyboard(failed, worker_id=template.worker_instance_id)
        frozen = result(failed)
        assert frozen["error_code"] == "chapter_request_unknown"
        report = late_reporter(access, template)
        assert await report("owner") == held
        gate.set()
        for _ in range(100):
            async with access.session() as db:
                total = (await db.get(Task, root)).execution_state["operation_usage"]
            if total["pending_requests"] == 1:
                break
            await asyncio.sleep(.05)
        print(held, total)
        assert total["requests"] == 3 and total["pending_requests"] == 1
        for key, amount in (("input", 7000), ("output", 1500)):
            assert total["pending_" + key] == other[key]
            assert total[key] == amount * 2 + other[key]
            assert total["released_" + key] - held["released_" + key] == held["pending_" + key] - other[key] - amount
        # 三个独立事务先各取一个连接，再一起重放同笔调用。
        barrier = asyncio.Barrier(3)
        reports = [report(output=value, barrier=barrier) for value in (1500, 1500, 1501)]
        assert await asyncio.gather(*reports) == [total] * 3
        async with access.session() as db:
            changed = await db.get(Task, failed)
            assert any(item["reason"] == "conflict" for item in changed.execution_progress["usage_review"])
            assert (await db.get(Task, success)).execution_progress["calls"] == peer.execution_progress["calls"]
        assert result(failed)["result"] == frozen["result"]
    finally:
        await engine.dispose()
