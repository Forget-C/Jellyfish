"""F637 在公开任务中区分业务完成、末轮确认和未决停止。"""
import pytest

from .controlled import CHAPTER, analyze
from .test_first_read import call as search
from .test_owner_correction import call
from .test_story_new_evidence import check_pair, confirm, paired, repair
from .test_story_release import measure
from .test_story_staged import CARE, OWNER, PREFIX, complete, finish, initial, lookup, sample


@pytest.mark.parametrize('tail,name,kind', [(OWNER, '工程师', 'owns'), (CARE, '林渡', 'keeps')],
                         ids=['owner', 'care'])
@pytest.mark.parametrize('missing', [True, False], ids=['repair', 'gap'])
@pytest.mark.parametrize('cap', [3, 4, 5])
def test_threshold(tail, name, kind, missing, cap):
    with paired(tail, missing=missing, cap=cap) as run:
        result = run.result['result']
        tools = 4 if missing and cap >= 4 else 3
        requests = min(cap, tools + 1)
        assert measure(run) == (requests, tools, tools - 3, (requests - 1) * len(PREFIX))
        for scope in ('task', 'operation'):
            view = result['budget'][scope]
            assert view['reserved'] == view['unknown'] == dict(input=0, output=0)
        if missing and cap == 3:
            assert lookup(run.requests[1]) and complete(run.requests[2])
            assert result['pending_relations'] == [[2, 0, 0]]
            assert result['applied'] and not result['goal']['complete']
            assert result['correction_stop'] == '剩余额度不足以复核'
            assert result['events'] == run.after['understanding']['events']
            assert not any(event.get('relations') for event in result['events'])
            return
        check_pair(run, tail, name, kind)
        if missing:
            assert repair(run.requests[3])
        if requests > tools:
            assert (confirm if missing else finish)(run.requests[-1]) != '{}'
        else:
            assert result['correction_stop'] == '任务模型请求次数已达上限'


def test_order():
    steps = [[search('seen', query='递给')],
             call('submit_events', request='first', body=dict(classifications=initial()))]
    with analyze(sample(OWNER), {}, shared=True, variant='C', staged=f'staged-{len(PREFIX)}',
                 candidate_requests=3, rounds=[(step, 'tool_calls') for step in steps],
                 final_reply=lookup, delivery='tool_calls') as run:
        assert measure(run) == (3, 3, 0, 104)
        assert lookup(run.requests[2])
        assert run.result['status'] == 'failed'
        assert run.result['error'] == '尚未提交事件：无进展'
        assert run.result['result']['budget']['search_ranges'] == [
            dict(matches=[[6, 8]], reused=[]), dict(matches=[[59, 61]], reused=[])]
        assert not run.after['understanding'].get('events')


@pytest.mark.parametrize('change', ['cancel', 'source'])
def test_before_supplement(change):
    def protect(client, task, chapter):
        if change == 'cancel':
            client.post(task + '/cancel', json={}).raise_for_status()
        else:
            client.patch(CHAPTER, json=dict(raw_text=PREFIX + CARE,
                                             expected_basis_version=chapter['basis_version'])).raise_for_status()

    steps = [call('submit_events', request='first', body=dict(classifications=initial())), lookup]
    with analyze(sample(OWNER), {}, shared=True, staged=f'staged-{len(PREFIX)}',
                 variant='C', candidate_requests=3, rounds=[(step, 'tool_calls') for step in steps],
                 final_reply=complete, delivery='tool_calls', during=protect) as run:
        assert complete(run.requests[2])
        assert not run.after['understanding'].get('events')
        if change == 'cancel':
            assert run.status['status'] == 'cancelled'
            for scope in ('task', 'operation'):
                view = run.result['result']['budget'][scope]
                assert view['reserved'] == view['unknown']
                assert all(view['reserved'][key] > 0 for key in ('input', 'output'))
        else:
            assert run.after['raw_text'] == PREFIX + CARE
            assert run.result['error'] == '原文分析依据已变化，请核对后重新提交'
            assert run.status['status'] == 'failed' and not run.result['result'].get('applied')
            assert run.before['basis_version'] != run.after['basis_version']
