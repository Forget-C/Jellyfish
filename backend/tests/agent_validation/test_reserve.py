import pytest

from .test_owner_correction import call, repair, finish
from .handover import candidate, inputs
from .controlled import analyze
from app.services.chapters.source_agent import review_plan


def test_plan():
    left = dict(requests=3, tools=4, corrections=1, input=5000, output=2000)
    plan = review_plan(left, 1000, 400, 200, False)
    assert plan == dict(requests=1, tools=1, input=1600, output=200)
    assert review_plan(left, 1000, 400, 0, False) == {}
    assert review_plan(left, 1000, 400, 200, True)['tools'] == 1
    for key, value in dict(input=2599, output=599, requests=1, tools=0).items():
        assert review_plan(dict(left, **{key: value}), 1000, 400, 200, False) == {}


def test_reserve():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    seen = []
    run_request = []

    def confirm(request):
        run_request.append(request)
        return finish(request)

    def submit(request):
        seen.append(request)
        return call('submit_events', request='first', body=body)

    def edit(request):
        seen.append(request)
        return repair(request)

    with analyze(inputs(True), dict(done=True), merge_owner=True, shared=True, candidate_requests=8, variant="C",
                 rounds=[(submit, 'tool_calls'), (edit, 'tool_calls')], final_reply=confirm,
                 limits={'operation': {'output': 12000, 'requests': 3}}) as run:
        first, last = seen[:2]
        assert '计划预留' in first['messages'][0]['content']
        assert '计划预留' in last['messages'][0]['content']
        assert first.get('max_completion_tokens', first.get('max_tokens')) == 11744
        assert run.result['result']['budget']['accepted']['variant'] == 'C'
        assert '计划预留' not in run_request[0]['messages'][0]['content']
        assert run.after['understanding']['events'] == run.result['result']['events']


def test_protect_edit():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    checks = call('load_source_method') + call('search_source', query='工程师')
    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'), (checks, 'tool_calls')]

    def edit(request):
        rows = request['messages']
        assert '预留' in rows[-2]['content']
        assert 'matches' in rows[-1]['content']
        return repair(dict(messages=rows[:-3]))

    with analyze(inputs(True), dict(done=True), merge_owner=True, shared=True, candidate_requests=8, variant="C", rounds=rounds + [(edit, 'tool_calls')],
                 limits={'operation': {'tools': 3}}, final_reply=finish,
                 expected_tools=3) as run:
        assert run.result['result']['budget']['operation']['used']['tools'] == 3
        assert run.after['understanding']['events'] == run.result['result']['events']


@pytest.mark.parametrize('action', ['direct', 'search_source', 'load_source_method'])
def test_last(action):
    options = dict(shared=True, merge_owner=True, candidate_requests=8, variant='C',
                   limits={'task': {'requests': 1}})
    if action != 'direct':
        args = {'query': '工程师'} if action == 'search_source' else {}
        options.update(delivery='tool_calls', final_reply=lambda _: call(action, **args))
    with analyze(inputs(True), candidate(), **options) as run:
        assert '计划预留' not in run.first_system
        result = run.result['result']
        report = result['budget']
        assert report['task']['used']['requests'] == 1
        assert report['task']['used']['tools'] == int(action == 'search_source')
        if action == 'direct':
            assert result['applied'] and run.after['understanding']['events'] == result['events']
        else:
            assert report['stop_reason'] == '任务模型请求次数已达上限'
            if action == 'search_source':
                assert report['search_ranges'][0]['matches'] == [[0, 3], [11, 14], [42, 45]]
