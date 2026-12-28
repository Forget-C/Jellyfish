"""专项只查甲首段。跨职责问题交回业务，只有必要的顺向补充能启动。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for, material


PIN = c.Source("甲", "稿件", "r1", "v1", "首段")
READ = c.Step("查阅", "甲", "原文", source=PIN)
EXTRA = c.Step("补查", "甲", "局部依据")


def run(specialist, received, *, authorized=(READ,), steps=(READ,), **facts):
    ctx = material("甲", "op1")
    host = host_for(ctx)
    submission = replace(host.submissions["request1"], steps=steps)

    def inspect(state, runtime: Runtime):
        specialist(runtime.context)
        return state

    graph = StateGraph(dict)
    graph.add_node("inspect", inspect)
    graph.add_edge(START, "inspect")
    graph.add_edge("inspect", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"object": "甲"},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    host = replace(host, submissions={"request1": submission}, authorized=frozenset(authorized),
                   resolve=lambda pin: c.Material(pin, lambda: received.append(pin) or "他来了"),
                   refresh=lambda _: c.Facts(host.eligibility, host.basis), **facts)
    return c.execute(flow, ctx, POLICY, host, request_id="request1")


def test_specialist_reads_twice_then_returns_one_gap():
    received = []
    gap = c.Gap("指代未定", "首段的他", "甲", "创作者", ("确认人物", "保留未定"))

    def inspect(actions):
        assert actions.read(READ) == actions.read(READ) == "他来了"
        actions.report("指代")
        actions.report("指代")

    result = run(inspect, received, gaps={"指代": gap})
    assert received == [PIN, PIN]
    assert result.reused == (PIN, PIN)
    assert result.tasks == result.receipts == ()
    assert result.gaps == (gap,)
    assert result.decision.reason == "unresolved"
    assert not result.decision.outcome.goal_met
    assert result.next_actor == "创作者"


@pytest.mark.parametrize("owner", ["身份分析", "创作者", "编剧"])
def test_no_reopening_rewrite_or_expansion(owner):
    received = []
    gap = c.Gap("指代未定", "首段的他", "甲", owner, ("返回依据",))
    reopen = c.Step("重开", "甲", "身份分析")
    rewrite = c.Step("重写", "甲", "已确认结论")
    steps = (READ, reopen, rewrite)

    def inspect(actions):
        actions.report("指代")
        actions.perform(reopen)
        actions.perform(rewrite)
        actions.read(replace(READ, source=replace(PIN, location="全文")))

    result = run(inspect, received, steps=steps, authorized=steps, gaps={"指代": gap},
                 actions={reopen: c.Action("start_task", received.append),
                          rewrite: c.Action("write", received.append)})
    assert received == []
    assert result.gaps == (gap,)
    assert result.next_actor == owner
    assert result.receipts == ()


@pytest.mark.parametrize("direction,needed,available,declared,allowed,expected", [
    ("forward", True, True, True, True, [EXTRA]),
    ("upstream", True, True, True, True, []),
    ("forward", False, True, True, True, []),
    ("forward", True, False, True, True, []),
    ("forward", True, True, False, True, []),
    ("forward", True, True, True, False, []),
])
def test_supplement(direction, needed, available, declared, allowed, expected):
    received = []
    steps = (READ, EXTRA)
    action = c.Action("start_task", lambda step: received.append(step) or "补查回执",
                      supplement=lambda: c.Supplement(direction, needed, available))
    result = run(lambda actions: actions.perform(EXTRA), received, actions={EXTRA: action},
                 steps=steps if declared else (READ,), authorized=steps if allowed else (READ,))
    assert received == expected
    assert result.receipts == (("补查回执",) if expected else ())
    assert bool(result.blocked) == (not expected)


def test_reject_unapproved_tool_and_out_of_scope_gap():
    received = []
    gap = c.Gap("指代未定", "首段的他", "乙", "创作者", ("确认人物",))
    tool = replace(READ, name="全文检索")

    def inspect(actions):
        assert actions.read(tool) is None
        with pytest.raises(ValueError, match="invalid_gap"):
            actions.report("指代")
        with pytest.raises(ValueError, match="invalid_gap"):
            actions.report("未知")

    result = run(inspect, received, gaps={"指代": gap}, steps=(READ, tool))
    assert received == []
    assert result.gaps == ()
    assert result.blocked[0][1].reason == "unauthorized_step"
