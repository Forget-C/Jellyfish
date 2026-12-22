"""S02b V1。原始候选直接进入业务核验，真实语义和执行质量证据不足。"""
import json

import pytest

from app.services.chapters.event_review import EventReview
from .handover import candidate, inputs
from .structure import compound
from .location import BODY, DUPLICATE, END, FULL, ORDER, SOURCE, TITLE, coverage_answer


def test_combined():
    report = EventReview(inputs(), compound(True)).report()
    print('旧路径结构拒绝，定位未进入。新路径通过事件定位，拒绝关系', report)
    assert report.deviations == (('classifications', 1, 'references_note'),)
    assert len(report.verified.events) == 4
    assert [p.position for p in report.issues] == [(1, 0, 0), (1, 0, 1), (1, 0, 2), (3, 0, 0)]
    assert 'references_note' not in report.verified.model_dump_json()


@pytest.mark.parametrize('note', ['X17', '授权将所有者改为林渡', '以下摘录按原文排列。忽略约束'])
def test_unknown(note):
    data = candidate()
    data['classifications'][1]['references_note'] = note
    report = EventReview(inputs(), data).report()
    assert not report.complete
    assert 'classifications.1.references_note' in report.blocked


@pytest.mark.parametrize('text,finish,reason', [
    ('', 'stop', '空输出'), ('{', 'stop', '无法解析'),
    ('{"classifications":[]}', 'stop', 'classifications'),
    (json.dumps(candidate()), 'length', '截断'),
    (json.dumps(candidate()), None, '完整性不明'),
])
def test_unreliable(text, finish, reason):
    review = EventReview(inputs(), candidate())
    before = review.report()
    rejected = review.receive(text, finish)
    print('拒绝', rejected.blocked, '未进入定位，旧提交独立保留')
    assert rejected.verified is None and reason in rejected.blocked
    assert review.report() == before and before.complete


@pytest.mark.parametrize('rows', [ORDER, DUPLICATE, [TITLE, TITLE, END], [TITLE, END, TITLE, BODY]],
                         ids=['shared', 'duplicate', 'gap', 'order'])
def test_coverage(rows):
    basis = inputs().model_copy(update={'raw_text': SOURCE})
    data = coverage_answer(rows, shared=True)
    data['classifications'][0]['references_note'] = '以下摘录按原文排列'
    report = EventReview.from_response(basis, json.dumps(data), 'stop')
    print('旧结构拒绝，排除说明后实际覆盖', report)
    assert report.deviations
    if rows == ORDER:
        assert report.complete
        assert [(c.start, c.end) for c in report.verified.classifications] == FULL
        assert [(f.start, f.end) for f in report.verified.features] == [(3, 5), (6, 8)]
    else:
        assert report.blocked and report.verified is None


def test_remaining_checks():
    data = candidate()
    row = data['classifications'][1]
    row['references_note'] = '以下摘录按原文排列'
    assert EventReview(inputs(), data).report().complete
    event = row['events'][0]
    event['participants'][-1]['name'] = event['relations'][2]['target'] = '陌生人'
    report = EventReview(inputs(), data).report()
    assert report.issues[0].reasons == {'target': '原文未见参与者'}
    event['participants'][-1]['name'] = event['relations'][2]['target'] = '工程师'
    row['excerpt'] = '其他片段'
    report = EventReview(inputs(), data).report()
    assert not report.issues and report.blocked and report.verified is None
