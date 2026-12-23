"""T16 未决所属的空转、停止及独立成果重读。"""
import pytest

from .controlled import analyze
from .handover import inputs
from .test_first_read import call as search
from .test_owner_correction import call, feedback
from .test_story_correction import transfer
from .test_story_adoption import Candidate, assess
from .test_story_retention import transfer as complete_transfer
from .test_story_f637 import f637, check_f637


def stopped(run, reason, count):
    result = run.result['result']
    assert result['correction_stop'] == reason
    assert result['pending_relations'] == [[1, 0, 0]]
    assert not result['goal']['complete']
    assert result['events'] == run.after['understanding']['events']
    assert result['events'][1]['relations'] == transfer()[0]['classifications'][1]['events'][0]['relations'][1:]
    assert result['budget']['task']['used']['requests'] == len(run.requests) == count


def run_steps(*steps, cap, basis=None, **kwargs):
    rounds = [(call('submit_events', request='first', body=transfer()[0]), 'tool_calls')]
    rounds.extend((step, 'tool_calls') for step in steps[:-1])
    return analyze(basis or inputs(True), {}, shared=True, merge_owner=True, verify_scope=True,
                   variant='C', candidate_requests=cap, rounds=rounds, delivery='tool_calls',
                   final_reply=steps[-1], **kwargs)


@pytest.mark.parametrize('query', ['厂房', '车间', None])
@pytest.mark.parametrize('cap', [3, 8])
def test_idle(cap, query):
    def step(index, word):
        return [search(index, query=word)] if query else call('event_progress')

    with run_steps(step('a', query), lambda _: step('b', '仓库'), cap=cap) as run:
        stopped(run, '无进展', 3)


@pytest.mark.parametrize('change,reason', [
    ('repeat', '无进展'), ('reverse', '判断往返'), ('remove', '未决关系不可直接删除'),
])
@pytest.mark.parametrize('cap', [3, 8])
def test_same_issue(cap, change, reason):
    def attempt(request):
        receipt = feedback(request, 'submit_events') or feedback(request, 'edit_event')
        ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'relations', 0])
        value = transfer()[0]['classifications'][1]['events'][0]['relations'][0]
        if change == 'remove':
            value = None
        elif change == 'reverse' and feedback(request, 'submit_events'):
            value['subject'] = 'unknown'
        key = 'first-edit' if feedback(request, 'submit_events') else 'again'
        return call('edit_event', request=key, ref=ref, value=value)

    count = 3 if change == 'reverse' else 2
    with run_steps(*([attempt] * (count - 1)), cap=cap) as run:
        stopped(run, reason, count)


@pytest.mark.parametrize('cap', [3, 8])
def test_boundary(cap):
    with f637(cap=cap, variant='E') as run:
        if cap == 8:
            assert len(run.requests) == 4
            check_f637(run)
        else:
            stopped(run, '任务模型请求次数已达上限', cap)


@pytest.mark.parametrize('limit,reason', [
    ({'tools': 1}, '剩余额度不足以复核'),
    ({'input': 30000}, '任务输入 Token 额度不足'),
])
@pytest.mark.parametrize('cap', [3, 8])
def test_limit(cap, limit, reason):
    with analyze(inputs(True), {}, shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=cap, limits={'task': limit},
                 final_reply=lambda _: call('submit_events', request='one', body=transfer()[0]),
                 delivery='tool_calls') as run:
        stopped(run, reason, 1)
        for scope in ('task', 'operation'):
            used = run.result['result']['budget'][scope]['used']
            assert used['tools'] == 1
            assert used['corrections'] == 0


@pytest.mark.parametrize('cap', [3, 8])
def test_denied(cap):
    basis = inputs(True)
    basis.authorized = [[0, 46]]
    basis.raw_text += '窗外有雨。'
    with run_steps(lambda _: [search('outside', query='雨', offset=47)], basis=basis, cap=cap) as run:
        stopped(run, '无权访问', 2)
        assert '窗外有雨' not in str(run.requests)


def test_cancel_refresh():
    def cancel(client, task, _chapter):
        client.post(task + '/cancel', json={}).raise_for_status()

    with analyze(inputs(True), transfer()[0], shared=True, merge_owner=True,
                 prior_answer=complete_transfer(), during=cancel) as run:
        assert run.before == run.after
        assert run.after['understanding']['events'][1]['relations'][0]['kind'] == 'owns'
        assert run.result['status'] == 'cancelled'
        assert set(run.result['result']) == {'budget'}
        check_cancelled_response(run, 1)


def check_cancelled_response(run, count):
    """回环提供方已返回被取消的请求。两层只结算一次，不能叠加在途预留。"""
    budget = run.result['result']['budget']
    stages = budget['stages'].values()
    assert sum(stage['requests'] for stage in stages) == len(run.requests) == count
    for scope in ('task', 'operation'):
        view = budget[scope]
        assert view['used']['requests'] == count
        assert view['reserved'] == view['unknown'] == dict(input=0, output=0)
        assert view['used'] == view['settled']
        for key in ('input', 'output'):
            estimate = sum(stage['estimated_' + key] for stage in stages)
            assert view['used'][key] == estimate
            assert 0 < estimate <= view['limits'][key]


@pytest.mark.parametrize('cap', [3, 8])
def test_done_with_pending_issue(cap):
    submit = call('submit_events', request='one', body=transfer()[0])
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=cap, rounds=[(submit, 'tool_calls')],
                 final_reply=lambda _: '{"done": true}') as run:
        assert feedback(run.requests[-1], 'submit_events')['issues']
        result = run.result['result']
        assert not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 0]]
        assert result['events'] == run.after['understanding']['events']


def test_original_silence_requires_verified_scope():
    # “他说眼镜是他的”仅有陈述，未提供可核验的归属结论。
    facts = {'陈述': Candidate('现'), '归属': Candidate('现', '原文未说明')}
    options = dict(allowed_gaps={'归属': '原文未说明'}, previous={'归属'})
    assert assess(facts, set(facts), **options).complete
    report = assess(facts, set(facts), **options, pending={'归属': '预算不足'}, stop='预算不足')
    assert report.eligible == {'陈述'} and report.retained == {'归属'}
    assert not report.complete and report.blocked == {'归属': {'归属': '预算不足'}}


@pytest.mark.parametrize('delivery,reply,reason', [
    ('stop', '', '末次回复缺失或截断，尚未完成必要复核'),
    ('length', '{"done": true', '后续响应截断，请复核未决范围后重试'),
])
@pytest.mark.parametrize('cap', [3, 8])
def test_missing_review(cap, delivery, reply, reason):
    submit = call('submit_events', request='one', body=transfer()[0])
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=cap, rounds=[(submit, 'tool_calls')],
                 delivery=delivery, final_reply=lambda _: reply,
                 raw_response=reply if delivery == 'stop' else None) as run:
        assert feedback(run.requests[-1], 'submit_events')['issues']
        stopped(run, reason, 2)


@pytest.mark.parametrize('cap', [3, 8])
def test_empty_review_keeps_previous_handover(cap):
    submit = call('submit_events', request='one', body=transfer()[0])
    with analyze(inputs(True), {}, shared=True, merge_owner=True, prior_answer=complete_transfer(),
                 variant='C', candidate_requests=cap, rounds=[(submit, 'tool_calls')],
                 final_reply=lambda _: '', raw_response='') as run:
        result = run.result['result']
        assert result['applied'] and not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 0]]
        assert result['deferred_ranges'] == [[8, 22]]
        assert run.after['manual_decisions'] == run.before['manual_decisions']
        assert run.after['understanding']['events'] == run.before['understanding']['events']
