"""S02a 长文受理与固定任务、操作限制。"""
import json

from app.services.directing.task_budget import source_limits


def test_limits_and_minimum_work():
    from app.services.chapters.analysis_segments import source_plan

    limits = source_limits('{}')
    assert limits == dict(
        task=dict(requests=3, tools=16, corrections=2, seconds=180, input=1048576, output=65536),
        operation=dict(requests=144, tools=32, corrections=12, seconds=1800, input=8388608, output=1048576))
    assert source_limits('{}', facts_only=True) == {**limits, 'task': dict(limits['task'], requests=8)}
    tighter = source_limits('{"operation":{"requests":2},"task":{"requests":30}}')
    assert tighter['task']['requests'] == 3

    def plan(policy, classification=False):
        return source_plan('前甲。乙。后', [[1, 5]], 7, 100, 30, policy, classification)

    assert plan(limits)['segments'] == [[1, 3], [3, 5]]
    assert plan(limits)['requests'] == 3 and not plan(limits)['shortfalls']
    assert plan(tighter)['shortfalls'] == ['operation.requests']
    assert plan(tighter)['review'] and plan(tighter)['processable'] == [[1, 3], [3, 5]]
    assert not plan(tighter, True)['review'] and not plan(tighter, True)['shortfalls']
    for layer in ('task', 'operation'):
        for resource in ('input', 'output', 'seconds'):
            limited = source_limits(json.dumps({layer: {resource: 1 if resource != 'seconds' else 0}}))
            assert plan(limited)['shortfalls'] == [f'{layer}.{resource}']
            assert not plan(limited)['processable']


def test_public_segment_forecast():
    from tests.simplification_baseline import workload
    from .controlled import CHAPTER, provider
    from .handover import passage
    from .test_admission import execute

    def respond(request):
        data = json.loads(request['messages'][-1]['content'])
        if 'review' in data:
            assert data['events']
            return '{"links":[]}'
        text = data['raw_text']
        row = passage(text, text[0] + '进场')
        row['events'][0]['audience'] = text[0]
        return json.dumps(dict(classifications=[row]), ensure_ascii=False)

    for letters in ('甲', '甲乙', '甲乙丙丁'):
        parts = [letter * 6000 + '。' for letter in letters]
        spans = [[i * 6001, (i + 1) * 6001] for i in range(len(parts))]
        with workload(iter([(respond, 'stop')] * 5), provider_handler=provider) as (client, _, calls, launch):
            def read():
                return client.get(CHAPTER).raise_for_status().json()['data']

            client.patch(CHAPTER, json=dict(raw_text=''.join(parts),
                         expected_basis_version=read()['basis_version'])).raise_for_status()
            body = dict(request_id='forecast', basis_version=read()['basis_version'])
            endpoint = CHAPTER + '/analysis/tasks'
            accepted = client.post(endpoint, json=body).raise_for_status()
            plan = accepted.json()['meta']['source_plan']
            assert not calls and plan['segments'] == spans and plan['processable'] == spans[:3]
            assert plan['requests'] == len(parts) + (len(parts) > 1)
            assert ('task.requests' in plan['shortfalls']) == (len(parts) > 2)
            result = execute(client, launch(), accepted)
            print(accepted.json()['data']['task_id'], plan, result['status'], result.get('error'))
            assert client.post(endpoint, json=body).json()['meta']['source_plan'] == plan
            received = [json.loads(c['request']['messages'][-1]['content']) for c in calls]
            assert [d['raw_text'] for d in received if 'raw_text' in d] == parts[:3]
            assert len(calls) == min(3, plan['requests'])
            assert [d.get('segment_start', 0) for d in received if 'raw_text' in d] == [a for a, _ in spans[:3]]
            assert sum('review' in d for d in received) == (len(parts) == 2)
            assert all('tools' in c['request'] for c in calls if 'raw_text' in c['request']['messages'][-1]['content'])
            budget = result['result']['budget']
            assert budget['accepted']['source_plan'] == plan
            for scope in ('task', 'operation'):
                assert budget[scope]['limits'] == source_limits('{}')[scope]
                assert budget[scope]['used']['requests'] == len(calls)
            if len(parts) > 2:
                assert result['status'] == 'failed' and result['result']['review_pending']
                assert result['result']['unprocessed'] == spans[3:]
                assert not read()['source_classifications']
            else:
                assert result['status'] == 'succeeded'
                assert [r['excerpt'] for r in read()['source_classifications']] == parts


def test_single_call_capacity_applies_to_required_review():
    from app.services.chapters.analysis_segments import source_plan

    plan = source_plan('前甲。乙。后', [[1, 5]], 7, 100, 150, source_limits('{}'), False,
                       model=dict(input=140, output=20, context=145))
    assert plan['processable'] == plan['segments']
    assert plan['shortfalls'] == ['model.context', 'model.input']


def test_long_lookup_uses_same_allowance_as_review():
    from tests.simplification_baseline import workload
    from .controlled import CHAPTER, provider
    from .handover import passage
    from .test_admission import execute
    from .test_batches import call, feedback

    parts = [letter * 6000 + '。' for letter in '甲乙']

    def lookup(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == parts[0]
        return call('search_source', 'find', query='甲。')

    def deliver(request):
        data = json.loads(next(m['content'] for m in request['messages'] if m['role'] == 'user'))
        if data['segment_start'] == 0:
            assert [m['start'] for m in feedback(request, 'find')['matches']] == [5999]
        text = data['raw_text']
        return json.dumps(dict(classifications=[passage(text, text[0] + '进场')]), ensure_ascii=False)

    responses = iter([(lookup, 'tool_calls'), (deliver, 'stop'), (deliver, 'stop')])
    with workload(responses, provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=''.join(parts),
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id='lookup'))
        plan = accepted.raise_for_status().json()['meta']['source_plan']
        assert plan['review'] and not plan['shortfalls']
        result = execute(client, launch(), accepted)
        print(accepted.json()['data']['task_id'], len(calls), result['status'], result.get('error'))
        assert len(calls) == 3 and result['status'] == 'failed'
        assert not result['result']['unprocessed'] and result['result']['review_pending']
        budget = result['result']['budget']
        assert [r['excerpt'] for r in budget['verified']['classifications']] == parts
        for scope in ('task', 'operation'):
            used = budget[scope]['used']
            assert (used['requests'], used['tools']) == (3, 1)
        assert not read()['source_classifications']
