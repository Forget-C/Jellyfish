"""正式章诊断回执与必要复核请求的关系。"""
import asyncio
import json
import os

import pymysql
import pytest

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import candidate, inputs
from .test_admission import execute
from .test_owner_correction import call, feedback


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason="requires fresh isolated MySQL")
def test_review_matches_actual_diagnosis():
    body = candidate()
    body["classifications"][1]["events"][0]["participants"].pop()
    replies = iter([(call("submit_events", request="initial", body=body), "tool_calls"),
                    ('{"done":true}', "stop")])
    with workload(replies, provider_handler=provider, mysql=True) as (client, _, receipts, launch):
        def save(**fields):
            version = client.get(CHAPTER).raise_for_status().json()["data"]["basis_version"]
            client.patch(CHAPTER, json=dict(fields, expected_basis_version=version)).raise_for_status()

        save(raw_text=inputs().raw_text)
        save(source_identities=[dict(row, source="manual", mentioned_only=False) for row in inputs(True).identities])
        accepted = client.post(CHAPTER + "/analysis/tasks", json={"request_id": "first"})
        result = execute(client, launch(), accepted)
        print(result["task_id"], len(receipts))
        assert len(receipts) == 2
        issue, = feedback(receipts[1]["request"], "submit_events")["issues"]
        assert result["result"]["pending_relations"] == [issue["position"]]
        url = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**url.translate_connect_args(username="user")) as db, db.cursor() as cursor:
            cursor.execute("SELECT execution_progress FROM tasks WHERE id=%s", (result["task_id"],))
            state = json.loads(cursor.fetchone()[0])
        review, = [row for row in state["calls"].values() if row.get("review_step")]
        assert review["status"] == "received"
        assert review["review_step"]["positions"] == [issue["position"]]
        assert not state["reviews"]
        version = client.get(CHAPTER).raise_for_status().json()["data"]["basis_version"]
    asyncio.run(competition(url, result["task_id"], receipts[1]["request"]["messages"][-1], version))


async def competition(url, sample, diagnosis, version):
    """同一诊断另建并行载体，用真实锁和结算事务与规则样本逐项对照。"""
    from copy import deepcopy
    from uuid import uuid4

    from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
    from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker

    from app.core.identity import SingleUserIdentityProvider
    from app.core.permissions import SingleUserPermissionPolicy
    from app.core.tenant_access import TenantAccess
    from app.models.studio import Chapter
    from app.models.task import Task
    from app.services.chapters.analysis import basis
    from app.services.chapters.source_execution import freeze_source
    from app.services.directing.task_budget import BudgetExceeded, ChapterBudget
    from app.services.task_service import TaskService

    engine = create_async_engine(url)
    try:
        async with async_sessionmaker(engine)() as db:
            template = await db.get(Task, sample)
        principal = await SingleUserIdentityProvider().resolve(
            user_id=template.initiator_user_id, tenant_id=template.tenant_id)
        access = TenantAccess(principal, engine, policy=SingleUserPermissionPolicy())
        limits = template.input_snapshot["source_limits"]
        limits["operation"]["requests"] = 8
        budgets = {}
        ids = {n: uuid4().hex for n in "ABCD"}
        initial = dict(operation_usage={"requests": 4}, budget_usage={
            "requests": 1, "stages": template.execution_state["budget_usage"]["stages"],
        })
        async with access.sessions().begin() as db:
            # 样本任务已交付。后续并行载体都从当前章节重新冻结依据。
            current = basis(await db.get(Chapter, template.target_id)).model_dump(mode='json')
            for name in ids:
                row = Task(id=ids[name], kind=template.kind, project_id=template.project_id, status="running",
                           initiator_user_id=template.initiator_user_id, target_id=template.target_id,
                           target_type=template.target_type, worker_instance_id=name,
                           input_snapshot=dict(template.input_snapshot, agent_input=current,
                                               first_basis_version=version, operation_root=ids["A"]))
                freeze_source(row, principal)
                row.execution_state = initial if name == "A" else {}
                db.add(row)
                budget = budgets[name] = ChapterBudget.for_task(row, 180)
                budget.worker_id = name
                budget.output_cap = 64

        async def persist(name, pending):
            async with access.sessions().begin() as db:
                await TaskService(db).record_chapter_request(budgets[name], name, pending)

        async def send(name, review=False):
            message = ToolMessage(tool_call_id=diagnosis["tool_call_id"], content=diagnosis["content"])
            budget = budgets[name]
            budget.start_request([message if review else HumanMessage(content="探索")])
            await persist(name, True)
            body = dict(messages=[diagnosis] if review else [dict(role="user", content="探索")])
            async with access.sessions().begin() as db:
                await TaskService(db).approve_chapter_dispatch(budget, body, 64)

        async def plan(name, completed=False):
            budget = budgets[name]
            budget.tool()
            budget.tool_value = "candidate"
            budget.event_progress = dict(call=dict(id=diagnosis["tool_call_id"]),
                                         feedback='{"issues":[]}' if completed else diagnosis["content"])
            await persist(name, None)
            budget.tool_value = None

        async def check(pending, planned, remaining):
            async with access.session() as db:
                root = await db.get(Task, ids["A"])
                usage = root.execution_state["operation_usage"]
                reviews = root.execution_progress.get("reviews", {})
                assert usage["pending_requests"] == pending
                assert set(reviews) == {ids[n] for n in planned}
                assert 8 - usage["requests"] - len(reviews) == remaining
                print(usage["requests"], pending, list(reviews), remaining)
                return root

        await send("B")
        await plan("A")
        await check(1, "A", 2)
        with pytest.raises(BudgetExceeded, match="诊断"):
            await send("A")
        async with access.session() as db:
            budgets["A"] = ChapterBudget.for_task(await db.get(Task, ids["A"]), 180)
            budgets["A"].worker_id = "A"
            budgets["A"].output_cap = 64
        await send("A", True)
        await check(2, "", 2)
        response = AIMessage(content="查证")
        for name in "AB":
            budget = budgets[name]
            budget.finish_request(response, budget.estimate)
            budget.remember(response)
        await persist("A", False)
        with pytest.raises(BudgetExceeded, match="已结算"):
            await persist("A", False)
        await check(1, "", 2)
        await asyncio.gather(plan("A"), persist("B", False))
        root = await check(0, "A", 1)
        assert [row["status"] for row in root.execution_progress["calls"].values()] == ["received"]
        await plan("B")
        await check(0, "AB", 0)
        budgets["B"].tool_value = "inference"
        with pytest.raises(BudgetExceeded, match="后续读取额度"):
            await persist("B", None)
        await plan("B", completed=True)
        await check(0, "A", 1)
        # 先让丙的预占写入事务，再中止提交。下一次申请须保留最后一份。
        aborted = deepcopy(budgets["C"])
        aborted.start_request([HumanMessage(content="探索")])
        async with access.session() as db:
            await TaskService(db).record_chapter_request(aborted, "C", True)
            await db.flush()
            await db.rollback()
        await check(0, "A", 1)
        async with access.session() as db:
            assert not (await db.get(Task, ids["C"])).execution_state
        results = await asyncio.gather(send("C"), send("D"), return_exceptions=True)
        success, = [name for name, status in zip("CD", results) if status is None]
        failed, = [status for status in results if status is not None]
        assert isinstance(failed, BudgetExceeded) and "预留" in str(failed), results
        await check(1, "A", 0)
        await send("A", True)
        await check(2, "", 0)
        budgets["B"].tool_value = "inference"
        with pytest.raises(BudgetExceeded, match="操作请求占用待核实1"):
            await persist("B", None)
        await check(2, "", 0)
        print("winner", success)
    finally:
        await engine.dispose()
