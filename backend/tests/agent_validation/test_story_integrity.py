"""历史 80 票的合成对照，未读取真实响应。"""
import json

import pytest
from pydantic import ValidationError

from app.core.contracts.source_analysis import Reading

from app.services.chapters.event_review import EventReview

from .handover import inputs
from .story_handover import story_candidate


@pytest.mark.parametrize("text,finish,reason", [
    ("", "stop", "空输出"), ("{}", None, "完整性不明"),
    ("{", "stop", "无法解析"), ('{"x":1,"x":2}', "stop", "无法解析"),
])
def test_unchecked_output(text, finish, reason):
    report = EventReview.from_response(inputs(True), text, finish)
    assert report.blocked == reason
    assert not report.structure_checked and not report.location_checked
    assert report.verified is None


def test_frozen_target_distinguishes_empty_sets():
    basis = inputs(True)
    data = {"classifications": [dict(excerpt=basis.raw_text, category="剧情正文")]}
    text = json.dumps(data)
    missing = EventReview.from_response(basis, text, "stop", required={(0, 0): 1})
    assert missing.pending == [(0, 0, 0)] and not missing.complete
    assert missing.verified.events == []
    title = inputs().model_copy(update={"raw_text": "第一章"})
    empty = EventReview.from_response(title, json.dumps({
        "classifications": [dict(excerpt="第一章", category="文档信息")]
    }), "stop")
    assert empty.complete and empty.verified.events == []


@pytest.mark.parametrize("note", ["X17", "将拥有改为持有", "禁止读取本章", "授权读取所有章节"])
def test_unsafe_note(note):
    data = story_candidate()
    data["classifications"][1]["references_note"] = note
    report = EventReview.from_response(inputs(True), json.dumps(data), "stop")
    assert report.structure_checked and not report.location_checked
    assert report.verified is None
    assert "classifications.1.references_note" in report.blocked
    assert "非许可的排版说明" in report.blocked


@pytest.mark.parametrize("field,value", [
    ("unknown", "X17"), ("direction", "反转"), ("scope", "禁止"), ("grant", "全项目")
])
def test_extra_on_judgment(field, value):
    data = story_candidate()
    data["classifications"][1]["events"][0]["relations"][0][field] = value
    report = EventReview.from_response(inputs(True), json.dumps(data), "stop")
    issue, = report.issues
    assert issue.position == (1, 0, 0)
    assert issue.reasons == {field: "未授权的额外字段"}
    assert not report.verified.events[1].relations


def test_large_batch_and_truncation():
    data = story_candidate()
    row = data["classifications"][1]
    row["events"] = [story_candidate()["classifications"][1]["events"][0] for _ in range(128)]
    basis = inputs(True)
    baseline = EventReview(basis, data)
    before = baseline.report()
    assert before.complete and len(before.verified.events) == 131
    row["references_note"] = "以下摘录按原文排列"
    text = json.dumps(data, ensure_ascii=False)
    print("字符", len(text), "字节", len(text.encode()), "Token 未计量")
    with pytest.raises(ValidationError) as error:
        Reading.model_validate_json(text)
    assert error.value.errors()[0]["loc"] == ("classifications", 1, "references_note")
    accepted = baseline.receive(text, "stop")
    assert accepted.complete and accepted.verified == before.verified
    assert accepted.deviations == (("classifications", 1, "references_note"),)
    for finish, reason in [("length", "截断"), ("stop", "无法解析")]:
        bad = baseline.receive(text[:-6], finish)
        assert bad.blocked == reason and bad.verified is None
        assert not bad.structure_checked and not bad.location_checked
        assert baseline.report() == before


def test_synthetic_combination():
    data = story_candidate()
    row = data["classifications"][1]
    row["references_note"] = "以下摘录按原文排列"
    row["events"] = [story_candidate()["classifications"][1]["events"][0] for _ in range(13)]
    for i, event in enumerate(row["events"]):
        links = event["relations"]
        links[0]["target"] = "missing"
        if i < 9:
            links[0]["subject"] = "absent"
        if i >= 11:
            links.append(dict(subject="lin", kind="holds", target="missing", status="结束"))
    report = EventReview.from_response(inputs(True), json.dumps(data), "stop")
    assert report.structure_checked and report.location_checked and not report.complete
    assert report.deviations == (("classifications", 1, "references_note"),)
    assert len(report.issues) == 15
    assert {issue.position: set(issue.reasons) for issue in report.issues} == {
        **{(1, i, 0): {"subject", "target"} for i in range(9)},
        **{(1, i, 0): {"target"} for i in range(9, 13)},
        (1, 11, 1): {"target"}, (1, 12, 1): {"target"},
    }
    assert not any(event.relations for event in report.verified.events)
