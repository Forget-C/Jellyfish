import json

import pytest

from app.services.chapters.event_review import EventReview

from app.services.directing.errors import DirectingOutputError

from .handover import candidate, inputs, validate
from .structure import compound, endpoint
from .test_handover import assert_handover


def test_owner_missing():
    basis = inputs(True)
    data = candidate()
    data['classifications'][1]['events'][0]['participants'].pop()
    with pytest.raises(DirectingOutputError):
        validate(basis, json.dumps(data))
    print('S02a 整份拒绝。S02b 任务内进度如下')
    report = EventReview(basis, data).report()
    print(report)
    assert not report.complete
    assert [p.name for p in report.verified.events[1].participants] == ['林渡', '阿旧', '眼镜']
    assert [r.status for r in report.verified.events[1].relations] == ['结束', '成立']
    issue, = report.issues
    assert issue.position == (1, 0, 2)
    assert issue.link['target'] == '工程师'
    assert issue.reasons == {'target': '本事件缺少参与者'}
    assert issue.source == (8, 22)
    assert issue.allowed == ('关系', '有依据的事件角色')


@pytest.mark.parametrize('change,expected', [
    ('source', [(1, 0, {'subject': '本事件缺少参与者'})]),
    ('target', [(1, 0, {'target': '本事件缺少参与者'})]),
    ('both', [(1, 0, {'subject': '本事件缺少参与者', 'target': '本事件缺少参与者'})]),
    ('duplicate', [(1, 0, {'subject': '同名歧义'})]),
    ('self', [(1, 0, {'subject': '自指', 'target': '自指'})]),
    ('other_event', [(3, 0, {'target': '本事件缺少参与者'})]),
    ('multiple', [(1, 0, {'subject': '本事件缺少参与者'}), (1, 1, {'target': '本事件缺少参与者'}),
                  (1, 2, {'subject': '本事件缺少参与者', 'target': '本事件缺少参与者'}),
                  (3, 0, {'target': '本事件缺少参与者'})]),
    ('unsupported', [(1, 2, {'target': '原文未见参与者'})]),
    ('empty', [(1, 0, {'target': '端点为空'})]),
])
def test_endpoints(change, expected):
    data = compound(False) if change == 'multiple' else endpoint(change)
    event = data['classifications'][1]['events'][0]
    if change == 'unsupported':
        event['participants'][-1]['name'] = event['relations'][2]['target'] = '陌生人'
    if change == 'empty':
        event['relations'][0]['target'] = ' '
    report = EventReview(inputs(True), data).report()
    print(report)
    assert [(p.position[0], p.position[2], p.reasons) for p in report.issues] == expected
    assert sum(len(e.relations) for e in report.verified.events) == (4 if change in (
        'other_event', 'multiple') else 3) - len(expected)
    if change == 'unsupported':
        assert len(report.verified.events[1].participants) == 3


@pytest.mark.parametrize('factory', [candidate, lambda: compound(False)])
def test_incremental(factory):
    basis = inputs(True)
    whole = EventReview(basis, factory()).report()
    data = factory()
    parts = {(i, 0): p['events'][0].pop('relations')
             for i, p in enumerate(data['classifications']) if 'relations' in p['events'][0]}
    batch = EventReview(basis, data, required={key: len(value) for key, value in parts.items()})
    for key, links in parts.items():
        for link in links:
            assert batch.report().pending
            assert not batch.report().complete
            batch.submit(key, link)
    assert batch.report() == whole
    if factory is candidate:
        assert whole.complete
        assert_handover(basis, whole.verified.events)


def test_location():
    data = endpoint('both')
    data['classifications'][1]['excerpt'] = '没有这句'
    report = EventReview(inputs(), data).report()
    assert not report.complete and report.verified is None
    assert report.blocked == '事件结构或原文定位未通过，无法核实出处'
    assert report.issues[0].position == (1, 0, 0)
    assert report.issues[0].source is None
