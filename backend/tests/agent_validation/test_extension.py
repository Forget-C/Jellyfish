import json
import pytest
from uuid import uuid4

from tests.simplification_baseline import wait_for, workload
from app.services.chapters.source_agent import extension_plan
from .controlled import CHAPTER, provider
from .handover import candidate, inputs
from .test_first_read import call


def test_resource_gap():
    need = dict(requests=2, tools=1, input=800, output=200)
    report = dict(task=dict(remaining=dict(need, requests=0), reserved={}),
                  operation=dict(remaining=need, reserved={}), max_input=900, max_output=300)
    assert extension_plan(report, need) == [dict(scope='task', resource='requests', amount=2)]
    assert not extension_plan(dict(report, max_input=300), need)
    report['operation']['reserved']['output'] = 200
    assert not extension_plan(report, need)


@pytest.mark.parametrize('mode', ['deliver', 'repeat', 'empty'])
def test_evidence_then_extend(mode):
    env = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': '{"operation":{"requests":1}}'}
    rounds = [([call('first', query='工程师')], 'tool_calls'), (json.dumps(candidate(), ensure_ascii=False), 'stop')]
    if mode == 'repeat':
        rounds[1] = ([call('again', query='工程师')], 'tool_calls')
    if mode == 'empty':
        rounds[0] = ([call('empty', query='不存在')], 'tool_calls')
    with workload(iter(rounds), worker_env=env, provider_handler=provider,
                  variant='C', candidate_requests=3) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        endpoint = CHAPTER + '/analysis/tasks'
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                       expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        worker = launch()
        key = client.post(endpoint, json=dict(request_id=str(uuid4()), interactive=True)).raise_for_status().json()['data']['task_id']
        path = '/api/v1/film/tasks/' + key
        wait_for(worker, lambda: get(path + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        result = get(path + '/result')['result']
        if mode == 'empty':
            assert 'pending' not in result and len(receipts) == 1
            return
        pending = result['pending']
        assert pending['increments'] == [dict(scope='operation', resource='requests', amount=1)]
        assert pending['cost'] is None and pending['evidence'] and len(receipts) == 1
        decision = dict(task_id=key, question_id=pending['id'], action='extend', amount=1)
        client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision)).raise_for_status()
        wait_for(worker, lambda: get(path + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        result = get(path + '/result')['result']
        if mode == 'repeat':
            assert len(receipts) == 2 and 'pending' not in result
            assert '无进展' in result['budget']['stop_reason']
            return
        assert len(receipts) == 2 and result['events'] == get(CHAPTER)['understanding']['events']
        assert result['budget']['operation']['used']['requests'] == 2
        assert result['budget']['task']['limits']['requests'] == 3


def test_repair_after_evidence():
    from .test_full_path import submit, expand
    from .test_owner_correction import repair, finish, feedback

    def edit(request):
        matches = feedback(request, 'owner')['matches']
        assert [row['start'] for row in matches] == [0, 11]
        return repair(dict(messages=request['messages'][:-2]))

    rounds = [([call('first', query='工程师', offset=40)], 'tool_calls'), (submit, 'tool_calls'),
              (expand, 'tool_calls'), (edit, 'tool_calls'), (finish, 'stop')]
    with workload(iter(rounds), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, provider_handler=provider,
                  variant='C', candidate_requests=3) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        endpoint = CHAPTER + '/analysis/tasks'
        basis = inputs(True)
        save = dict(raw_text=basis.raw_text, source_identities=[], source_explanations=[],
                    expected_basis_version=get(CHAPTER)['basis_version'])
        client.patch(CHAPTER, json=save).raise_for_status()
        save['expected_basis_version'] = get(CHAPTER)['basis_version']
        save['source_identities'] = [dict(i, source='manual', mentioned_only=False) for i in basis.identities]
        save['source_identities'].append(dict(id='owner', name='工程师', start=11, end=14,
                                              excerpt='工程师', source='manual', mentioned_only=True))
        change = dict(source='owner', target='person-0', reason='两处工程师指同一人')
        draft = dict(source_identities=save['source_identities'], identity_changes=[change])
        preview = client.post(CHAPTER + '/identity-preview', json=draft).raise_for_status().json()['data']
        save['identity_changes'] = [dict(change, confirmation=preview['confirmation'])]
        client.patch(CHAPTER, json=save).raise_for_status()
        worker = launch()
        request = dict(request_id=str(uuid4()), interactive=True)
        key = client.post(endpoint, json=request).raise_for_status().json()['data']['task_id']
        path = '/api/v1/film/tasks/' + key
        wait_for(worker, lambda: get(path + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        result = get(path + '/result')['result']
        assert 'pending' in result, result['budget']['stop_reason']
        pending = result['pending']
        assert pending['increments'] == [dict(scope='task', resource='requests', amount=2)]
        assert pending['unresolved'] == [[8, 22]] and len(receipts) == 3
        decision = dict(task_id=key, question_id=pending['id'], action='extend', amount=2)
        client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision)).raise_for_status()
        wait_for(worker, lambda: get(path + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        result = get(path + '/result')['result']
        assert len(receipts) == 5, result['budget']['stop_reason']
        assert result['events'] == get(CHAPTER)['understanding']['events']
        assert result['budget']['task']['used']['corrections'] == 1
