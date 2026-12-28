"""H-03。两份同名稿仅长稿允许写，待办和父流程也仅属于长稿。"""

from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import fields, is_dataclass, replace
from threading import Barrier

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.core.identity import Principal
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for, material
from tests.standard_workflows.test_decisions import GAP


TEXT = {"long": "长稿" * 65536, "short": "短稿"}
WRITE = c.Step("写入", "甲", "证明")
WAIT = c.Step("选定", "甲", "季节")


@pytest.mark.parametrize("first", ["long", "short"])
def test_shared_graph(first):
    reads, writes = [], []
    flow = shared_graph(reads)
    for name in (first, "short" if first == "long" else "long"):
        ctx, host = sample(name, writes)
        result = c.execute(flow, ctx, POLICY, host, request_id="request1")
        assert reads.pop() == (name, TEXT[name], ("parent", flow.name) if name == "long" else (flow.name,))
        assert c.current_origin() is None
        assert result.submission.execution_id == name
        assert result.operation.operation_id == name
        assert result.reused == (host.submissions["request1"].steps[0].source,)
        if name == "long":
            assert result.receipts == ("saved-long",)
            assert result.todos[0].consumers == {WAIT}
        else:
            assert not result.receipts and not result.todos
            assert result.blocked[0][1].reason == "unauthorized_step"
    assert writes == ["long"] and not reads


def shared_graph(reads, gate=None):
    def check(state, runtime: Runtime):
        read, write, *later = state["steps"]
        body = runtime.context.read(read)
        if gate:
            gate.wait()
        reads.append((state["name"], body, c.current_origin().path))
        for step in (write, *later):
            runtime.context.perform(step)
        check_handoff(state)
        return state

    graph = StateGraph(dict)
    graph.add_node("check", check)
    graph.add_edge(START, "check")
    graph.add_edge("check", END)
    return assemble("script.check", "核对材料", graph, prepare=prepare,
                    feedback=lambda _: ae.ExecutionFeedback(frozenset({"甲"})))


def prepare(ctx):
    pin = c.Source("甲", ctx.operation_id, "r1", "v1", "全文")
    steps = (c.Step("读取", "甲", "正文", source=pin), WRITE)
    return {"name": ctx.operation_id, "steps": steps + ((WAIT,) if ctx.operation_id == "long" else ())}


def sample(name, writes):
    ctx = material("甲", name)
    if name == "long":
        ctx = replace(ctx, carrier="task", carrier_id="t1", claim_id="claim1")
    host = host_for(ctx, intent=name)
    steps = prepare(ctx)["steps"]
    origin = c.Origin(("parent",), host.operations[name].key, name, ctx.scope,
                      frozenset({("script.check", ctx.goal)})) if name == "long" else None
    submission = replace(host.submissions["request1"], steps=steps, execution_id=name, origin=origin)

    # 只存在于宿主接收方的合成凭据和连接替身。
    credential, connection = "token-fixture", object()

    def save(step):
        assert credential and connection
        writes.append(name)
        return "saved-" + name

    return ctx, replace(host, submissions={"request1": submission}, handoff=origin,
                        resolve=lambda pin: c.Material(pin, lambda: TEXT[pin.owner]),
                        authorized=frozenset(steps if origin else steps[:1]),
                        refresh=lambda _: c.Facts(replace(host.eligibility, edit=bool(origin)), host.basis),
                        actions={WRITE: c.Action("write", save), WAIT: c.Action("read", save)},
                        requirements={WAIT: (c.Requirement("确认", decision="季节"),)} if origin else {},
                        gaps={"季节": GAP} if origin else {})


def test_parallel_resumptions():
    writes, reads = [], []
    gate = Barrier(2, timeout=5)
    flow = shared_graph(reads, gate)
    ctx, host = sample("long", writes)
    short, other = sample("short", writes)
    with ThreadPoolExecutor(2) as pool:
        for attempt in range(3):
            future = pool.submit(c.execute, flow, short, POLICY, other, request_id="request1")
            result = c.execute(flow, ctx, POLICY, host, request_id="request1", resume=bool(attempt))
            fresh = future.result()
            assert not fresh.todos and not fresh.receipts and fresh.submission.origin is None
            assert fresh.blocked[0][1].reason == "unauthorized_step"
            assert sorted(reads) == [("long", TEXT["long"], ("parent", flow.name)),
                                     ("short", TEXT["short"], (flow.name,))]
            reads.clear()
            assert writes == ["long"]
            for record in (result, fresh, host.replays):
                check_handoff(record)
            assert result.submission.origin == host.handoff
            assert result.operation.total.settled == {"requests": 1}
            if attempt:
                assert result.todos == todos and not result.receipts
                assert result.adoptions == (saved,)
                assert result.continuation.decision.action == "continue"
            else:
                todos = result.todos
                assert len(todos) == 1 and todos[0].gap == GAP
                accepted = ae.admit(ctx, POLICY)
                point = ae.ExecutionCheckpoint(accepted, result.operation.ledger(accepted))
                saved = ae.AdoptionReceipt("long", "task", "t1", "甲", "v1", "证明", "saved-long")
                replay = c.Replay(result.submission, point, {WRITE: saved}, absent=frozenset({WAIT}))
                host = replace(host, replays={"request1": replay})

    missing = c.execute(flow, ctx, POLICY, replace(host, handoff=None), request_id="request1", resume=True)
    assert missing.decision.reason == "origin_missing" and not missing.receipts
    assert not reads and writes == ["long"]


def check_handoff(value):
    """逐字段检查合成样本，只允许只读记录、数据容器及小标量。"""
    if isinstance(value, Principal):
        check_handoff(value.model_dump())
    elif is_dataclass(value):
        assert not isinstance(value, (c.Host, c.Action, c.Facts, ae.Eligibility, c.Material))
        for field in fields(value):
            check_handoff(getattr(value, field.name))
    elif isinstance(value, Mapping):
        for pair in value.items():
            check_handoff(pair)
    elif isinstance(value, (tuple, frozenset)):
        for item in value:
            check_handoff(item)
    elif isinstance(value, str):
        assert len(value) <= 64 and "token-fixture" not in value
        assert all(body not in value for body in TEXT.values())
    else:
        assert value is None or isinstance(value, (int, float))
