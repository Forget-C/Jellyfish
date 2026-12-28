"""仅允许甲的核验，禁止从接收动作再次启动祖先流程。"""

from dataclasses import replace

import pytest

from app.standard_workflows import carriers
from tests.standard_workflows.test_entry import POLICY, review


def test_direct_return_rejected_before_receiver():
    received = []
    flow, ctx, host = review(received)
    inner = carriers.RestrictedEntry(flow, ctx, POLICY, host, "request1", visible=True)
    nested = []

    def receive(step):
        nested.append(inner.call({"action": "submit"}))
        return step.result_ref

    step, = host.authorized
    outer = replace(host, actions={step: carriers.Action("read", receive)})
    result = carriers.execute(flow, ctx, POLICY, outer, request_id="request1")
    assert result.receipts == ("甲-证明",)
    denied, = nested
    assert denied.decision.reason == "recursive_workflow"
    assert denied.submission is denied.operation is None
    assert not received


def test_handoff_preserves_parent_and_rejects_unverified_sources():
    received = []
    flow, ctx, host = review(received, child=True)
    origins = []

    def capture(step):
        origins.append(carriers.current_origin())
        return step.result_ref

    step, = host.authorized
    parent = replace(host, actions={step: carriers.Action("read", capture)})
    first = carriers.execute(flow, ctx, POLICY, parent, request_id="request1")
    origin, = origins
    assert origin.path == ("script.check",)
    assert origin.key == first.operation.key
    assert origin.authorized_scope == ctx.authorized_scope
    task = replace(ctx, carrier="task", carrier_id="task2", claim_id="claim1")
    child = replace(flow, name="script.child")
    submission = replace(first.submission, workflow=child.name, origin=origin)
    bound = replace(host, submissions={"request1": submission})
    for source, reason in [
        (None, "origin_missing"),
        (replace(origin, path=("other",)), "origin_mismatch"),
        (replace(origin, authorized_scope=frozenset({"乙"})), "origin_mismatch"),
    ]:
        result = carriers.execute(child, task, POLICY, replace(bound, handoff=source),
                                  request_id="request1")
        assert result.decision.reason == reason
        assert result.submission is result.operation is None
        assert not received
    verified = replace(bound, handoff=origin, actions=parent.actions)
    assert carriers.execute(child, task, POLICY, verified, request_id="request1").receipts == ("甲-证明",)
    assert origins[-1].path == ("script.check", "script.child")
    assert carriers.current_origin() is None
    assert first.receipts == ("甲-证明",)


@pytest.mark.parametrize("variant", ["indirect", "alias", "parameters", "request"])
def test_return_to_root_after_handoff(variant):
    received = []
    flow, ctx, host = review(received)
    origin = carriers.Origin(("script.check", "script.child"), host.operations["op1"].key,
                             "op1", ctx.authorized_scope)
    request = "new" if variant == "request" else "request1"
    if variant == "parameters":
        ctx = replace(ctx, basis="v2")
    submission = replace(host.submissions["request1"], origin=origin, basis=ctx.basis)
    bound = replace(host, submissions={request: submission}, handoff=origin)
    entry = carriers.RestrictedEntry(flow, replace(ctx, carrier_id="turn2"), POLICY,
                                     bound, request, visible=True)
    tools = {"check": entry, "alias": entry}
    result = tools.get(variant, entry).call({"action": "submit"})
    assert result.decision.reason == "recursive_workflow"
    assert result.submission is result.operation is None
    assert not received
    assert entry.call({"action": "submit", "origin": []}).decision.reason == "unsupported_action"


def test_live_child_may_repeat_but_cannot_change_authorization():
    received = []
    flow, ctx, host = review(received, child=True)
    child = replace(flow, name="script.child")
    submission = replace(host.submissions["request1"], workflow=child.name)
    bound = replace(host, submissions={"request1": submission})
    results = []

    def receive(step):
        wider = replace(ctx, authorized_scope=frozenset({"甲", "乙"}))
        assert child.run(wider, POLICY).reason == "origin_mismatch"
        for target in (ctx, wider, ctx):
            results.append(carriers.execute(child, target, POLICY, bound, request_id="request1"))
        return step.result_ref

    step, = host.authorized
    parent = replace(host, actions={step: carriers.Action("read", receive)})
    assert carriers.execute(flow, ctx, POLICY, parent, request_id="request1").receipts == ("甲-证明",)
    assert [item.decision.reason for item in results] == ["goal_met", "origin_mismatch", "goal_met"]
    assert received == [("核验", "甲"), ("核验", "甲")]


@pytest.mark.parametrize("kind", ["write", "start_task"])
def test_live_indirect_return_before_effect(kind):
    effects = []
    flow, ctx, host = review(effects, child=True)
    step, = host.authorized
    target = replace(host, actions={step: replace(host.actions[step], kind=kind)})
    child = replace(flow, name="script.child")
    nested = []

    def attempt(step):
        nested.append(carriers.RestrictedEntry(flow, ctx, POLICY, target, "request1",
                                               visible=True).call({"action": "submit"}))
        return step.result_ref

    bound = replace(host, actions={step: carriers.Action("read", attempt)},
                    submissions={"request1": replace(host.submissions["request1"], workflow=child.name)})

    def invoke(step):
        result = carriers.execute(child, ctx, POLICY, bound, request_id="request1")
        assert result.receipts == ("甲-证明",)
        return step.result_ref

    parent = replace(host, actions={step: carriers.Action("read", invoke)})
    assert carriers.execute(flow, ctx, POLICY, parent, request_id="request1").receipts == ("甲-证明",)
    denied, = nested
    assert denied.decision.reason == "recursive_workflow"
    assert denied.submission is denied.operation is None
    assert not effects


def test_undeclared_live_child_is_rejected_before_acceptance():
    effects, attempts = [], []
    flow, ctx, host = review(effects)
    child = replace(flow, name="script.child")
    submission = replace(host.submissions["request1"], workflow=child.name)
    bound = replace(host, submissions={"request1": submission})

    def invoke(step):
        attempts.append(carriers.execute(child, ctx, POLICY, bound, request_id="request1"))
        return step.result_ref

    step, = host.authorized
    parent = replace(host, actions={step: carriers.Action("read", invoke)})
    carriers.execute(flow, ctx, POLICY, parent, request_id="request1")
    denied, = attempts
    assert denied.decision.reason == "undeclared_workflow"
    assert denied.submission is denied.operation is None
    assert not effects
