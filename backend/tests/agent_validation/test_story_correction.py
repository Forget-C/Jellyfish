"""T01、T03、T15 在预置依据下的定向修正，不计作 F637 补查。"""
import json

import pytest
from .controlled import analyze
from .handover import inputs
from .story_handover import story_candidate
from .test_owner_correction import call, feedback


def transfer():
    body = story_candidate()
    event = body['classifications'][1]['events'][0]
    owner = event['participants'].pop()
    event['relations'].extend([
        dict(subject='lin', kind='holds', target='item', status='结束'),
        dict(subject='jiu', kind='holds', target='item', status='成立'),
    ])
    return body, owner


def edit(request, participant, **options):
    receipt = feedback(request, 'submit_events')
    issue, = receipt['issues']
    assert issue['position'] == [1, 0, 0] and issue['source'] == [8, 22]
    assert issue['link'] == dict(subject='eng', kind='owns', target='item', status='成立')
    assert issue['reasons'] == {'subject': '本事件缺少参与者'}
    assert issue['allowed'] == ['关系', '有依据的事件角色']
    assert receipt['events'][1]['excerpt'] == '林渡把工程师的眼镜递给阿旧。'
    ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'event'])
    return call('edit_event', request='owner', ref=ref, add='participants', value=participant, **options)


def correct_story(change=None, extra=(), basis=None):
    body, owner = transfer()
    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'),
              (lambda req: edit(req, dict(owner, **(change or {}))), 'tool_calls'), *extra]
    return analyze(basis or inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                   variant='C', candidate_requests=8, rounds=rounds,
                   final_reply=lambda _: json.dumps(dict(done=True)))


def test_invented_owner():
    with correct_story(dict(name='访客')) as run:
        assert feedback(run.requests[-1], 'edit_event')['blocked'] == '参与者缺少本事件原文依据'
        assert run.after == run.before


def test_owner_cannot_become_new_receiver():
    body, owner = transfer()
    with analyze(inputs(True), {}, shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=8, delivery='tool_calls',
                 rounds=[(call('submit_events', request='first', body=body), 'tool_calls')],
                 final_reply=lambda req: edit(req, dict(owner, role='接收方'))) as run:
        result = run.result['result']
        assert result['correction_stop'] == '补充拥有关系不能新增动作职责'
        assert result['pending_relations'] == [[1, 0, 0]]
        assert result['events'] == run.after['understanding']['events']
        assert result['events'][1]['relations'] == body['classifications'][1]['events'][0]['relations'][1:]


def check_repaired(run):
    first = feedback(run.requests[1], 'submit_events')
    repaired = feedback(run.requests[2], 'edit_event')
    assert not first['complete'] and repaired['complete']
    assert repaired['stage']['resolved_relations'] == [[1, 0, 0]]
    assert repaired['stage']['retained_relations'] == [[1, 0, 1], [1, 0, 2]]
    assert not repaired['stage']['lost_relations']
    result = run.result['result']
    assert result['budget']['task']['used']['corrections'] == 1
    assert result['applied'] and result['goal']['complete']
    assert result['events'] == run.after['understanding']['events']
    for i in (0, 2, 3):
        assert first['events'][i] == repaired['events'][i]
        assert result['events'][i]['action'] == first['events'][i]['action']
    body, owner = transfer()
    event = body['classifications'][1]['events'][0]
    assert result['events'][1]['relations'] == event['relations']
    assert result['events'][1]['participants'] == [*event['participants'], owner]


def test_repair():
    with correct_story() as run:
        check_repaired(run)


@pytest.mark.parametrize('path,change,reason', [
    ([1, 0, 'participants', 1], dict(value=dict(ref='jiu', name='工程师', kind='person', role='接收方')),
     '超出未决关系修正范围'),
    ([1, 0, 'relations', 1], dict(value=dict(subject='lin', kind='holds', target='item', status='成立')),
     'holds不在本次修正范围'),
    ([1, 0, 'relations', 0], {}, '未决关系不可直接删除'),
    ([0, 0, 'event'], dict(add='participants', value=dict(name='工程师', role='接收方')),
     '超出未决关系修正范围'),
])
def test_protected_after_repair(path, change, reason):
    def regress(request):
        receipt = feedback(request, 'edit_event')
        assert receipt['complete']
        ref = next(k for k, v in receipt['refs'].items() if v == path)
        return call('edit_event', request='regress', ref=ref, **change)

    with correct_story(extra=[(regress, 'tool_calls')]) as run:
        assert feedback(run.requests[-1], 'edit_event') == {'stop': reason}
        check_repaired(run)


def test_selection_feedback():
    basis = inputs(True)
    basis.authorized = [[0, len(basis.raw_text)]]
    basis.raw_text += '隔壁封存了蓝色钥匙。'
    with correct_story(basis=basis) as run:
        assert '蓝色钥匙' in run.before['raw_text']
        assert '蓝色钥匙' not in json.dumps(run.requests, ensure_ascii=False)
        check_repaired(run)


def test_cannot_relabel_missing_owner():
    body, _ = transfer()

    def replace(request):
        receipt = feedback(request, 'submit_events')
        ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'relations', 0])
        return call('edit_event', request='replace', ref=ref,
                    value=dict(subject='eng', kind='keeps', target='item', status='成立'))

    with analyze(inputs(True), {}, shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=8, delivery='tool_calls',
                 rounds=[(call('submit_events', request='first', body=body), 'tool_calls')],
                 final_reply=replace) as run:
        result = run.result['result']
        assert result['correction_stop'] == 'keeps变更缺少复核依据'
        assert result['pending_relations'] == [[1, 0, 0]]
