"""同名人物只核对指定稿件片段，不读取全文，不采用或外发。"""

from dataclasses import dataclass, replace
from operator import add
from threading import Event
from typing import Annotated, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import Send

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers
from tests.standard_workflows.test_carriers import POLICY, host_for, material

FIRST = carriers.Source("甲", "稿", "r1", "v1", "首段")
LAST = replace(FIRST, location="尾段")
OTHER = replace(FIRST, object_ref="乙")
NEW = replace(FIRST, revision="r2")
FULL = replace(FIRST, location="全文")
TEXT = {FIRST: "小明走", LAST: "小明跑", OTHER: "小明坐", NEW: "小明停", FULL: "全文"}


def test_dispatch_only_reads_requested_paragraphs():
    received, kept = [], []
    drafts = {}
    flow = paragraph_flow(received, kept, drafts)
    for expected in [{FIRST: "走"}, {FIRST: "走", LAST: "跑", OTHER: "坐"}]:
        received.clear()
        kept.clear()
        result = execute(flow, drafts, tuple(expected))
        assert set(result.reused) == set(expected)
        assert len(result.reused) == len(expected)
        assert set(received) == {(pin, TEXT[pin]) for pin in expected}
        assert len(received) == len(expected)
        assert kept == list(expected.items())
        assert result.decision.outcome.goal_met


def execute(flow, drafts, pins):
    scope = frozenset(pin.object_ref for pin in pins)
    seed = material("甲", "op1")
    ctx = replace(seed, scope=scope, authorized_scope=scope)
    host = host_for(seed)
    key = ae.operation_key(ctx, "首次")
    steps = tuple(carriers.Step("读取", pin.object_ref, str(i), source=pin)
                  for i, pin in enumerate(pins))
    submission = replace(host.submissions["request1"], steps=steps, key=key)
    drafts[ctx.carrier_id] = submission
    host = replace(host, submissions={"request1": submission}, authorized=frozenset(steps),
                   operations={"op1": replace(host.operations["op1"], key=key)},
                   eligibility=replace(host.eligibility, scope=scope),
                   refresh=lambda step: carriers.Facts(replace(
                       host.eligibility, scope=frozenset({step.object_ref})), host.basis),
                   resolve=lambda pin: carriers.Material(pin, lambda: TEXT[pin]))
    return carriers.execute(flow, ctx, POLICY, host, request_id="request1")


@dataclass(frozen=True)
class Reply:
    execution: str
    pin: carriers.Source
    verb: str


class Draft(TypedDict):
    context: ae.ExecutionContext
    execution: str
    steps: tuple[carriers.Step, ...]
    replies: Annotated[tuple[Reply, ...], add]
    feedback: ae.ExecutionFeedback


def paragraph_flow(received, kept, drafts, *, order=(), deliver=lambda reply: (reply,), rejected=None,
                   coordinate=None):
    rejected = [] if rejected is None else rejected

    def route(state, runtime: Runtime):
        gates = {pin: Event() for pin in order}
        previous = dict(zip(order[1:], order))
        packets = []
        for step in state["steps"]:
            pin = step.source
            packets.append(Send("extract", (pin, runtime.context.read(step), state["execution"],
                                            gates.get(previous.get(pin)), gates.get(pin))))
        # 同时改变 Send 顺序，避免 reducer 按发送顺序汇总时掩盖位置误配。
        return packets[::-1] if order and order[0] != state["steps"][0].source else packets

    def extract(packet):
        pin, text, execution, wait, release = packet
        if wait:
            assert wait.wait(5)
        received.append((pin, text))
        replies = deliver(Reply(execution, pin, text[-1]))
        if release:
            release.set()
        return {"replies": replies}

    def review(state):
        ctx = state["context"]
        pins = tuple(step.source for step in state["steps"])
        valid = {}
        invalid = set()
        for reply in state["replies"]:
            if reply.execution != state["execution"]:
                rejected.append((reply.pin, "其他执行"))
            elif reply.pin not in pins:
                rejected.append((reply.pin, "范围外"))
            elif not reply.verb:
                invalid.add(reply.pin)
                rejected.append((reply.pin, "无效"))
            else:
                valid[reply.pin] = reply.verb
        if coordinate:
            assert valid.keys() == set(pins), "修改协调样本要求全部来源均有效"
            return {"feedback": coordinate(ctx, valid)}
        gaps = []
        for pin in pins:
            if pin in valid:
                kept.append((pin, valid[pin]))
                continue
            if pin not in invalid:
                rejected.append((pin, "缺失"))
            reason = "无效" if pin in invalid else "缺失"
            gaps.append(ae.GoalGap(pin.object_ref, f"{pin.revision}/{pin.location} {reason}",
                                   ctx.basis, "复核"))
        completed = ctx.scope - {pin.object_ref for pin in pins if pin not in valid}
        return {"feedback": ae.ExecutionFeedback(completed, deliverable=completed, gaps=tuple(gaps))}

    def prepare(ctx):
        submission = drafts[ctx.carrier_id]
        return {"context": ctx, "execution": submission.execution_id, "steps": submission.steps}

    graph = StateGraph(Draft)
    graph.add_node("extract", extract)
    graph.add_node("review", review)
    graph.add_conditional_edges(START, route, ["extract"])
    graph.add_edge("extract", "review")
    graph.add_edge("review", END)
    return assemble("script.check", "核对材料", graph,
                    prepare=prepare,
                    feedback=lambda state: state["feedback"])


def test_reversed_completion_preserves_each_revision_and_position():
    expected = [(FIRST, "走"), (LAST, "跑"), (OTHER, "坐"), (NEW, "停")]
    pins = (FIRST, LAST, OTHER, NEW)
    for order in (pins, pins[::-1]):
        received, kept = [], []
        drafts = {}
        result = execute(paragraph_flow(received, kept, drafts, order=order), drafts, pins)
        assert received == [(pin, TEXT[pin]) for pin in order]
        assert kept == expected
        assert result.decision.outcome.completed == {"甲", "乙"}
        assert result.operation.total == ae.BudgetLayer({"requests": 3}, {"requests": 1})
        assert result.receipts == result.tasks == ()


def test_duplicate_missing_invalid_and_foreign_replies_are_distinct():
    pins = (FIRST, LAST, OTHER, NEW)
    expected = [(FIRST, "走"), (OTHER, "坐")]

    def deliver(reply):
        if reply.pin == FIRST:
            return (reply, reply, replace(reply, execution="旧执行", verb="改"),
                    replace(reply, pin=FULL, verb="改"))
        if reply.pin == LAST:
            return ()
        if reply.pin == NEW:
            return (replace(reply, verb=""),)
        return (reply,)

    for order in (pins, pins[::-1]):
        received, kept, rejected = [], [], []
        drafts = {}
        flow = paragraph_flow(received, kept, drafts, order=order,
                              deliver=deliver, rejected=rejected)
        result = execute(flow, drafts, pins)
        assert received == [(pin, TEXT[pin]) for pin in order]
        assert kept == expected
        assert set(rejected) == {(FIRST, "其他执行"), (FULL, "范围外"), (NEW, "无效"), (LAST, "缺失")}
        outcome = result.decision.outcome
        assert outcome.completed == outcome.deliverable == {"乙"}
        assert outcome.feedback.gaps == (
            ae.GoalGap("甲", "r1/尾段 缺失", "v1", "复核"),
            ae.GoalGap("甲", "r2/首段 无效", "v1", "复核"),
        )
        assert outcome.pending == {"甲"}
        assert not outcome.goal_met and not outcome.adopted
        assert result.operation.total == ae.BudgetLayer({"requests": 3}, {"requests": 1})
        assert result.receipts == result.tasks == ()
