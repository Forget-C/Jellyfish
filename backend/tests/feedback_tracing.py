"""公开剧情事实任务与独立回环 OTLP。仅对照已获准合成样本。"""

import json

import pytest

from tests.agent_validation import test_fact_batches as batches
from tests.agent_validation.test_single_chapter_lookup import test_formal_source_endpoint_repair as repair
from tests.output_tracing import receiver  # pylint: disable=unused-import


@pytest.mark.parametrize("short,cap", [(False, None), (True, 7)])
def test_feedback(short, cap, receiver, monkeypatch):  # pylint: disable=redefined-outer-name
    repair(cap, short)
    spans = observed_repair(cap, short, receiver, monkeypatch)
    feedback = []
    for span in sorted(spans, key=lambda item: item.start_time_unix_nano):
        if span.name != "model.invoke":
            continue
        data = {item.key: item.value.string_value for item in span.attributes}
        messages = json.loads(data["input.value"])
        if messages[-1]["role"] == "tool":
            feedback.append((span.trace_id, messages[-1]))
    assert [msg.get("tool_call_id") for _, msg in feedback] == ["search_source", "submit_facts", "search_source"]
    assert all("content" not in msg for _, msg in feedback)
    task, = [s for s in spans if s.name == "task.execute" and s.trace_id == feedback[0][0]]
    assert all(trace_id == task.trace_id for trace_id, _ in feedback)
    tools = sorted((s for s in spans if s.trace_id == task.trace_id and s.name == "tool.request"),
                   key=lambda s: s.start_time_unix_nano)
    for tool, (_, message) in zip(tools, feedback, strict=True):
        data = {item.key: item.value.string_value for item in tool.attributes}
        assert data["tool.name"] == data["tool.call.id"] == message["tool_call_id"]
        assert data["openinference.span.kind"] == "TOOL"


def observed_repair(cap, short, receiver, monkeypatch):  # pylint: disable=redefined-outer-name
    """保持实收和正式重读断言，另将 Worker 观测送至回环接收器。"""
    endpoint, exports = receiver
    workload = batches.workload

    def observed(*args, worker_env, **kwargs):
        return workload(*args, worker_env=worker_env | endpoint, **kwargs)

    monkeypatch.setattr(batches, "workload", observed)
    repair(cap, short)
    return [s for batch in exports for r in batch.resource_spans for scope in r.scope_spans for s in scope.spans]


@pytest.mark.parametrize("short", [False, True])
@pytest.mark.parametrize("cap", [None, 3, 4, 5])
def test_story_stop(short, cap, receiver, monkeypatch):  # pylint: disable=redefined-outer-name
    spans = observed_repair(cap, short, receiver, monkeypatch)
    tasks = [{a.key: a.value for a in span.attributes}
             for span in spans if span.name == "task.execute"]
    if cap == 3:
        blocked, = [task for task in tasks if "facts.stop" in task]
        assert blocked["facts.stop"].string_value == "task_requests_exhausted"
        assert "facts.goal" not in blocked
        return
    facts, = [task for task in tasks if "facts.goal" in task]
    assert facts["output.adoption"].string_value == "applied"
    if short and cap != 4:
        assert facts["facts.goal"].string_value == "complete"
        return
    assert facts["facts.goal"].string_value == "incomplete"
    if cap == 4:
        assert facts["facts.review_stop"].string_value == "budget_exhausted"
        if short:
            return
        assert facts["facts.ownership"].string_value == "review_budget_exhausted"
    else:
        assert facts["facts.ownership"].string_value == "missing_linked_counterevidence"
    assert not facts["facts.ownership_action"].bool_value
    if cap == 5:
        assert not facts["facts.coverage_action"].bool_value
