"""同一专业核对甲的两段，仅首段依赖指定资料。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for, material

FIRST = c.Step("编剧", "甲", "首段")
LAST = c.Step("编剧", "甲", "尾段")
PIN = c.Source("甲", "稿件", "r1", "v1", "首段")
SOURCE = c.Step("取材", "甲", "原文", source=PIN)


def run(requirements, available=(SOURCE,), *, denied=(), inspect_only=False, read=False, shared=False, **facts):
    ctx = material("甲", "op1")
    host = host_for(ctx)
    received = []
    steps = (FIRST, LAST, SOURCE, *(step for req in requirements for step, _ in req.options))

    def receive(step):
        received.append(step)
        return step.result_ref

    def process(state, runtime: Runtime):
        if read:
            runtime.context.read(SOURCE)
        elif inspect_only:
            runtime.context.assess(FIRST)
        else:
            runtime.context.perform(FIRST)
            runtime.context.perform(LAST)
        return state

    graph = StateGraph(dict)
    graph.add_node("process", process)
    graph.add_edge(START, "process")
    graph.add_edge("process", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"draft": "甲"},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    submission = replace(host.submissions["request1"], steps=steps)
    catalog = {s.source: c.Material(s.source, lambda: pytest.fail("不得读取正文")) for s in available}
    needs = {SOURCE if read else FIRST: requirements}
    if shared:
        needs[LAST] = requirements
    host = replace(host, submissions={"request1": submission}, requirements=needs, **facts,
                   authorized=frozenset(steps).difference(denied), resolve=catalog.get,
                   actions={s: c.Action("read", receive) for s in (FIRST, LAST)},
                   refresh=lambda _: c.Facts(host.eligibility, host.basis))
    result = c.execute(flow, ctx, POLICY, host, request_id="request1")
    assert result.operation.total.settled == {"requests": 1}
    assert result.receipts == tuple(s.result_ref for s in received)
    return result, received


def test_shared_choice_requires_effective_answer_and_valid_source():
    other = replace(SOURCE, result_ref="手稿", source=replace(PIN, owner="手稿"))
    req = c.Requirement("原文", ((SOURCE, 1), (other, 1)), decision="版本")
    gap = c.Gap("选版本", "两版", "甲", "作者", ("原文", "手稿"), release="确认")
    answer = c.Answer("decision", "版本", "v1", "两版", "手稿", True)
    for response in (None, replace(answer, basis="旧版"), answer):
        result, received = run((req,), (SOURCE, other), shared=True, gaps={"版本": gap},
                               answers={"版本": response} if response else {})
        if response == answer:
            assert received == [FIRST, LAST] and not result.todos
            assert [d.selected for d in result.dependencies] == [other, other]
        else:
            assert not received and result.todos[0].consumers == {FIRST, LAST}
            assert all(d.choices == {SOURCE, other} for d in result.dependencies)
    result, received = run((req,), shared=True, gaps={"版本": gap}, answers={"版本": answer})
    assert not received and all(d.status == "missing" for d in result.dependencies)


def test_dispositions():
    result, received = run((c.Requirement("原文", ((SOURCE, 1),)),
                            c.Requirement("旁白", skip="无旁白"),
                            c.Requirement("注释", provider="编剧"),
                            c.Requirement("指代", waiting_for="作者确认人物")), inspect_only=True)
    assert not received
    assert [(d.consumer, d.name, d.status, d.reason) for d in result.dependencies] == [
        (FIRST, "原文", "satisfied", "source_verified"), (FIRST, "旁白", "unneeded", "无旁白"),
        (FIRST, "注释", "missing", "编剧"), (FIRST, "指代", "waiting", "作者确认人物")]
    assert result.dependencies[0].selected == SOURCE
    assert result.decision.reason != "goal_met"


@pytest.mark.parametrize("fallback", ["", "仅核对文字"])
def test_only_declared_fallback_allows_consumer(fallback):
    result, received = run((c.Requirement("注释", provider="编剧", fallback=fallback),))
    assert received == ([FIRST, LAST] if fallback else [LAST])
    assert result.dependencies[0].reason == (fallback or "编剧")
    assert (result.decision.reason == "goal_met") == bool(fallback)


@pytest.mark.parametrize("reverse", [True, False])
@pytest.mark.parametrize("priority", [1, 2])
def test_business_priority_or_creator_choice(reverse, priority):
    other = replace(SOURCE, source=replace(PIN, owner="手稿"))
    options = ((SOURCE, 1), (other, priority))
    result, received = run((c.Requirement("原文", options[::-1] if reverse else options),),
                           (SOURCE, other))
    dep, = result.dependencies
    if priority == 1:
        assert received == [LAST]
        assert dep.status == "waiting" and dep.selected is None
        assert set(dep.choices) == {SOURCE, other}
        assert result.todos[0].consumers == {FIRST}
    else:
        assert received == [FIRST, LAST]
        assert dep.selected == SOURCE


@pytest.mark.parametrize("mode,reason", [
    ("available", None), ("missing", "source_missing"), ("denied", "unauthorized_step"),
    ("formal", "purpose_mismatch"),
])
def test_check_existing_without_starting_work(mode, reason):
    step = replace(SOURCE, purpose="formal") if mode == "formal" else SOURCE
    result, received = run((c.Requirement("原文", ((step, 1),), provider="编剧"),),
                           () if mode == "missing" else (SOURCE,),
                           denied=(step,) if mode == "denied" else (), inspect_only=True)
    assert not received and not result.tasks and not result.blocked
    dep, = result.dependencies
    if reason:
        assert dep.status == "missing" and dep.rejected == ((step, reason),)
        assert result.decision.reason != "goal_met"
    else:
        assert dep.selected == SOURCE and result.decision.reason == "goal_met"


def test_required_approval_blocks_body_load():
    result, received = run((c.Requirement("访问", waiting_for="作者确认"),), read=True)
    assert not received and not result.uses
    assert result.dependencies[0].status == "waiting"


def test_generated_choice_uses_pinned_sources_even_after_reordering():
    other = replace(SOURCE, source=replace(PIN, owner="手稿"))
    options = ((SOURCE, 1), (other, 1))
    result, _ = run((c.Requirement("原文", options),), (SOURCE, other), shared=True)
    todo, = result.todos
    assert todo.consumers == {FIRST, LAST}
    choice, = (label for label in todo.gap.options if "手稿" in label)
    answer = c.Answer("decision", todo.key, "v1", todo.gap.evidence, choice, True)
    result, received = run((c.Requirement("原文", options[::-1]),), (SOURCE, other),
                           shared=True, answers={todo.key: answer})
    assert received == [FIRST, LAST] and not result.todos
    assert [d.selected for d in result.dependencies] == [other, other]
    result, received = run((c.Requirement("原文", options),), shared=True, answers={todo.key: answer})
    assert not received and all(d.status == "missing" for d in result.dependencies)


@pytest.mark.parametrize("lower_available", [True, False])
def test_lost_choice_group_cannot_silently_downgrade(lower_available):
    other = replace(SOURCE, source=replace(PIN, owner="手稿"))
    lower = replace(SOURCE, source=replace(PIN, owner="摘录"))
    req = c.Requirement("原文", ((SOURCE, 1), (other, 1), (lower, 2)), fallback="略过")
    result, _ = run((req,), (SOURCE, other, lower), shared=True)
    todo, = result.todos
    answer = c.Answer("decision", todo.key, "v1", todo.gap.evidence, todo.gap.options[0], True)
    available = (lower,) if lower_available else ()
    result, received = run((req,), available, shared=True, answers={todo.key: answer})
    assert not received
    assert [d.status for d in result.dependencies] == ["missing", "missing"]
    _, received = run((req,), available, shared=True)
    assert received == [FIRST, LAST]


def test_explicit_choice_in_next_group_survives_empty_first_group():
    lower = replace(SOURCE, result_ref="摘录", source=replace(PIN, owner="摘录"))
    req = c.Requirement("原文", ((SOURCE, 1), (lower, 2)), decision="版本")
    gap = c.Gap("选版本", "两版", "甲", "作者", ("原文", "摘录"), release="确认")
    answer = c.Answer("decision", "版本", "v1", "两版", "摘录", True)
    result, received = run((req,), (lower,), gaps={"版本": gap}, answers={"版本": answer})
    assert received == [FIRST, LAST]
    assert result.dependencies[0].selected == lower
