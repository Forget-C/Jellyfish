"""F637 原稿采用原结束协议，独立核对送达修正和送达复核的边界。"""
import json

import pytest

from .controlled import analyze
from .test_owner_correction import call, feedback
from .test_story_staged import CARE, OWNER, PREFIX, sample, complete, initial, lookup
from .test_story_f637 import check_f637, f637, finish


@pytest.mark.parametrize('cap', [3, 4, 5])
def test_release(cap):
    with f637(cap=cap) as run:
        result = run.result['result']
        if cap == 3:
            assert result['pending_relations'] == [[1, 0, 0]]
            assert not result['goal']['complete']
        else:
            check_f637(run)
        assert (finish(run.requests[-1]) != '{}') == (cap == 5)
        assert measure(run) == (cap, min(cap, 4), 1, (cap - 1) * 46)


def measure(run):
    """以本机实收核对两级结算，重复量只计重复送达的原稿正文。"""
    budget = run.result['result']['budget']
    count = len(run.requests)
    for level in ('operation', 'task'):
        view = budget[level]
        used = view['used']
        assert used['requests'] == count
        assert all(value <= view['limits'][key] for key, value in used.items())
        assert used == view['settled']
    raw = run.payload['raw_text'].strip()
    repeated = sum(len(raw) for req in run.requests[1:] if raw in str(req['messages']))
    print(run.status['task_id'], budget['task']['used'], '重复原稿字符', repeated)
    return count, used['tools'], used['corrections'], repeated


@pytest.mark.parametrize('tail,name,kind', [(OWNER, '工程师', 'owns'), (CARE, '林渡', 'keeps')])
def test_staged_release(tail, name, kind):
    with staged_repair(tail) as run:
        assert measure(run) == (5, 4, 1, 4 * len(PREFIX))
        early = str(run.requests[2]['messages'][:-1])
        assert all(word not in early for word in ('前者才拥有', '前者托后者', '产权未明', '后者并非物主'))
        assert lookup(run.requests[1]) and complete(run.requests[2])
        assert feedback(run.requests[4], 'edit_event')['stage']['resolved_relations'] == [[2, 0, 0]]
        result = run.result['result']
        assert result['applied'] and result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
        event = result['events'][-1]
        assert event['excerpt'] == tail and event['participants'][-1]['name'] == name
        assert [r for e in result['events'] for r in e.get('relations', [])] == [
            dict(subject='actor', kind=kind, target='item', status='成立')]


def partial(request):
    """从实收后段构造候选，故意不提交关系主体的事件内引用。"""
    proposal, = complete(request)
    args = json.loads(proposal['function']['arguments'])
    actor = args['body']['classifications'][-1]['events'][0]['participants'].pop(0)
    return call('submit_events', **args), actor


def repair(request):
    receipt = feedback(request, 'submit_events')
    issue, = receipt['issues']
    assert issue['position'] == [2, 0, 0]
    assert issue['reasons'] == {'subject': '本事件缺少参与者'}
    ref = next(k for k, v in receipt['refs'].items() if v == [2, 0, 'event'])
    _, actor = partial(dict(messages=request['messages'][:-2]))
    assert actor['ref'] == issue['link']['subject']
    return call('edit_event', request='actor', ref=ref, add='participants', value=actor)


def staged_repair(tail):

    def confirm(request):
        receipt = feedback(request, 'edit_event')
        if receipt.get('complete') and receipt['stage']['resolved_relations'] == [[2, 0, 0]]:
            return json.dumps(dict(done=True))
        return '{}'

    start = call('submit_events', request='first', body=dict(classifications=initial()))
    steps = [start, lookup, lambda req: partial(req)[0], repair]
    return analyze(sample(tail), dict(done=True), shared=True, variant='C', staged=f'staged-{len(PREFIX)}',
                   candidate_requests=8, rounds=[(step, 'tool_calls') for step in steps],
                   final_reply=confirm, verify_scope=True)
