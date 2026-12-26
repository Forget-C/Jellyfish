"""独立载体仍有未决调用时，正确首交只证明自身成果。"""
import asyncio
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import candidate, inputs
from .test_admission import execute, submit
from .test_owner_correction import call


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason="requires fresh isolated MySQL")
def test_sibling_calls_block_whole_goal():
    pending = {}

    def review(_):
        pending.update(asyncio.run(sibling_calls(task)))
        return '{"done":true}'

    replies = iter([(call("submit_events", request="initial", body=candidate(), final=False), "tool_calls"),
                    (review, "stop")])
    with workload(replies, provider_handler=provider, mysql=True) as (client, _, receipts, launch):
        for fields in [dict(raw_text=inputs().raw_text),
                       dict(source_identities=[dict(row, source="manual", mentioned_only=False)
                                               for row in inputs(True).identities])]:
            if identities := fields.get("source_identities"):
                identities.append(dict(id="owner", name="工程师", start=11, end=14,
                                       excerpt="工程师", source="manual", mentioned_only=True))
                change = dict(source="owner", target="person-0", reason="两处工程师指同一人")
                draft = dict(fields, identity_changes=[change])
                preview = client.post(CHAPTER + "/identity-preview", json=draft).raise_for_status().json()["data"]
                fields["identity_changes"] = [dict(change, confirmation=preview["confirmation"])]
            version = client.get(CHAPTER).raise_for_status().json()["data"]["basis_version"]
            client.patch(CHAPTER, json=dict(fields, expected_basis_version=version)).raise_for_status()
        accepted = submit(client)
        task = accepted.raise_for_status().json()["data"]["task_id"]
        outcome = execute(client, launch(), accepted)
        print(task, len(receipts), pending, outcome.get("error"))
        assert outcome["status"] == "succeeded" and len(receipts) == 2
        result = outcome["result"]
        assert result["applied"]
        assert result["events"] == client.get(CHAPTER).json()["data"]["understanding"]["events"]
        goal = result["goal"]
        assert all(s["complete"] for s in result["stages"])
        assert not goal["complete"]
        assert goal["reason"] == "verification_pending"
        assert goal["verify"] == pending


async def sibling_calls(task):
    from langchain_core.messages import AIMessage, HumanMessage
    from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker

    from app.core.identity import Principal
    from app.core.tenant_access import TenantAccess
    from app.models.task import Task
    from app.services.chapters.source_execution import freeze_source
    from app.services.directing.task_budget import ChapterBudget
    from app.services.task_service import TaskService

    engine = create_async_engine(isolated_mysql_url(os.environ[TARGET_ENV]))
    try:
        async with async_sessionmaker(engine)() as db:
            template = await db.get(Task, task)
        principal = Principal(user=dict(user_id=template.initiator_user_id, display_name="作者"),
                              membership=dict(tenant_id=template.tenant_id, is_tenant_admin=False))
        access = TenantAccess(principal, engine)
        pending = {}
        for status in ("reserved", "received", "unknown"):
            key = uuid4().hex
            async with access.sessions().begin() as db:
                row = Task(id=key, kind=template.kind, project_id=template.project_id, status="running",
                           initiator_user_id=template.initiator_user_id, target_id=template.target_id,
                           target_type=template.target_type, worker_instance_id=key,
                           input_snapshot=template.input_snapshot)
                freeze_source(row, principal)
                row.execution_state = {}
                db.add(row)
                budget = ChapterBudget.for_task(row, 180)
                budget.worker_id = key
                budget.output_cap = 64
            budget.start_request([HumanMessage(content="查证")])
            async with access.sessions().begin() as db:
                await TaskService(db).record_chapter_request(budget, key, True)
            async with access.sessions().begin() as db:
                body = dict(messages=[dict(role="user", content="查证")])
                await TaskService(db).approve_chapter_dispatch(budget, body, 64)
            pending[key] = dict(call_id=budget.source_call, scope=[f"{template.target_id}:0:46"], status=status)
            async with access.sessions().begin() as db:
                if status == "received":
                    response = AIMessage(content="待核验")
                    budget.finish_request(response, budget.estimate)
                    budget.remember(response)
                    await TaskService(db).record_chapter_request(budget, key, False)
                elif status == "unknown":
                    await TaskService(db).finish(key, error_code="chapter_request_unknown", error="待核实")
        return pending
    finally:
        await engine.dispose()
