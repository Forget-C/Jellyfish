"""分批发送的合成样本与 F637 故障对照。"""
import json

import pytest

from .controlled import analyze
from .handover import inputs, candidate, passage
from .test_first_read import call as search
from .test_owner_correction import call, feedback, finish, repair
from .test_full_path import submit, expand, verified_edit


def test_new_information():
    staged_information('')


def staged_information(variant):
    basis = inputs(True)
    gap = '雨' * 40 + '。'
    basis.raw_text = basis.raw_text[:22] + gap + '阿旧看向窗外。'
    seen = []

    def initial(request):
        seen.append(request)
        return [search('window', query='窗外')]

    def lookup(request):
        seen.append(request)
        if feedback(request, 'window')['matches'][0]['excerpt'] == '窗外':
            return [search('owner', query='眼镜')]
        return []

    def propose(request):
        rows = feedback(request, 'owner').get('matches', [])
        if not rows or '工程师的眼镜' not in rows[0]['context'] or not rows[0]['reference']:
            return []
        body = candidate()['classifications'][:2]
        body[1]['events'][0]['participants'].pop()
        body.extend([passage(gap, '下雨'), passage('阿旧看向窗外。', '阿旧看向窗外')])
        return call('submit_events', request='initial', body=dict(classifications=body))

    def submit_seen(request):
        seen.append(request)
        return propose(request)

    def correct(request):
        prior = dict(messages=request['messages'][:-2])
        if propose(prior):
            return repair(request)
        return []

    rounds = [(step, 'tool_calls') for step in (initial, lookup, submit_seen, correct)]
    if variant:
        # 增强控制下两次提交前读取触发无进展，直接请求所需材料。
        def needed(request):
            seen.append(request)
            return [search('owner', query='眼镜')]
        rounds = [(needed, 'tool_calls'), (submit_seen, 'tool_calls')]
    with analyze(basis, dict(done=True), shared=True, merge_owner=True, staged=True, candidate_requests=8,
                 variant=variant, expected_tools=3 if variant == 'F' else None,
                 delivery='tool_calls' if variant else 'stop',
                 rounds=rounds, final_reply=correct if variant else finish) as run:
        assert '工程师的眼镜' not in str(seen[:-1])
        assert '工程师的眼镜' not in str(seen[-1]['messages'][:-1])
        assert not propose(dict(messages=seen[-1]['messages'][:-1]))
        assert run.result['result']['applied']
        assert run.after['understanding']['events'][1]['participants'][-1]['name'] == '工程师'
    return run


def test_invalid_origin():
    # 已取得位置和短引用，交接上下文被替换仍不得修正。
    issue = dict(position=[1, 0, 2], source=[8, 22], reasons=dict(target='本事件缺少参与者'),
                 link=dict(subject='眼镜', target='工程师', kind='所属'))
    messages = [dict(role='system'), dict(role='user', content=json.dumps(dict(raw_text=inputs().raw_text)))]

    def append(key, **result):
        messages.extend([dict(role='assistant'), dict(role='tool', tool_call_id=key, content=json.dumps(result))])

    append('first', matches=[dict(reference='a')])
    append('submit_events', issues=[issue], refs={'event': [1, 0, 'event']})
    append('owner', status='完整', references=['a'], matches=[
        dict(start=i, end=i+3, excerpt='工程师', reference=str(i), context='眼镜属于林渡')
        for i in (0, 11)])
    assert not verified_edit(dict(messages=messages))
    valid = json.loads(messages[-1]['content'])
    for row in valid['matches']:
        row['context'] = inputs().raw_text
    messages[-1]['content'] = json.dumps(valid)
    assert verified_edit(dict(messages=messages))
    assert not verified_edit(dict(messages=messages[:-1]))
    assert finish(dict(messages=messages)) == '{}'
    for invalid in (dict(issues=[]), dict(refs={'other': [0, 0, 'event']}),
                    dict(issues=[dict(issue, link=dict(issue['link'], target='林渡'))])):
        receipt = json.loads(messages[-3]['content'])
        receipt.update(invalid)
        altered = messages.copy()
        altered[-3] = dict(messages[-3], content=json.dumps(receipt))
        assert not verified_edit(dict(messages=altered))


@pytest.mark.parametrize('fault', ['diagnosis', 'target', 'missing', 'foreign', 'context', 'review'])
def test_provider_fault_on_worker_path(fault):
    rounds = [([search('first', query='工程师', offset=40)], 'tool_calls'), (submit, 'tool_calls')]
    evaluate = expand
    if fault not in ('diagnosis', 'target'):
        rounds.append((expand, 'tool_calls'))
        evaluate = verified_edit
    if fault == 'review':
        rounds.append((verified_edit, 'tool_calls'))
        evaluate = finish
    blocked = []

    def respond(request):
        messages = request['messages']
        assert json.loads(messages[1]['content'])['raw_text'] == inputs().raw_text
        assert '工程师的眼镜递给阿旧' in json.loads(messages[3]['content'])['matches'][0]['context']
        original = evaluate(request)
        assert original and original != '{}'
        altered = messages[:-1]
        last = messages[-1]
        state = json.loads(last['content'])
        if fault == 'diagnosis':
            state['issues'] = []
        elif fault == 'target':
            state['issues'][0]['link']['target'] = '林渡'
        elif fault == 'foreign':
            # 仅保留其他事件的候选引用。
            diagnosis = json.loads(altered[-2]['content'])
            diagnosis['refs'] = {k: v for k, v in diagnosis['refs'].items() if v[0] != 1}
            assert [0, 0, 'event'] in diagnosis['refs'].values()
            altered[-2] = dict(altered[-2], content=json.dumps(diagnosis))
        elif fault == 'context':
            state['matches'][1]['context'] = '眼镜属于林渡'
        if fault not in ('missing', 'review'):
            altered.append(dict(last, content=json.dumps(state)))
        decision = evaluate(dict(messages=altered))
        assert decision in ([], '{}')
        blocked.append(last['tool_call_id'])
        return '{}'

    with analyze(inputs(True), {}, shared=True, merge_owner=True, candidate_requests=8,
                 rounds=rounds, final_reply=respond) as run:
        assert blocked == [{2: 'submit_events', 3: 'owner', 4: 'edit_event'}[len(rounds)]]
        assert run.result['status'] == 'failed', run.result
        assert run.after['understanding'] == run.before['understanding']
        budget = run.result['result']['budget']
        assert budget['unprocessed'] == [[0, 46]]
        assert budget['task']['used']['requests'] == len(rounds) + 1
        print(fault, blocked, budget['unprocessed'])


def test_source_changed_before_edit_delivery():
    rounds = [([search('first', query='工程师', offset=40)], 'tool_calls'),
              (submit, 'tool_calls'), (expand, 'tool_calls')]
    with analyze(inputs(True), {}, shared=True, merge_owner=True, candidate_requests=8,
                 rounds=rounds, final_reply=verified_edit, delivery='tool_calls',
                 interrupt='call-4', change_source=True) as run:
        assert run.result['status'] == 'failed' and '依据' in run.result['error']
        assert not (run.after['understanding'] or {}).get('analyzed')
