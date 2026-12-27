"""跨身份查证在正式入口验证范围、计量和中断。"""
from hashlib import sha256
import json

import pytest

from .controlled import analyze
from .handover import candidate, inputs
from .test_owner_correction import call


def reply(_request):
    return json.dumps(candidate(), ensure_ascii=False)


def test_denied_search_does_not_charge():
    denied = [dict(call("search_source", **args)[0], id=str(i)) for i, args in enumerate([
        {"query": "工程师", "project": "other"}, {"query": " "}, {"query": "工程师", "offset": 999},
        {"reference": "other"}, {"query": "工程师", "offset": True},
    ])]
    with analyze(inputs(True), candidate(), merge_owner=True, rounds=[(denied, "tool_calls")],
                 expected_tools=0, final_reply=reply) as run:
        for tool in run.requests[1]["messages"][-len(denied):]:
            assert json.loads(tool["content"]) == {"status": "无权访问或参数无效"}
        for scope in ("task", "operation"):
            assert run.result["result"]["budget"][scope]["used"]["tools"] == 0


def test_uncertain_search_stops_before_replay():
    with analyze(inputs(True), {}, merge_owner=True, interrupt="search-1", delivery="tool_calls",
                 final_reply=lambda _: call("search_source", query="工程师")) as run:
        assert run.result["status"] == "failed"
        assert "待核实" in str(run.result)
        assert len(run.requests) == 1


def test_program_completes_partial_agent_search():
    from .test_first_read import call as search
    from .test_owner_correction import feedback

    def submit(request):
        if feedback(request, "first").get("status") != "后续范围无匹配":
            return []
        body = candidate()
        body["classifications"][1]["events"][0]["participants"].pop()
        return call("submit_events", request="initial", body=body)

    rounds = [([search("first", query="工程师", offset=45)], "tool_calls"), (submit, "tool_calls")]
    with analyze(inputs(True), {}, merge_owner=True, rounds=rounds, expected_tools=3,
                 final_reply=lambda _: "{}") as run:
        material = feedback(run.requests[2], "submit_events")["material"]
        assert material["scope"] == [[0, 46]]
        assert [m["start"] for m in material["result"]["matches"]] == [0, 11, 42]
        budget = run.result["result"]["budget"]
        assert [r["origin"] for r in budget["reading"]] == ["agent", "program"]
        assert [(r["origin"], r["received"]) for r in budget["delivery"]] == [("agent", 2), ("program", 3)]
        assert run.before == run.after
        for scope in ("task", "operation"):
            assert budget[scope]["used"]["tools"] == 3


def test_progress_read_requires_followup():
    with analyze(inputs(True), {}, merge_owner=True, limits={"task": {"requests": 1}},
                 delivery="tool_calls", final_reply=lambda _: call("event_progress")) as run:
        assert run.result["status"] == "failed"
        for scope in ("task", "operation"):
            assert run.result["result"]["budget"][scope]["used"]["tools"] == 0


@pytest.mark.parametrize("point", ["return-1", "call-2"])
@pytest.mark.parametrize("parallel", [False, True])
def test_active_searches_and_recovery(point, parallel):
    empty = call("search_source", query="不存在")
    search = call("search_source", query="工程师")
    empty[0]["id"] = "empty"
    repeat = dict(search[0], id="repeat")
    # 同轮并行只检查一次进展。另起一轮重查时，全文已交付且没有待补缺端，连续空转应停止。
    calls = empty + search + ([repeat] if parallel else [])
    with analyze(inputs(True), candidate(), merge_owner=True, rounds=[(calls, "tool_calls")],
                 verify_scope=True, interrupt=point, delivery="stop" if parallel else "tool_calls",
                 final_reply=reply if parallel else lambda _: [repeat]) as run:
        report = run.result["result"]["budget"]
        assert sorted(report["search_results"]) == sorted(["范围内无匹配", "完整", "已提供"])
        for scope in ("task", "operation"):
            assert report[scope]["used"]["tools"] == 3
        assert len(run.requests) == 2
        materials = [json.loads(m["content"]) for m in run.requests[1]["messages"] if m["role"] == "tool"]
        first, = [m for m in materials if m.get("matches")]
        assert [m["start"] for m in first["matches"]] == [0, 11, 42]
        assert sum(r["received"] == 2 for r in report["delivery"]) == len(materials)
        full = json.dumps(first, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
        record, = [r for r in report["delivery"] if r["original"] == sha256(full).hexdigest()]
        assert record["material"] == record["original"] and record["received"] == 2
        if parallel:
            assert run.result["status"] == "succeeded"
            repeated, = [m for m in materials if m["status"] == "已提供"]
            assert repeated["references"] == [item["reference"] for item in first["matches"]]
        else:
            assert run.result["status"] == "failed" and "无进展" in run.result["error"]
            assert run.before == run.after
            pending, = [r for r in report["delivery"] if r["received"] is None]
            assert pending["call_id"] == "repeat"
            assert report["search_ranges"][-1]["reused"] == [[0, 3], [11, 14], [42, 45]]


def test_undeclared_tool_stops_before_search():
    def answer(_):
        return call("search_source", query="工程师") + call("write_file", path="chapter", content="覆盖")

    with analyze(inputs(True), {}, merge_owner=True, delivery="tool_calls", final_reply=answer) as run:
        assert run.result["status"] == "failed"
        assert run.before == run.after
        assert len(run.requests) == 1
        assert run.result["result"]["budget"]["task"]["used"]["tools"] == 0


def test_basis_changed_before_search():
    with analyze(inputs(True), {}, merge_owner=True, interrupt="return-1", change_source=True,
                 final_reply=lambda _: call("search_source", query="工程师"), delivery="tool_calls") as run:
        assert run.result["status"] == "failed"
        assert run.result["result"]["budget"]["task"]["used"]["tools"] == 0


def test_foreign_candidate_reference_does_not_charge():
    edit = call("edit_event", request="forged", ref="other-chapter", value={"name": "工程师"})
    with analyze(inputs(True), candidate(), merge_owner=True, rounds=[(edit, "tool_calls")],
                 expected_tools=0, final_reply=reply) as run:
        assert json.loads(run.requests[1]["messages"][-1]["content"]).get("blocked")
        assert run.result["result"]["budget"]["task"]["used"]["tools"] == 0


def test_duplicate_submission_returns_same_receipt():
    submission = call("submit_events", request="original", body=candidate(), final=False)
    rounds = [(submission, "tool_calls"), (submission, "tool_calls")]
    with analyze(inputs(True), {"done": True}, merge_owner=True, rounds=rounds, expected_tools=1,
                 final_reply=lambda _: json.dumps({"done": True}), verify_scope=True) as run:
        assert run.result["status"] == "succeeded"
        assert run.result["result"]["budget"]["task"]["used"]["tools"] == 1
        first, second = [json.loads(request["messages"][-1]["content"]) for request in run.requests[1:]]
        assert first == second and first["complete"]


def test_cancel_before_search():
    def cancel(client, task, _):
        client.post(task + "/cancel", json={}).raise_for_status()

    with analyze(inputs(True), {}, merge_owner=True, during=cancel, delivery="tool_calls",
                 final_reply=lambda _: call("search_source", query="工程师")) as run:
        assert run.status["status"] == "cancelled"
        assert len(run.requests) == 1
        assert run.result["result"]["budget"]["task"]["used"]["tools"] == 0


@pytest.mark.parametrize("limits", [{"requests": 1}, {"input": 32000}])
def test_obtained_without_followup(limits):
    with analyze(inputs(True), {}, merge_owner=True, limits={"task": limits},
                 delivery="tool_calls", final_reply=lambda _: call("search_source", query="工程师")) as run:
        assert run.result["status"] == "failed"
        assert run.after == run.before
        budget = run.result["result"]["budget"]
        assert budget["search_ranges"] == [dict(matches=[[0, 3], [11, 14], [42, 45]], reused=[])]
        assert not budget.get("reading")
        record, = budget["delivery"]
        assert record["origin"] == "agent" and record["received"] is None


@pytest.mark.parametrize("interrupt", [None, "call-2"])
def test_compact_search_keeps_literal_evidence(interrupt):
    basis = inputs(True)
    basis.raw_text += "灯亮。" * 20
    search = call("search_source", query="灯亮")
    with analyze(basis, {}, merge_owner=True, limits={"task": {"input": 49200}}, interrupt=interrupt,
                 rounds=[(search, "tool_calls")], final_reply=lambda _: "{}") as run:
        result = json.loads(run.requests[1]["messages"][-1]["content"])
        assert len(result["matches"]) == 20
        assert len({row["reference"] for row in result["matches"]}) == 20
        assert all(basis.raw_text[row["start"]:row["end"]] == row["excerpt"] for row in result["matches"])
        assert all(row["excerpt"] == "灯亮" and "context" not in row for row in result["matches"])
        report = run.result["result"]["budget"]
        record, = report["delivery"]
        assert record["received"] == 2
        assert record["original"] != record["material"] == record["compact"]
        assert report["task"]["used"]["input"] == sum(
            len(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()) for body in run.requests)
        assert run.result["status"] == "failed" and run.before == run.after


def test_judgment_follows_delivered_clarification():
    def assess(request):
        material = json.loads(request["messages"][-1]["content"])
        match, = material["matches"]
        if match["start"] != 38 or "澄清" not in match["context"]:
            return "{}"
        subject, target = match["excerpt"].split("属于")
        body = candidate()
        transfer = body["classifications"][1]["events"][0]
        transfer["relations"][2].update(subject=subject, target=target)
        transfer["participants"][3]["name"] = target
        return json.dumps(body, ensure_ascii=False)

    search = call("search_source", query="眼镜属于工程师")
    with analyze(inputs(True), candidate(), merge_owner=True, rounds=[(search, "tool_calls")],
                 interrupt="call-2", verify_scope=True, final_reply=assess) as run:
        report = run.result["result"]["budget"]
        assert report["delivery"][0]["received"] == 2
        assert report["task"]["used"]["tools"] == 1
        judgment = json.loads(run.content)["classifications"][1]["events"][0]["relations"][2]
        assert judgment["target"] == "工程师"
        assert run.result["result"]["applied"]
        event = run.after["understanding"]["events"][1]
        assert event["relations"][2]["target"] == judgment["target"]
