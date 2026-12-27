"""S02a 长文受理与固定任务、操作限制。"""
import json

import pytest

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


def respond_segment(request):
    from .handover import passage

    data = json.loads(request['messages'][-1]['content'])
    if 'review' in data:
        assert data['events']
        return '{"links":[]}'
    text = data['raw_text']
    row = passage(text, text[0] + '进场')
    row['events'][0]['audience'] = text[0]
    return json.dumps(dict(classifications=[row]), ensure_ascii=False)


@pytest.mark.parametrize('draft,update', [(True, False), (True, True), (False, True)])
def test_long_draft_and_update(draft, update):
    from uuid import uuid4
    from tests.simplification_baseline import workload
    from .controlled import CHAPTER, provider
    from .test_admission import execute

    parts = [letter * 6000 + '。' for letter in '甲乙']
    raw = ''.join(parts)
    replies = iter([(respond_segment, 'stop')] * 3)
    legacy = {'JELLYFISH_SOURCE_AGENT': '0', 'SOURCE_VARIANT': 'legacy'}
    with workload(replies, legacy_env=legacy, provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        before = read()
        body = dict(request_id='segments')
        if draft:
            endpoint = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
            body.update(project_id='project', draft_id=str(uuid4()), raw_text=raw)
        else:
            endpoint = CHAPTER + '/analysis/tasks'
            client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=before['basis_version'])).raise_for_status()
            body.update(basis_version=read()['basis_version'])
        if update:
            body.update(scope='update', spans=[dict(start=0, end=len(raw))])
        task = execute(client, launch(), client.post(endpoint, json=body))
        assert task['status'] == 'succeeded', task.get('error')
        first, second, review = [json.loads(c['request']['messages'][-1]['content']) for c in calls]
        assert [first['raw_text'], second['raw_text']] == parts
        assert 'review' in review and len(review['events']) == 2
        result = task['result']
        assert result['budget']['task']['limits']['requests'] == result['budget']['task']['used']['requests'] == 3
        assert [row['excerpt'] for row in result['classifications']] == parts
        if draft:
            assert result['draft_id'] == body['draft_id'] and read() == before
        else:
            assert [row['excerpt'] for row in read()['source_classifications']] == parts


@pytest.mark.parametrize('request_cap', [None, 2])
def test_public_segment_forecast(request_cap):
    from tests.simplification_baseline import workload
    from .controlled import CHAPTER, provider, task_cap
    from .test_admission import execute

    cap = request_cap or 3
    for letters in ('甲', '甲乙', '甲乙丙丁'):
        parts = [letter * 6000 + '。' for letter in letters]
        spans = [[i * 6001, (i + 1) * 6001] for i in range(len(parts))]
        with workload(iter([(respond_segment, 'stop')] * 5), worker_env=task_cap(request_cap),
                      provider_handler=provider) as (client, _, calls, launch):
            def read():
                return client.get(CHAPTER).raise_for_status().json()['data']

            client.patch(CHAPTER, json=dict(raw_text=''.join(parts),
                         expected_basis_version=read()['basis_version'])).raise_for_status()
            body = dict(request_id='forecast', basis_version=read()['basis_version'])
            endpoint = CHAPTER + '/analysis/tasks'
            accepted = client.post(endpoint, json=body).raise_for_status()
            plan = accepted.json()['meta']['source_plan']
            assert not calls and plan['segments'] == spans and plan['processable'] == spans[:cap]
            assert plan['requests'] == len(parts) + (len(parts) > 1)
            assert ('task.requests' in plan['shortfalls']) == (plan['requests'] > cap)
            result = execute(client, launch(), accepted)
            print(accepted.json()['data']['task_id'], plan, result['status'], result.get('error'))
            assert client.post(endpoint, json=body).json()['meta']['source_plan'] == plan
            received = [json.loads(c['request']['messages'][-1]['content']) for c in calls]
            assert [d['raw_text'] for d in received if 'raw_text' in d] == parts[:cap]
            assert len(calls) == min(cap, plan['requests'])
            assert [d.get('segment_start', 0) for d in received if 'raw_text' in d] == [a for a, _ in spans[:cap]]
            assert sum('review' in d for d in received) == (len(parts) == 2 and cap == 3)
            assert all('tools' in c['request'] for c in calls if 'raw_text' in c['request']['messages'][-1]['content'])
            budget = result['result']['budget']
            assert budget['accepted']['source_plan'] == plan
            for scope in ('task', 'operation'):
                expected = source_limits('{}')[scope]
                if scope == 'task':
                    expected['requests'] = cap
                assert budget[scope]['limits'] == expected
                assert budget[scope]['used']['requests'] == len(calls)
            if plan['requests'] > cap:
                assert result['status'] == 'failed' and result['result']['review_pending']
                assert result['result']['unprocessed'] == spans[cap:]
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
    from .test_admission import execute
    from .test_batches import call

    parts = [letter * 6000 + '。' for letter in '甲乙']

    def lookup(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == parts[0]
        return call('search_source', 'find', query='甲。')

    responses = iter([(lookup, 'tool_calls')])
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
        assert len(calls) == 1 and result['status'] == 'failed'
        assert '跨段' in result['error']
        assert result['result']['unprocessed'] == plan['segments'] and result['result']['review_pending']
        budget = result['result']['budget']
        for scope in ('task', 'operation'):
            used = budget[scope]['used']
            assert (used['requests'], used['tools']) == (1, 0)
        assert not read()['source_classifications']


@pytest.mark.parametrize('draft', [True, False])
def test_review_before_admission(draft):
    from uuid import uuid4
    from tests.simplification_baseline import workload
    from .controlled import CHAPTER, provider

    raw = ''.join(c * 6000 + '。' for c in '甲乙丙丁')
    with workload(iter([]), provider_handler=provider) as (client, _, calls, _):
        body = dict(request_id='long')
        if draft:
            endpoint = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
            body.update(project_id='project', draft_id=str(uuid4()), raw_text=raw)
        else:
            endpoint = CHAPTER + '/analysis/tasks'
            version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
            client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=version)).raise_for_status()
        response = client.post(endpoint, json=dict(body, review_segments=True))
        assert response.status_code == 409, response.text[:500]
        data = response.json()['data']
        assert data['code'] == 'REVIEW_SOURCE_SEGMENTS'
        plan = data['target']['source_plan']
        assert plan['requests'] == 5 and data['target']['request_limit'] == 3
        assert plan['review'] and len(plan['segments']) == 4
        assert plan['processable'] == [[0, 6001], [6001, 12002], [12002, 18003]]
        assert plan['shortfalls'] == ['task.requests', 'task.output']
        assert not client.get('/api/v1/film/tasks').json()['data']['items']
        accepted = client.post(endpoint, json=body).raise_for_status().json()
        frozen = accepted['meta']['source_plan']
        # 实际受理重新测量含活跃时间的提示信封，不固定其字节数。
        assert min(frozen['estimated_input'], plan['estimated_input']) > len(raw.encode())
        assert frozen == dict(plan, estimated_input=frozen['estimated_input']) and not calls
        replay = client.post(endpoint, json=dict(body, review_segments=True)).raise_for_status().json()
        assert replay['data']['task_id'] == accepted['data']['task_id']


def test_unreviewed_update_keeps_verified_selection():
    from tests.simplification_baseline import workload
    from .controlled import CHAPTER, provider, task_cap
    from .test_admission import execute

    prefix = '序章。'
    parts = [letter * 6000 + '。' for letter in '甲乙']
    raw = prefix + ''.join(parts)
    replies = iter([(respond_segment, 'stop')] * 3)
    with workload(replies, worker_env=task_cap(2), provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        endpoint = CHAPTER + '/analysis/tasks'
        worker = launch()
        seed = dict(request_id='prefix', scope='selection', basis_version=read()['basis_version'],
                    spans=[dict(start=0, end=len(prefix))])
        prior = execute(client, worker, client.post(endpoint, json=seed))
        assert prior['status'] == 'succeeded', prior.get('error')
        before = read()
        assert [row['excerpt'] for row in before['source_classifications']] == [prefix]
        body = dict(request_id='rest', scope='update', basis_version=before['basis_version'],
                    spans=[dict(start=0, end=len(raw))],
                    followup=dict(task_id=prior['task_id'], intent='reanalyze_with_new_budget'))
        task = execute(client, worker, client.post(endpoint, json=body))
        print(prior['task_id'], task['task_id'], task.get('error'))
        assert [json.loads(c['request']['messages'][-1]['content'])['raw_text'] for c in calls] == [prefix, *parts]
        assert task['status'] == 'failed' and task['result']['review_pending']
        assert task['result']['unprocessed'] == []
        assert read() == before
