"""原提交仅需甲的首段。正文按固定位置单独取回，图中不得自行扩大。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers
from tests.standard_workflows.test_carriers import POLICY, host_for, material


def run_read(source, catalog, reads, received, *, refresh=None, requests=None, actual=None, authorized=True):
    ctx = material("甲", "op1")
    host = host_for(ctx)
    step = carriers.Step("读取", "甲", "原文", source=source)
    submission = replace(host.submissions["request1"], steps=(step,))

    def resolve(pin):
        def load():
            reads.append(pin)
            return catalog[pin]

        return carriers.Material(actual or pin, load) if pin in catalog else None

    def read(state, runtime: Runtime):
        for request in requests or (step,):
            value = runtime.context.read(request)
            if value is not None:
                received.append(value)
        return state

    graph = StateGraph(dict)
    graph.add_node("read", read)
    graph.add_edge(START, "read")
    graph.add_edge("read", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"copy": "伪造候选"},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    host = replace(host, submissions={"request1": submission}, resolve=resolve,
                   authorized=frozenset({step}) if authorized else frozenset(),
                   refresh=refresh or (lambda _: carriers.Facts(host.eligibility, host.basis)))
    return carriers.execute(flow, ctx, POLICY, host, request_id="request1")


def test_fixed_source_and_location():
    pin = carriers.Source("甲", "稿件A", "r1", "v1", "首段")
    catalog = {pin: "原首段", replace(pin, revision="r2"): "新首段",
               replace(pin, location="尾段"): "原尾段", replace(pin, owner="稿件B"): "同名异源"}
    for source, expected in catalog.items():
        reads, received = [], []
        result = run_read(source, catalog, reads, received)
        assert reads == [source]
        assert received == [expected]
        assert result.decision.reason == "goal_met"


def test_selection_does_not_expand_to_full_text_or_copy():
    pin = carriers.Source("甲", "稿件A", "r1", "v1", "首段")
    full = replace(pin, location="全文")
    step = carriers.Step("读取", "甲", "原文", source=pin)
    catalog = {pin: "原首段", full: "全部"}
    reads, received = [], []
    result = run_read(pin, catalog, reads, received, requests=(
        replace(step, source=full), replace(step, result_ref="复制候选"), step))
    assert reads == [pin] and received == ["原首段"]
    assert [d.reason for _, d in result.blocked] == ["unauthorized_step"] * 2
    assert result.decision.reason == "goal_met"
    reads, received = [], []
    result = run_read(full, catalog, reads, received)
    assert reads == [full] and received == ["全部"]
    assert result.decision.reason == "goal_met"


@pytest.mark.parametrize("change,reason", [
    (None, "source_missing"), ({"revision": "r2"}, "source_changed"),
    ({"object_ref": "乙"}, "source_changed"), ({"basis": "v0"}, "source_changed"),
    ({"owner": "复制候选"}, "source_changed"), ({"location": "首段"}, "coverage_mismatch"),
])
def test_invalid_source_never_loads(change, reason):
    pin = carriers.Source("甲", "稿件A", "r1", "v1", "全文")
    reads, received = [], []
    result = run_read(pin, {pin: "无效"} if change else {}, reads, received,
                      actual=replace(pin, **change) if change else None)
    assert reads == received == []
    assert result.decision.reason == reason
    assert result.decision.outcome is None


def test_access_revoked_on_reread():
    pin = carriers.Source("甲", "稿件A", "r1", "v1", "首段")
    step = carriers.Step("读取", "甲", "原文", source=pin)
    reads, received = [], []
    host = host_for(material("甲", "op1"))

    def refresh(_):
        return carriers.Facts(replace(host.eligibility, access=not reads), host.basis)

    result = run_read(pin, {pin: "原首段"}, reads, received,
                      refresh=refresh, requests=(step, step))
    assert reads == [pin] and received == ["原首段"]
    assert result.decision.reason == "access_denied"


def test_existing_material_retains_source_without_new_work():
    pin = carriers.Source("甲", "稿件A", "r1", "v1", "首段")
    reads, received = [], []
    result = run_read(pin, {pin: "原首段"}, reads, received)
    assert result.reused == (pin,)
    assert result.receipts == ()
    assert result.submission.steps[0].source == pin
    assert result.tasks == ()
    assert not result.decision.outcome.adopted
    assert result.operation.total == ae.BudgetLayer({"requests": 3}, {"requests": 1})


def test_required_full_source_without_grant_cannot_finish():
    full = carriers.Source("甲", "稿件A", "r1", "v1", "全文")
    reads, received = [], []
    result = run_read(full, {full: "全部"}, reads, received, authorized=False)
    assert reads == received == []
    assert result.decision.reason == "unauthorized_step"


@pytest.mark.parametrize("change", ["missing", "revision", "location", "unauthorized"])
def test_local_source_failure_keeps_other_verified_result(change):
    seed = material("甲", "op1")
    host = host_for(seed)
    scope = seed.scope | {"乙"}
    ctx = replace(seed, scope=scope, authorized_scope=scope)
    key = ae.operation_key(ctx, "首次")
    pin = carriers.Source("乙", "原文", "r1", "v1", "尾段")
    step = carriers.Step("读取", "乙", "原文", source=pin)
    submission = replace(host.submissions["request1"], key=key, steps=(step,))

    def resolve(source):
        if change == "missing":
            return None
        return carriers.Material(replace(source, **{change: "已改变"}), lambda: pytest.fail("不可读取"))

    def read(state, runtime: Runtime):
        assert runtime.context.read(step) is None
        return state

    flow = assemble("script.check", ctx.goal, StateGraph(dict).add_node("read", read)
                    .add_edge(START, "read").add_edge("read", END), prepare=lambda _: {},
                    feedback=lambda _: ae.ExecutionFeedback(scope, deliverable=scope))
    host = replace(host, submissions={"request1": submission},
                   eligibility=replace(host.eligibility, scope=scope),
                   operations={"op1": replace(host.operations["op1"], key=key)},
                   authorized=frozenset() if change == "unauthorized" else frozenset({step}),
                   resolve=resolve, refresh=lambda _: carriers.Facts(
                       replace(host.eligibility, scope=frozenset({"乙"})), host.basis))
    result = carriers.execute(flow, ctx, POLICY, host, request_id="request1")
    assert result.decision.action == "stop" and not result.uses
    assert result.deliverable == seed.scope and result.decision.scope == {"乙"}
