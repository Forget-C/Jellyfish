import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .handover import inputs, candidate
from .test_admission import execute


@pytest.mark.parametrize('fault', [429, 503, 400])
def test_explicit_retry(fault):
    assert not (BACKEND / '.env').exists()
    replies = [(None, fault), (json.dumps(candidate(), ensure_ascii=False), 'stop')]
    env = {'JELLYFISH_SOURCE_AGENT': '1'}
    if fault == 400:
        env['JELLYFISH_SOURCE_LIMITS'] = '{"operation":{"requests":1}}'
    with workload(iter(replies), worker_env=env, provider_handler=provider) as (client, _, receipts, launch):
        version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, expected_basis_version=version)).raise_for_status()
        worker = launch()

        def submit(**body):
            return client.post(CHAPTER + '/analysis/tasks', json=body)

        key = str(uuid4())
        original = execute(client, worker, submit(request_id=key))
        assert original['status'] == 'failed' and original['error']
        assert submit(request_id=key).json()['data']['task_id'] == original['task_id']
        assert submit(request_id=key, scope='full').status_code == 409
        assert len(receipts) == 1
        retry = str(uuid4())
        assert submit(request_id=retry).status_code == 409
        action = dict(intent='retry', task_id=original['task_id'])
        child = execute(client, worker, submit(request_id=retry, followup=action))
        assert submit(request_id=retry, followup=action).json()['data']['task_id'] == child['task_id'] != original['task_id']
        path = '/api/v1/film/tasks/'
        assert client.get(path + child['task_id'] + '/status').json()['data']['retry_of_task_id'] == original['task_id']
        retained = client.get(path + original['task_id'] + '/result').json()['data']
        for field in ('status', 'result', 'error', 'error_code'):
            assert retained[field] == original[field]
        if fault == 400:
            assert child['status'] == 'failed' and len(receipts) == 1
            assert child['result']['budget']['stop_reason'] == '操作总预算：模型请求次数已达上限'
            return
        if fault == 503:
            assert receipts[0]['http'] == 503
            report = original['result']['budget']
            assert report['stages']['initial']['unavailable'] == 1
            assert report['pending_output'] > 0
            assert report['task']['used']['output'] == report['operation']['used']['output'] == report['pending_output']
            assert '重复计费' in str(original), original.get('error')
            assert child['status'] == 'failed' and len(receipts) == 1
            assert '待核实' in child['result']['budget']['stop_reason']
            assert child['result']['budget']['pending_output'] == report['pending_output']
            return
        assert child['status'] == 'succeeded', child.get('error')
        assert [r['http'] for r in receipts] == [fault, 200]
        assert child['result']['applied']
        report = child['result']['budget']
        assert report['operation']['used']['requests'] == report['task']['used']['requests'] == 2
        assert report['stages']['retry']['estimated_input'] > 0


def test_revision_shares_operation_until_new_authorization():
    assert not (BACKEND / '.env').exists()
    env = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': '{"operation":{"requests":1}}'}
    with workload(iter([(None, 429), (None, 429)]), worker_env=env, provider_handler=provider) as (client, _, receipts, launch):
        def submit(**body):
            return client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4()), **body))

        def save(raw):
            version = client.get(CHAPTER).json()['data']['basis_version']
            return client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=version)).raise_for_status().json()['data']

        save(inputs().raw_text)
        worker = launch()
        original = execute(client, worker, submit())
        updated = save(inputs().raw_text + '雨停了。')
        client.patch('/api/v1/llm/models/model', json=dict(params=dict(temperature=0.5))).raise_for_status()
        action = dict(task_id=original['task_id'], intent='retry')
        assert submit(followup=action).status_code == 409
        revision = dict(scope='full', basis_version=updated['basis_version'], followup=dict(action, intent='revise'))
        blocked = submit(**revision)
        assert blocked.status_code == 409
        token = blocked.json()['data']['target']['confirmation']
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4()), **revision),
                               headers={'X-Storyboard-Model': token})
        revised = execute(client, worker, accepted)
        assert len(receipts) == 1 and '操作总预算' in revised['result']['budget']['stop_reason']
        fresh = execute(client, worker, submit(followup=dict(task_id=revised['task_id'], intent='reanalyze_with_new_budget')))
        assert len(receipts) == 2 and receipts[-1]['request']['temperature'] == 0.5
        assert fresh['result']['budget']['operation']['used']['requests'] == 1


@pytest.mark.parametrize('followup', [
    {'intent': 'retry'}, {'task_id': 'prior', 'intent': 'reanalyze'},
    {'task_id': 'prior', 'intent': 'retry', 'budget': 100},
])
def test_followup_contract(followup):
    from pydantic import ValidationError
    from app.services.chapters.tasks import SourceAnalysisRequest

    with pytest.raises(ValidationError):
        SourceAnalysisRequest(request_id='new', followup=followup)
