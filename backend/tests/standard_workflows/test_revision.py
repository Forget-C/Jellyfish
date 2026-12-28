"""G-03 原采用甲影响乙。独立丙保留，改稿不得重发甲。"""

from dataclasses import replace

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers as c
from tests.agent_execution.test_continuation import A, B, BASIS, CURRENT, OLD, RESULT

C = frozenset({"丙"})
ALL = A | B | C
ORIGIN = replace(OLD, scope=ALL, authorized_scope=ALL)
TARGET = replace(ORIGIN, basis="v2", carrier_id="second", claim_id="new")
RECEIPT = ae.AdoptionReceipt("op", "task", "first", "甲", "v1", "v2", "written")
CHANGE = replace(BASIS, changed=A, revision="v2", receipt=RECEIPT)
WRITE = c.Step("采用", "甲", "v2")
CHECK = c.Step("核验", "乙", "复核")


def scenario(events, scope=ALL):
    work = ae.admit(ORIGIN, ae.ExecutionPolicy(3, 1, 1))
    op = ae.Operation(ae.operation_key(ORIGIN, "首轮"), "op", ae.BudgetLayer({"requests": 3}, {"requests": 1}))
    dependent = replace(RESULT, problem=replace(RESULT.problem, object_ref="乙", dependencies=A))
    separate = replace(RESULT, problem=replace(RESULT.problem, object_ref="丙"))
    facts = (RESULT, separate, dependent) if scope == ALL else (RESULT, separate)
    solved = tuple(ae.Finding(f.problem, "resolved") for f in facts)
    end = ae.verify(work, ae.ExecutionFeedback(ALL if scope == ALL else A | C, findings=facts + solved))
    point = ae.ExecutionCheckpoint(end, op.ledger(work), pending_effects=A)
    old = c.Submission("check", "first", op.key, "op", "v1", (WRITE, CHECK))
    new = replace(old, execution_id="second", basis="v2", steps=(CHECK,))
    history = c.Replay(old, point, {WRITE: RECEIPT})
    host = c.Host({"old": old, "new": new}, {"op": op}, {},
                  replace(CURRENT, scope=scope, current_claim="new"), CHANGE, "worker",
                  replays={"old": history})

    def advance(state, runtime: Runtime):
        events.append(state["basis"])
        runtime.context.perform(CHECK)
        return state

    graph = StateGraph(dict)
    graph.add_node("advance", advance)
    graph.add_edge(START, "advance")
    graph.add_edge("advance", END)
    flow = assemble("check", "校对", graph, prepare=lambda ctx: {"basis": ctx.basis},
                    feedback=lambda _: ae.ExecutionFeedback(B, retained=C, deliverable=B | C))
    return flow, host


def test_original_adoption_invalidates_dependent_only():
    events = []
    flow, host = scenario(events)
    result = c.execute(flow, TARGET, ae.ExecutionPolicy(3, 1, 1), host, request_id="new", revise_from="old")
    link = result.continuation
    assert link.adopted == RECEIPT and result.adoptions == (RECEIPT,)
    assert (result.decision.reason, result.decision.scope) == ("basis_changed", B)
    assert link.completed == A | C and link.original.accepted.outcome.completed == ALL
    assert not events and not result.receipts


def test_revision_only_delivers_rechecked_b_and_independent_c():
    events = []
    flow, host = scenario(events, B)

    def receive(step):
        events.append(step)
        return "checked"

    host = replace(host, actions={CHECK: c.Action("write", receive)}, authorized=frozenset({CHECK}),
                   refresh=lambda _: c.Facts(replace(host.eligibility, edit=True), BASIS))
    result = c.execute(flow, TARGET, ae.ExecutionPolicy(3, 1, 1), host, request_id="new", revise_from="old")
    assert events == ["v2", CHECK] and result.receipts == ("checked",)
    assert result.continuation.completed == C
    assert result.deliverable == B | C
    assert {f.problem.object_ref for f in result.decision.progress.facts} == C
    assert result.operation.total.settled == {"requests": 1}


def test_resume_checks_original_dependencies_and_never_reopens_terminal():
    events = []
    flow, host = scenario(events)
    host = replace(host, eligibility=replace(CURRENT, scope=ALL))
    policy = ae.ExecutionPolicy(3, 1, 1)
    ended = c.execute(flow, ORIGIN, policy, host, request_id="old", resume=True)
    assert ended.decision.reason == "terminal" and ended.adoptions == (RECEIPT,)
    replay = host.replays["old"]
    active = replace(replay.original.accepted, action="request", outcome=None)
    point = replace(replay.original, accepted=active, completed=ALL)
    host = replace(host, replays={"old": replace(replay, original=point)})
    result = c.execute(flow, ORIGIN, policy, host, request_id="old", resume=True)
    assert (result.decision.reason, result.decision.scope) == ("basis_changed", B)
    assert result.continuation.completed == A | C and result.adoptions == (RECEIPT,)
    assert not events and not result.receipts


def test_reverted_text_cannot_restore_revoked_approval_or_change_pinned_input():
    events = []
    flow, host = scenario(events, B)
    old = host.replays["old"]
    host = replace(host, actions={CHECK: c.Action("write", lambda step: events.append(step))},
                   authorized=frozenset({CHECK}),
                   refresh=lambda _: c.Facts(replace(host.eligibility, edit=True, approved=False),
                                             replace(BASIS, revision="v1")))
    result = c.execute(flow, TARGET, ae.ExecutionPolicy(3, 1, 1), host, request_id="new", revise_from="old")
    assert events == ["v2"] and result.decision.reason == "approval_denied"
    assert not result.deliverable and not result.receipts
    assert result.continuation.original == old.original and old.original.accepted.context == ORIGIN
    assert old.original.accepted.action == "finish" and result.adoptions == (RECEIPT,)


def test_unconfirmed_receipt_cannot_explain_own_change():
    events = []
    flow, host = scenario(events)
    wrong = replace(RECEIPT, carrier_id="second")
    host = replace(host, replays={"old": replace(host.replays["old"], adoptions={WRITE: wrong})})
    result = c.execute(flow, TARGET, ae.ExecutionPolicy(3, 1, 1), host, request_id="new", revise_from="old")
    assert not result.adoptions and result.continuation.adopted is None
    assert result.decision.scope == A | B and result.continuation.completed == C
    assert not events


def test_local_request_still_rechecks_existing_dependency():
    events = []
    flow, host = scenario(events)
    host = replace(host, eligibility=replace(host.eligibility, scope=B))
    result = c.execute(flow, TARGET, ae.ExecutionPolicy(3, 1, 1), host, request_id="new", revise_from="old")
    assert (result.decision.reason, result.decision.scope) == ("basis_changed", B)
    assert result.continuation.completed == C
    assert result.adoptions == (RECEIPT,) and not result.receipts and not events
