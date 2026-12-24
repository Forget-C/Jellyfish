"""T01、T19 相同首段，分别验证覆盖缺口和补交后缺端。"""
import json
import re
from hashlib import sha256

import pytest

from .controlled import analyze
from .test_owner_correction import call, feedback
from .test_story_release import partial
from .test_story_staged import CARE, FIRST, GAP, OWNER, PREFIX, complete, finish, initial, lookup, sample


def paired(tail, *, missing=False, cap=6):
    start = call('submit_events', request='first', body=dict(classifications=initial()))
    steps = [start, lookup]
    if missing:
        steps.extend([lambda req: partial(req)[0], repair])
    else:
        steps.append(complete)
    rounds = [(step, 'tool_calls') for step in steps]
    final = confirm if missing else finish
    delivery = 'stop'
    if cap <= len(rounds):
        rounds = rounds[:cap]
        final, delivery = rounds.pop()
    return analyze(sample(tail), dict(done=True), shared=True, staged=f'staged-{len(PREFIX)}',
                   variant='C', candidate_requests=cap, verify_scope=True, rounds=rounds,
                   final_reply=final, delivery=delivery)


def test_gap():
    first = []
    reservations = []
    for tail, name, kind in ((OWNER, '工程师', 'owns'), (CARE, '林渡', 'keeps')):
        with paired(tail) as run:
            assert len(run.requests) == 4
            check_pair(run, tail, name, kind)
            note, = run.payload['explanations']
            assert note['source_version'] == sha256((PREFIX + tail).encode()).hexdigest()
            # 预算的实际用时和余额随 Worker 启动时间变化，保留整数上限及全部工具说明。
            system, payload = run.requests[0]['messages']
            content = re.sub(r'"seconds": [0-9]+[.][0-9]+', '"seconds": elapsed', system['content'])
            content = re.sub(r'执行时间 [0-9]+/', '执行时间 elapsed/', content)
            # 两层预算各四处耗时按毫秒取整，小数位长度也进入下一轮输入字节预估。
            estimate, = re.findall(r"计划预留[^}]+?'input': ([0-9]+)", content)
            reservations.append(int(estimate))
            content = re.sub(r"(计划预留[^}]+?'input': )[0-9]+", r"\1estimated", content)
            normalized = dict(run.requests[0], messages=[dict(system, content=content), payload])
            request = json.dumps(normalized, ensure_ascii=False, sort_keys=True)
            first.append(request.replace(note['text'], 'ID').replace(note['source_version'], 'SHA'))
    assert first[0] == first[1]
    assert min(reservations) > 0 and abs(reservations[0] - reservations[1]) <= 2 * 4 * 2


def check_pair(run, tail, name, kind):
    assert run.payload['raw_text'] == PREFIX
    assert not run.before['understanding'].get('events')
    assert not any(run.payload.get(k) for k in ('prior', 'decisions', 'classifications'))
    early = str([*run.requests[:2], run.requests[2]['messages'][:-1]])
    assert all(s not in early for s in ('前者才拥有', '前者托后者', '产权未明', '后者并非物主'))
    assert feedback(run.requests[1], 'submit_events') == {'blocked': '原文定位拒绝：gap [52,75)'}
    tool, = run.requests[2]['messages'][-2]['tool_calls']
    assert tool['function']['name'] == 'search_source'
    assert json.loads(tool['function']['arguments']) == dict(query='眼镜', offset=52)
    assert lookup(run.requests[1]) and complete(run.requests[2])
    result = run.result['result']
    assert result['applied'] and result['goal']['complete']
    assert result['goal']['adopted_events'] == [[0, 11], [11, 52], [52, 75]]
    events = run.after['understanding']['events']
    assert events == result['events']
    assert [e['excerpt'] for e in events] == [FIRST, GAP, tail]
    assert {p['ref']: p['name'] for p in events[-1]['participants']} == {'actor': name, 'item': '眼镜'}
    assert [r for e in events for r in e.get('relations', [])] == [
        dict(subject='actor', kind=kind, target='item', status='成立')]


@pytest.mark.parametrize('tail,name,kind', [(OWNER, '工程师', 'owns'), (CARE, '林渡', 'keeps')])
def test_missing(tail, name, kind):
    with paired(tail, missing=True) as run:
        assert len(run.requests) == 5
        check_pair(run, tail, name, kind)
        diagnosis = feedback(run.requests[3], 'submit_events')
        repaired = feedback(run.requests[4], 'edit_event')
        assert repaired['stage']['resolved_relations'] == [[2, 0, 0]]
        assert diagnosis['events'][:2] == repaired['events'][:2]
        event = diagnosis['events'][2]
        assert event['action'] == repaired['events'][2]['action']
        tool, = run.requests[3]['messages'][-2]['tool_calls']
        sent = json.loads(tool['function']['arguments'])['body']['classifications'][-1]['events'][0]
        assert sent['participants'] == run.after['understanding']['events'][2]['participants'][:-1]
        assert run.result['result']['budget']['task']['used']['corrections'] == 1


def confirm(request):
    receipt = feedback(request, 'edit_event')
    if receipt.get('complete') and receipt['stage']['resolved_relations'] == [[2, 0, 0]]:
        return json.dumps(dict(done=True))
    return '{}'


def test_limit():
    with paired(OWNER, missing=True, cap=3) as run:
        assert len(run.requests) == 3
        assert complete(run.requests[2])
        result = run.result['result']
        assert result['pending_relations'] == [[2, 0, 0]]
        assert not result['goal']['complete']
        assert result['correction_stop'] == '剩余额度不足以复核'
        assert result['events'] == run.after['understanding']['events']
        assert not any(e.get('relations') for e in result['events'])


def test_counterfactuals():
    with paired(OWNER, missing=True) as run:
        request = run.requests[3]
        assert repair(request)
        messages = request['messages']
        late = feedback(run.requests[2], 'late')
        row, = late['matches']
        for context in (row['context'].replace(OWNER, CARE), row['context'].replace('眼镜', '钥匙'), ''):
            changed = dict(late, matches=[dict(row, context=context)])
            evidence = dict(messages[-3], content=json.dumps(changed))
            assert not repair(dict(messages=[*messages[:-3], evidence, *messages[-2:]]))
        for index in (-1, -3, -5):
            altered = messages.copy()
            altered[index] = {}
            assert not repair(dict(messages=altered))


def repair(request):
    """只允许对实收原句、上次实交和当前诊断一致的事件补端。"""
    receipt = feedback(request, 'submit_events')
    delivered = dict(messages=request['messages'][:-2])
    if len(receipt.get('issues', [])) != 1 or not complete(delivered):
        return []
    previous, actor = partial(delivered)
    sent, = request['messages'][-2]['tool_calls']
    if json.loads(sent['function']['arguments']) != json.loads(previous[0]['function']['arguments']):
        return []
    issue, = receipt['issues']
    if (issue['position'] != [2, 0, 0] or issue['source'] != [52, 75]
            or issue['reasons'] != {'subject': '本事件缺少参与者'}
            or issue['link']['subject'] != actor['ref']):
        return []
    for ref, path in receipt['refs'].items():
        if path == [2, 0, 'event']:
            return call('edit_event', request='actor', ref=ref, add='participants', value=actor)
    return []


def test_care_repair_cannot_add_hearing():
    def hearing(request):
        edit, = repair(request)
        args = json.loads(edit['function']['arguments'])
        args['value']['role'] = '听见'
        return call('edit_event', **args)

    steps = [call('submit_events', request='first', body=dict(classifications=initial())),
             lookup, lambda req: partial(req)[0]]
    with analyze(sample(CARE), {}, shared=True, staged=f'staged-{len(PREFIX)}',
                 variant='C', candidate_requests=6, verify_scope=True,
                 rounds=[(step, 'tool_calls') for step in steps],
                 final_reply=hearing, delivery='tool_calls') as run:
        result = run.result['result']
        assert result['correction_stop'] == '补充保管关系不能新增动作职责'
        assert result['pending_relations'] == [[2, 0, 0]]
        assert not result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
        before = feedback(run.requests[3], 'submit_events')['events']
        assert [event['action'] for event in result['events']] == [event['action'] for event in before]
        assert not result['events'][2]['participants']
        assert not result['events'][2].get('relations')
