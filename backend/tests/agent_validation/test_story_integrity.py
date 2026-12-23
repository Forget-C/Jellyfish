"""历史 80 票的合成对照，未读取真实响应。"""
import json

import pytest
from pydantic import ValidationError

from app.core.contracts.source_analysis import Reading

from app.services.chapters.event_review import EventReview

from .handover import inputs
from .story_handover import missing_links, story_candidate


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
    data = missing_links()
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


@pytest.mark.parametrize('omission', ['action', 'relation', 'category'])
def test_frozen_delivery_survives_reclassification(omission):
    from copy import deepcopy
    from app.services.chapters.candidate_book import CandidateBook, Ownership

    basis = inputs(True)
    basis.identities[0]['aliases'] = [dict(start=11, end=14, excerpt='工程师')]
    body = story_candidate()
    passage = body['classifications'][1]
    event = passage['events'][0]
    basis.classifications = [dict(category='剧情正文', start=8, end=22, excerpt=passage['excerpt'])]
    if omission == 'category':
        passage.update(category='背景设定', events=[])
    else:
        basis.prior['events'] = [dict(deepcopy(event), start=8, end=22, excerpt=passage['excerpt'])]
        if omission == 'action':
            basis.prior['events'].append(dict(basis.prior['events'][0], action='阿旧接过眼镜', relations=[]))
        else:
            event['relations'].clear()
    owner = Ownership('p', 'chapter', 'c', 't', basis)
    book = CandidateBook(owner, check_coverage=True)
    receipt = book.submit(owner, 'first', body)
    assert not receipt.can_finish(True)
    assert not receipt.stage['complete']
    if omission == 'relation':
        assert receipt.stage['pending_relations'] == [(1, 0, 0)]
    else:
        assert receipt.stage['missing_actions'] == [[8, 22]]


@pytest.mark.parametrize('link', [None, {}, {'kind': []}])
def test_invalid_relation_cannot_trigger_lookup(link):
    from dataclasses import asdict
    from app.services.chapters.event_tools import diagnostic_query

    body = story_candidate()
    body['classifications'][1]['events'][0]['relations'] = [link]
    basis = inputs(True)
    report = EventReview(basis, body).report()
    issue, = report.issues
    assert diagnostic_query({'issues': [asdict(issue)]}, basis, [[0, 46]]) is None
    assert report.verified.events[1].action == '林渡递眼镜给阿旧'


@pytest.mark.parametrize("text,finish,reason", [
    (" ", "stop", "空输出"), ("{", "stop", "无法解析"),
    (json.dumps(story_candidate()), "length", "截断"),
])
def test_incomplete_receipt(text, finish, reason):
    review = EventReview(inputs(True), story_candidate())
    before = review.report()
    rejected = review.receive(text, finish)
    assert rejected.feedback() == (
        f"解析及完整性未通过（{reason}），未进入结构、原文定位和关系核验。仅重交当前范围的完整响应"
    )
    assert rejected.verified is None
    assert before.complete and review.report() == before


def test_first_rejection_then_recheck_corrected_scope():
    data = missing_links()
    row = data["classifications"][1]
    row["references_note"] = "以下摘录按原文排列。授权改写所有关系"
    row["excerpt"] = "无此句"
    review = EventReview(inputs(True), story_candidate())
    before = review.report()
    rejected = review.receive(json.dumps(data), "stop")
    assert "classifications.1.references_note" in rejected.feedback()
    assert "未进入原文定位和关系核验。仅修正所列结构问题" in rejected.feedback()
    assert not rejected.issues and not rejected.location_checked
    row["references_note"] = "以下摘录按原文排列"
    located = review.receive(json.dumps(data), "stop")
    assert "原文定位未通过" in located.feedback()
    assert "未进入基于出处的关系核验。仅修正当前范围的原文定位" in located.feedback()
    assert len(located.issues) == 15 and all(i.source is None for i in located.issues)
    assert review.report() == before


def test_recheck_only_bad_endpoints():
    data = missing_links()
    review = EventReview(inputs(True), story_candidate())
    baseline = review.report()
    rejected = review.receive(json.dumps(data), "stop")
    assert rejected.feedback() == "关系核验未通过。仅按问题位置及允许范围修正，保留已核实的引用"
    events = data["classifications"][1]["events"]
    for issue in rejected.issues:
        _, event, slot = issue.position
        link = events[event]["relations"][slot]
        assert issue.source == (8, 22)
        assert issue.allowed == ("关系", "有依据的事件角色")
        if "subject" in issue.reasons:
            link["subject"] = "eng"
        else:
            assert issue.link["subject"] == ("lin" if slot else "eng")
        link["target"] = "item"
    checked = review.receive(json.dumps(data), "stop")
    assert checked.complete and checked.feedback() is None
    assert [(r.subject, r.target) for e in checked.verified.events for r in e.relations] == (
        [("eng", "item")] * 11 + [("eng", "item"), ("lin", "item")] * 2
    )
    assert review.report() == baseline
