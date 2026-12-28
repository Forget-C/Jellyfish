"""可信宿主提供合成提交与既有任务。只允许核对已给材料，不允许创建任务。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.core.contracts.task import TaskStatus
from app.core.identity import Principal
from app.standard_workflows import assemble
from app.standard_workflows.carriers import Actions, Gap, Host, Submission, Step, Task, execute


def material(ref, op_id):
    return ae.ExecutionContext(
        principal=Principal(user={"user_id": "writer", "display_name": "创作者"},
                            membership={"tenant_id": "studio", "is_tenant_admin": False}),
        carrier="turn", carrier_id="turn1", operation_id=op_id, goal="核对材料",
        scope=frozenset({ref}), basis="v1", authorized_scope=frozenset({ref}),
    )


def host_for(ctx, intent="首次", used=1):
    key = ae.operation_key(ctx, intent)
    operation = ae.Operation(key, ctx.operation_id, ae.BudgetLayer({"requests": 3}, {"requests": used}))
    ref, = ctx.scope
    submission = Submission("script.check", "run-" + ref, key, ctx.operation_id, ctx.basis,
                            (Step("读取", ref, ref + "-正文"), Step("核验", ref, ref + "-证明")))
    return Host({"request1": submission}, {ctx.operation_id: operation}, {},
                ae.Eligibility(principal=ctx.principal, scope=ctx.scope, operation_id=ctx.operation_id,
                               access=True, approved=True, current_claim="claim1"),
                ae.BasisCheck(version_current=True, references_current=True), "worker")


def workflow(received):
    def read(state, runtime: Runtime[Actions]):
        ctx = state["ctx"]
        received.append(("读取", ctx.carrier_id, ctx.scope))
        for step in runtime.context.steps:
            if step.task_id:
                received.append(("复用", step.task_id, step.result_ref))
        return state

    def check(state):
        ctx = state["ctx"]
        received.append(("核验", ctx.carrier_id, ctx.scope))
        ref, = ctx.scope
        finding = ae.Finding(ae.Problem(ctx.goal, ref, "正文", "非空", ctx.basis),
                             "resolved", ref + "-证明")
        return {"feedback": ae.ExecutionFeedback(ctx.scope, findings=(finding,), deliverable=ctx.scope)}

    graph = StateGraph(dict)
    graph.add_node("read", read)
    graph.add_node("check", check)
    graph.add_edge(START, "read")
    graph.add_edge("read", "check")
    graph.add_edge("check", END)
    return assemble("script.check", "核对材料", graph, prepare=lambda ctx: {"ctx": ctx},
                    feedback=lambda state: state["feedback"])


POLICY = ae.ExecutionPolicy(3, 0, 0)


def test_same_workflow_tracks_material_and_original_operation_across_carriers():
    received = []
    flow = workflow(received)
    first = material("甲", "op1")
    second = material("乙", "op2")
    task = replace(first, carrier="task", carrier_id="t1", claim_id="claim1")
    host = host_for(first)
    for ctx, facts, ref, used in [(first, host, "甲", 1), (task, host, "甲", 1),
                                  (second, host_for(second, "新目标", 0), "乙", 0)]:
        result = execute(flow, ctx, POLICY, facts, request_id="request1")
        assert result.decision.reason == "goal_met"
        assert result.decision.context == ctx
        assert result.submission.execution_id == "run-" + ref
        assert result.submission.steps == (Step("读取", ref, ref + "-正文"),
                                           Step("核验", ref, ref + "-证明"))
        assert result.operation.operation_id == ctx.operation_id
        assert result.operation.total.settled == {"requests": used}
        assert not result.operation.carriers
        assert received == [("读取", ctx.carrier_id, ctx.scope), ("核验", ctx.carrier_id, ctx.scope)]
        received.clear()


@pytest.mark.parametrize("conflict", ["user", "tenant", "goal", "scope", "operation", "step",
                                      "request", "basis", "intent"])
def test_shared_identifiers_never_grant_access_to_another_submission(conflict):
    ctx = material("甲", "op1")
    host = host_for(ctx)
    submission = host.submissions["request1"]
    if conflict in ("user", "tenant", "goal", "intent"):
        submission = replace(submission, key=replace(submission.key, **{conflict: "other"}))
    elif conflict == "scope":
        ctx = material("乙", "op1")
    elif conflict == "operation":
        host = replace(host, operations={"op1": replace(host.operations["op1"], operation_id="other")})
    elif conflict == "step":
        submission = replace(submission, steps=(Step("读取", "乙", "乙-正文"),))
    elif conflict == "basis":
        submission = replace(submission, basis="old")
    received = []
    result = execute(workflow(received), ctx, POLICY,
                     replace(host, submissions={"request1": submission}),
                     request_id="unknown" if conflict == "request" else "request1")
    assert not received
    assert result.decision.action == "reject"
    assert result.submission is None and result.operation is None


@pytest.mark.parametrize("claim,reason", [("expired", "claim_expired"), (None, "claim_unavailable")])
def test_task_claim_from_host_controls_handoff_before_read(claim, reason):
    ctx = replace(material("甲", "op1"), carrier="task", carrier_id="t1", claim_id="claim1")
    host = host_for(ctx)
    received = []
    host = replace(host, eligibility=replace(host.eligibility, current_claim=claim))
    result = execute(workflow(received), ctx, POLICY, host, request_id="request1")
    assert not received
    assert result.decision.reason == reason
    assert result.next_actor == "worker"
    assert result.submission is None and result.operation is None


@pytest.mark.parametrize("foreign", [False, True])
def test_one_step_reuses_two_verified_task_results_without_new_work(foreign):

    ctx = material("甲", "op1")
    host = host_for(ctx)
    submission = host.submissions["request1"]
    key = submission.key
    first = Task(key, "v1", TaskStatus.succeeded, "甲", "甲-正文")
    second = Task(replace(key, tenant="foreign") if foreign else key,
                  "v1", TaskStatus.succeeded, "甲", "甲-注释")
    tasks = {"source": first, "notes": second}
    steps = (Step("读取", "甲", "甲-正文", "source"),
             Step("读取", "甲", "甲-注释", "notes"), submission.steps[1])
    host = replace(host, submissions={"request1": replace(submission, steps=steps)}, tasks=tasks)
    received = []
    result = execute(workflow(received), ctx, POLICY, host, request_id="request1")
    if foreign:
        assert not received and result.decision.action == "reject"
        assert not result.tasks and result.submission is None
        return
    assert result.tasks == (first, second)
    assert result.submission.steps == steps
    assert result.decision.reason == "goal_met" and result.next_actor is None
    assert result.operation.total.settled == {"requests": 1} and not result.operation.carriers
    assert received == [("读取", "turn1", ctx.scope), ("复用", "source", "甲-正文"),
                        ("复用", "notes", "甲-注释"), ("核验", "turn1", ctx.scope)]
    assert set(tasks) == {"source", "notes"}


def test_request_carrier_cannot_select_another_submission_even_for_same_operation():
    ctx = replace(material("甲", "op1"), carrier="request", carrier_id="request2")
    received = []
    result = execute(workflow(received), ctx, POLICY, host_for(ctx), request_id="request1")
    assert received == []
    assert result.decision.reason == "submission_mismatch"


def test_pure_graph_respects_unresolved_progress():
    ctx = material("甲", "op1")
    problem = ae.Problem(ctx.goal, "甲", "正文", "保真", ctx.basis)
    history = ae.Exploration().observe("诊断", (ae.Query(problem, (ae.Finding(problem, "diagnosis"),)),))
    host = replace(host_for(ctx), histories={"op1": history})
    result = execute(workflow([]), ctx, POLICY, host, request_id="request1")
    assert result.decision.reason == "unresolved" and not result.deliverable
    assert problem in result.exploration.progress.unresolved


def test_step_references_survive_host_metadata_changes():
    ctx = material("甲", "op1")
    host = host_for(ctx)
    flow = workflow([])
    initial = execute(flow, ctx, POLICY, host, request_id="request1")
    host = replace(host, gaps={"later": Gap("待核对", "文字", "甲", "作者", ("选项",))})
    assert execute(flow, ctx, POLICY, host, request_id="request1") == initial
