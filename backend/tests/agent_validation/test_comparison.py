"""C 与 B 同样允许 F637 自主补查，原协议结束。"""
import pytest

from . import test_full_path as path
from .controlled import analyze
from .handover import inputs, candidate
from .test_owner_correction import call, repair, finish, feedback


def test_autonomous():
    path.check_expanded('C')


def test_three():
    rounds = [([path.search('first', query='工程师', offset=40)], 'tool_calls'),
              (path.submit, 'tool_calls')]
    with analyze(inputs(True), {}, shared=True, merge_owner=True, rounds=rounds,
                 candidate_requests=3, variant='C', final_reply=path.expand, delivery='tool_calls') as run:
        budget = run.result['result']['budget']
        result = run.result['result']
        assert budget['task']['remaining']['requests'] == 0
        assert result['applied'] and not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['events'] == run.after['understanding']['events']
        assert budget['search_results'] == ['完整', '完整']
        assert budget['task']['used']['requests'] == budget['task']['used']['tools'] == 3


@pytest.mark.parametrize('variant', ['', 'C'])
@pytest.mark.parametrize('case', ['idle', 'unrelated', 'multiple'])
def test_stalled(variant, case):
    body = candidate()
    people = body['classifications'][1]['events'][0]['participants']
    people.pop()
    pending = [[1, 0, 2]]
    if case == 'multiple':
        people.pop(1)
        pending.insert(0, [1, 0, 1])
    actions = [call('submit_events', request='one', body=body)]
    # 两次无新增耗尽一个问题，另一个问题仍有独立机会。B 持续至任务上限。
    stop = 1 + 2 * len(pending) if variant else 8
    for index in range(1, stop):
        if case == 'unrelated':
            actions.append([path.search(str(index), query='车间' if index == 1 else '车')])
        else:
            actions.append(call('event_progress'))
            actions[-1][0]['id'] = str(index)
    with analyze(inputs(True), {}, shared=True, merge_owner=True, candidate_requests=8,
                 variant=variant, rounds=[(a, 'tool_calls') for a in actions[:-1]],
                 final_reply=lambda _: actions[-1], delivery='tool_calls') as run:
        result = run.result['result']
        assert result['budget']['task']['used']['requests'] == stop
        if variant:
            assert result['pending_relations'] == pending
            assert result['events'] == run.after['understanding']['events']
            assert result['correction_stop'] == '无进展'
        else:
            assert run.result['status'] == 'failed'
            assert not (run.after['understanding'] or {}).get('analyzed')
            assert result['budget']['stop_reason'] == '任务模型请求次数已达上限'


@pytest.mark.parametrize('variant', ['', 'C'])
@pytest.mark.parametrize('case,expected', [('direct', 1), ('repair', 3), ('alternative', 5)])
def test_productive(variant, case, expected):
    body = candidate()
    rounds = []
    if case != 'direct':
        body['classifications'][1]['events'][0]['participants'].pop()
        rounds.append((call('submit_events', request='initial', body=body), 'tool_calls'))
        if case == 'alternative':
            # 一次无匹配后换查原文里的称呼，取得新证据后仍应允许修正。
            rounds.extend([([path.search('miss', query='技师')], 'tool_calls'),
                           ([path.search('hit', query='工程师')], 'tool_calls')])

        def edit(request):
            if case == 'alternative':
                rows = request['messages']
                assert feedback(dict(messages=rows[:-2]), 'miss')['status'] == '范围内无匹配'
                assert feedback(request, 'hit')['matches'][1]['start'] == 11
                return repair(dict(messages=rows[:-4]))
            return repair(request)

        rounds.append((edit, 'tool_calls'))
    with analyze(inputs(True), dict(done=True) if rounds else body, shared=True, merge_owner=True,
                 variant=variant, candidate_requests=8, rounds=rounds,
                 final_reply=finish if rounds else None) as run:
        result = run.result['result']
        assert result['budget']['task']['used']['requests'] == expected
        assert result['applied'] and result['events'] == run.after['understanding']['events']
        assert not result.get('pending_relations')
