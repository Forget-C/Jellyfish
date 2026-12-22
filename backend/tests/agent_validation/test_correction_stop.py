import pytest

from .controlled import analyze
from .handover import candidate, inputs
from .test_owner_correction import call, feedback, repair


@pytest.mark.parametrize('change,reason', [
    ('repeat', '无进展'),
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
                 final_reply=reverse if change == 'reverse' else attempt, delivery='tool_calls') as run:
        result = run.result['result']
        assert result['correction_stop'] == reason
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['events'] == run.after['understanding']['events']
        assert result['events'][1]['relations'] == body['classifications'][1]['events'][0]['relations'][:2]
        assert result['budget']['task']['used']['corrections'] == len(rounds)


def test_no_correction_budget():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    with analyze(inputs(True), {}, merge_owner=True, shared=True, limits={'task': {'corrections': 0}},
                 final_reply=lambda _: call('submit_events', request='first', body=body),
                 delivery='tool_calls') as run:
        result = run.result['result']
        assert result['correction_stop'] == '剩余额度不足以复核'
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['budget']['task']['used']['corrections'] == 0
