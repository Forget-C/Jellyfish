import json

import pytest

from .controlled import analyze
from .handover import candidate, inputs
from .test_owner_correction import call, feedback, repair


@pytest.mark.parametrize('change,reason', [
    ('repeat', '无进展'),
    ('repeat_c', '无进展'),
    ('reverse_b', '判断往返'),
    ('reverse_c', '判断往返'),
    ('args', '工具参数错误：extra'),
    ('owner', '所属变更缺少复核依据'),
    ('holder', '持有不在本次修正范围'),
    ('extra', '关系结构错误：extra'),
    ('role', '角色结构错误：extra'),
    ('omit', '原文覆盖或定位错误'),
    ('withdraw', '未决关系不可直接删除'),
    ('reverse', '判断往返'),
])
def test_stop(change, reason):
    enhanced = change.endswith('_c')
    expanded = change.endswith(('_b', '_c'))
    change = change.removesuffix('_c').removesuffix('_b')
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()

    def attempt(request):
        assert repair(request)
        receipt = feedback(request, 'submit_events')
        ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'relations', 2])
        value = receipt['issues'][0]['link']
        if change == 'args':
            return call('edit_event', request='renamed', ref=ref, value=value, extra=True)
        if change == 'owner':
            value['target'] = '林渡'
        if change == 'holder':
            ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'relations', 0])
            value = dict(body['classifications'][1]['events'][0]['relations'][0], status='成立')
        if change == 'role':
            ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'event'])
            return call('edit_event', request='renamed', ref=ref, add='participants',
                        value=dict(role='所有者', name='工程师', extra=True))
        if change == 'extra':
            value['extra'] = True
        if change == 'omit':
            return call('submit_events', request='renamed', body=dict(classifications=body['classifications'][:-1]))
        if change == 'withdraw':
            value = None
        if change == 'reverse':
            value['target'] = '眼镜'
        return call('edit_event', request='renamed', ref=ref, value=value)

    def reverse(request):
        receipt = feedback(request, 'edit_event')
        assert receipt['issues'][0]['reasons'] == {'subject': '自指', 'target': '自指'}
        ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'relations', 2])
        return call('edit_event', request='again', ref=ref, value=body['classifications'][1]['events'][0]['relations'][2])

    rounds = [(call('submit_events', request='first', body=body), 'tool_calls')]
    if change == 'reverse':
        rounds.append((attempt, 'tool_calls'))
    with analyze(inputs(True), {}, merge_owner=True, shared=True, rounds=rounds,
                 **({'variant': 'C' if enhanced else '', 'candidate_requests': 8} if expanded else {}),
                 final_reply=reverse if change == 'reverse' else attempt, delivery='tool_calls') as run:
        result = run.result['result']
        assert result['correction_stop'] == reason
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['events'] == run.after['understanding']['events']
        assert result['events'][1]['relations'] == body['classifications'][1]['events'][0]['relations'][:2]
        assert result['budget']['task']['used']['corrections'] == len(rounds)


@pytest.mark.parametrize('layer', ['task', 'operation'])
def test_no_correction_budget(layer):
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    with analyze(inputs(True), {}, merge_owner=True, shared=True, limits={layer: {'corrections': 0}},
                 final_reply=lambda _: call('submit_events', request='first', body=body),
                 delivery='tool_calls') as run:
        result = run.result['result']
        assert result['correction_stop'] == '剩余额度不足以复核'
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['budget']['task']['used']['corrections'] == 0


def test_two_checks_in_one_correction():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    checks = [dict(type='function', id=name, function=dict(name='search_source', arguments=json.dumps(dict(query=name))))
              for name in ('工程师', '眼镜')]
    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'), (checks, 'tool_calls')]

    def edit(request):
        rows = request['messages']
        assert {row['tool_call_id'] for row in rows[-2:]} == {'工程师', '眼镜'}
        assert all(json.loads(row['content'])['matches'] for row in rows[-2:])
        assert '自主修正 1/1' in rows[0]['content']
        return repair(dict(messages=rows[:-3]))

    with analyze(inputs(True), {}, merge_owner=True, shared=True, rounds=rounds,
                 limits={'task': {'corrections': 1}}, final_reply=edit, delivery='tool_calls') as run:
        result = run.result['result']
        for layer in ('task', 'operation'):
            counts = result['budget'][layer]['used']
            assert (counts['requests'], counts['tools'], counts['corrections']) == (3, 4, 1)
