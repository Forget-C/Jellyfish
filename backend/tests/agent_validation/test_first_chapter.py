"""正式章从空白理解开始，公开提交、实际外发、重读与回放。"""
from contextlib import closing
import json
import sqlite3

import pytest

from tests.simplification_baseline import workload, wait_for
from .controlled import CHAPTER, provider, task_cap
from .handover import passage


@pytest.mark.parametrize("request_cap", [None, 2])
def test_first_chapter(request_cap):
    text = "雨停了。？"
    answer = dict(classifications=[passage("雨停了。", "雨停了"),
                                   dict(excerpt="？", category="待定事项", question="是否为标记？")])
    with workload(iter([(json.dumps(answer), "stop")]), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, database, calls, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        before = read(CHAPTER)
        assert not before["source_identities"] and not before["source_classifications"]
        body = dict(request_id="first-chapter", basis_version=before["basis_version"])
        endpoint = CHAPTER + "/analysis/tasks"
        task_id = client.post(endpoint, json=body).raise_for_status().json()["data"]["task_id"]
        path = "/api/v1/film/tasks/" + task_id
        worker = launch()
        wait_for(worker, lambda: read(path + "/status")["status"] in {"failed", "succeeded"})
        result = read(path + "/result")
        assert result["status"] == "succeeded", result
        assert result["result"]["budget"]["task"]["limits"]["requests"] == (request_cap or 3)
        with closing(sqlite3.connect(database)) as db:
            progress, old = db.execute("SELECT execution_progress, storyboard_interaction FROM tasks WHERE id=?", (task_id,)).fetchone()
            initiator, tenant, project, chapter, frozen = db.execute(
                "SELECT initiator_user_id, tenant_id, project_id, target_id, input_snapshot FROM tasks WHERE id=?",
                (task_id,),
            ).fetchone()
        snapshot = json.loads(frozen)
        assert initiator and (tenant, project, chapter) == ("default", "project", "chapter")
        assert {"source_agent", "source_variant"}.isdisjoint(snapshot)
        assert snapshot["first_basis_version"] == before["basis_version"]
        assert snapshot["agent_input"]["raw_text"] == text
        assert result["result"]["goal"] == dict(target=[[0, 5]], remaining=[[4, 5]], complete=False,
                                                adopted_events=[[0, 4]])
        print("主体与目标", initiator, tenant, project, chapter, task_id, result["result"]["goal"])
        assert progress and not old
        state = json.loads(progress)["chapter"]
        assert state["operation_usage"]["requests"] == state["budget_usage"]["requests"] == len(calls) == 1
        assert state["operation_seconds"][task_id] > 0
        assert result["result"]["applied"]
        rows = read(CHAPTER)["source_classifications"]
        assert rows[0]["excerpt"] == "雨停了。" and rows[1]["question"] == "是否为标记？"
        replay = client.post(endpoint, json=body).raise_for_status().json()["data"]
        assert replay["reused"] and replay["task_id"] == task_id
        for changed in (dict(scope="full"), dict(basis_version="other"), dict(request_id="other"),
                        dict(request_id="new", basis_version=read(CHAPTER)["basis_version"])):
            assert client.post(endpoint, json=body | changed).status_code == 409
        assert read(path + "/result") == result
        assert len(calls) == 1


def test_first_requires_current_seen_version():
    with workload("success") as (client, _, calls, _):
        before = client.get(CHAPTER).raise_for_status().json()["data"]
        client.patch(CHAPTER, json=dict(raw_text="雨停了。", expected_basis_version=before["basis_version"])).raise_for_status()
        response = client.post(CHAPTER + "/analysis/tasks", json=dict(
            request_id="stale", basis_version=before["basis_version"]))
        assert response.status_code == 409 and not calls


def test_first_dispatch_must_match_admission():
    """最终申请仍受受理时模型约束，即使外层调用者遗漏核实。"""
    import pytest
    from langchain_core.messages import HumanMessage
    from app.core.identity import Principal
    from app.core.integrations.media_provider import ProviderDataError
    from app.models.task import Task
    from app.services.chapters.source_execution import freeze_source, reserve_source
    from app.services.directing.task_budget import ChapterBudget, account_operation, source_limits

    principal = Principal(user=dict(user_id="author", display_name="作者"),
                          membership=dict(tenant_id="tenant", is_tenant_admin=False))
    snapshot = dict(operation_root="root", source_limits=source_limits("{}"),
                    agent_input=dict(raw_text="雨停了。"), model_execution_basis=dict(
                        provider_key="openai", provider_id="provider", model_id="model", model_name="gpt-4o"))
    task = Task(id="root", project_id="project", target_type="chapter_analysis", target_id="chapter",
                kind="chapter_analysis", initiator_user_id="author", worker_instance_id="worker", input_snapshot=snapshot)
    freeze_source(task, principal)
    budget = ChapterBudget.for_task(task, 180)
    budget.worker_id = "worker"
    budget.output_cap = 128
    budget.start_request([HumanMessage(content="雨停了。")])
    account_operation(task, task, budget, True)
    task.execution_state = dict(task.execution_state, request_state="pending", budget_usage=budget.usage.copy())
    with pytest.raises(ProviderDataError, match="model_changed"):
        reserve_source(task, task, principal, budget, dict(model="other", messages=[]), budget.options[budget.output_key])
    assert not budget.source_call
    for field, changed in (("target_type", "unsupported"), ("project_id", "another-project"), ("target_id", "another-chapter"),
                           ("initiator_user_id", "other"), ("tenant_id", "other-tenant")):
        original = getattr(task, field)
        setattr(task, field, changed)
        with pytest.raises(ProviderDataError, match="依据已失效"):
            reserve_source(task, task, principal, budget, dict(model="gpt-4o", messages=[]),
                           budget.options[budget.output_key])
        setattr(task, field, original)
        assert not budget.source_call


def test_same_first_id_cannot_change_chapter():
    with workload("success") as (client, _, calls, _):
        version = client.get(CHAPTER).raise_for_status().json()["data"]["basis_version"]
        client.patch(CHAPTER, json=dict(raw_text="雨停了。", expected_basis_version=version)).raise_for_status()
        other = CHAPTER.removesuffix("/chapter")
        client.post(other, json=dict(id="second", project_id="project", index=2, title="第二章", raw_text="雨停了。")).raise_for_status()
        body = dict(request_id="same")
        client.post(CHAPTER + "/analysis/tasks", json=body).raise_for_status()
        response = client.post(other + "/second/analysis/tasks", json=body)
        assert response.status_code == 409 and not calls
