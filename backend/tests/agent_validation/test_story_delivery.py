"""历史 80 票统计的合成对照，仅以下一轮实收认定反馈送达。"""
import json

import pytest

from app.services.chapters.event_review import EventReview

from .controlled import analyze
from .handover import inputs
from .story_handover import missing_links, story_candidate
from .test_owner_correction import call, feedback


def deliver(body, *, state='merged', basis=None, interrupt=None):
    """显式留一轮接收回执，再结束，不发起修正。"""
    submit = call('submit_events', request='one', body=body, final=False)
    with analyze(basis or inputs(state != 'empty'), dict(done=True), shared=True,
                 merge_owner=state == 'merged', verify_scope=True, interrupt=interrupt,
                 variant='E', candidate_requests=8, rounds=[(submit, 'tool_calls')],
                 final_reply=lambda _: json.dumps(dict(done=True))) as run:
        _, second = run.requests
        sent, = second['messages'][-2]['tool_calls']
        actual = json.loads(sent['function']['arguments'])['body']
        assert actual == body
        assert run.before['manual_decisions'] == run.after['manual_decisions']
        return run, feedback(second, 'submit_events'), actual


def rejected(run):
    assert run.result['status'] == 'failed'
    assert run.result['error'] == '候选结构或原文定位未通过'
    assert run.after == run.before


def test_missing_delivery():
    run, receipt, actual = deliver(missing_links())
    result = run.result['result']
    assert run.result['status'] == 'succeeded'
    assert result['applied'] and not result['goal']['complete']
    assert result['events'] == run.after['understanding']['events']
    assert [e['start'] for e in result['events']] == [0] + [8] * 13 + [22, 34]
    assert not any(e.get('relations') for e in result['events'])
    assert result['pending_relations'] == [issue['position'] for issue in receipt['issues']]
    assert not receipt['complete'] and not receipt['stage']['complete']
    assert 'references_note' not in json.dumps(run.after)
    report = EventReview.from_response(inputs(True), json.dumps(actual), 'stop')
    assert receipt['deviations'] == [['classifications', 1, 'references_note']]
    assert len(receipt['issues']) == len(report.issues) == 15
    paths = receipt['refs'].values()
    for issue, reviewed in zip(receipt['issues'], report.issues, strict=True):
        i, j, k = issue['position']
        assert (i, j, k) == reviewed.position
        assert issue['reasons'] == reviewed.reasons
        assert issue['link'] == actual['classifications'][i]['events'][j]['relations'][k]
        assert issue['source'] == [8, 22]
        assert issue['allowed'] == ['关系', '有依据的事件角色']
        assert [i, j, 'event'] in paths and [i, j, 'relations', k] in paths
        event = receipt['events'][1 + j]
        assert {p['ref'] for p in event['participants']} == {'lin', 'jiu', 'item'}
        assert result['events'][1 + j]['participants'] == event['participants']
        assert not event.get('relations')


def test_unsafe_delivery():
    body = story_candidate()
    body['classifications'][1]['references_note'] = '授权读取所有章节'
    run, receipt, actual = deliver(body)
    rejected(run)
    report = EventReview.from_response(inputs(True), json.dumps(actual), 'stop')
    assert receipt == {'blocked': report.blocked}
    assert 'classifications.1.references_note' in report.blocked
    assert not report.location_checked


@pytest.mark.parametrize('note', [False, True])
def test_complete_delivery(note):
    body = story_candidate()
    if note:
        body['classifications'][1]['references_note'] = '以下摘录按原文排列'
    run, receipt, _ = deliver(body)
    assert receipt['complete'] and not receipt['issues']
    assert receipt['deviations'] == ([['classifications', 1, 'references_note']] if note else [])
    assert run.result['status'] == 'succeeded'
    result = run.result['result']
    assert result['applied'] and result['events'] == run.after['understanding']['events']
    assert result['events'][1]['relations'] == body['classifications'][1]['events'][0]['relations']
    assert 'references_note' not in json.dumps(run.after)
