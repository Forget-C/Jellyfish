"""Crash and restart the actual Worker while the API and provider stay up."""
import json
from threading import Event
from uuid import uuid4

from tests.simplification_baseline import BACKEND, wait_for, workload

from .controlled import CHAPTER, analyze, provider
from .handover import candidate, inputs


def test_unknown():
    release = Event()

    def hold(_request):
        release.wait(30)
        return '{}'

    assert not (BACKEND / '.env').exists()
    with workload(iter([(hold, 'stop')]), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                      expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4())))
        task_id = accepted.raise_for_status().json()['data']['task_id']
        task = '/api/v1/film/tasks/' + task_id
        worker = launch()
        try:
            wait_for(worker, lambda: bool(receipts))
            worker.kill()
            worker.wait(timeout=10)
        finally:
            release.set()
        worker = launch()
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded', 'cancelled'})
        result = get(task + '/result')
        assert result['task_id'] == task_id
        assert len(receipts) == 1
        assert result['status'] == 'failed' and '重复计费' in str(result)
        report = result['result']['budget']
        assert report['pending_output'] == report['operation']['used']['output'] > 0
        for layer in ('task', 'operation'):
            view = report[layer]
            assert view['unknown']['output'] == view['reserved']['output'] == report['pending_output']
            assert view['settled']['input'] == view['settled']['output'] == 0
            assert view['unknown']['input'] == view['used']['input'] > 0
            assert view['balance']['output'] == view['limits']['output']
        assert report['task']['remaining']['output'] < report['task']['balance']['output']
        assert report['task']['used']['requests'] == report['operation']['used']['requests'] == 1
        assert not (get(CHAPTER)['understanding'] or {}).get('analyzed')


def run_dispatch(point, change=None):
    answer = '{}' if change == 'invalid' else json.dumps(candidate(), ensure_ascii=False)

    def measured(receipts, case):
        return provider(receipts, case, usage=dict(prompt_tokens=240, completion_tokens=75, total_tokens=315))

    assert not (BACKEND / '.env').exists()
    with workload(iter([(answer, 'stop')]), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=measured) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                      expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4())))
        task_id = accepted.raise_for_status().json()['data']['task_id']
        task = '/api/v1/film/tasks/' + task_id
        if point:
            assert launch(interrupt=point).wait(timeout=35) == 81
            assert len(receipts) == int(point == 'return')
            assert get(task + '/status')['status'] == 'running'
        if change == 'cancel':
            client.post(task + '/cancel', json={}).raise_for_status()
        if change == 'source':
            client.patch(CHAPTER, json=dict(raw_text='已替换正文。',
                                         expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        if change == 'model':
            client.patch('/api/v1/llm/models/model', json=dict(name='other')).raise_for_status()
        worker = launch()
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded', 'cancelled'})
        result = get(task + '/result')
        assert result['task_id'] == task_id
        if change == 'cancel':
            assert result['status'] == 'cancelled' and len(receipts) == int(point == 'return')
            assert not (get(CHAPTER)['understanding'] or {}).get('analyzed')
            if receipts:
                assert result['result']['budget']['task']['used']['requests'] == 1
            return
        if change == 'source':
            assert len(receipts) == int(point == 'return')
            assert result['status'] == 'failed' and '依据' in result['error']
            assert not (get(CHAPTER)['understanding'] or {}).get('analyzed')
            return
        assert len(receipts) == 1
        report = result['result']['budget']
        assert report['pending_output'] == 0
        for scope in ('task', 'operation'):
            used = report[scope]['used']
            assert (used['requests'], used['input'], used['output']) == (1, 240, 75)
        if change:
            assert result['error_code'] == ('chapter_model_changed' if change == 'model' else 'directing_output_invalid')
            assert not (get(CHAPTER)['understanding'] or {}).get('analyzed')
            return
        assert result['status'] == 'succeeded' and result['result']['applied'], result
        return get(CHAPTER)['understanding']['events']


def test_dispatch():
    expected = run_dispatch(None)
    assert expected and run_dispatch('call') == expected
    assert run_dispatch('return') == expected


def test_changed_model():
    run_dispatch('return', 'model')


def test_changed_source():
    run_dispatch('return', 'source')
    run_dispatch('call', 'source')


def test_rejected():
    with analyze(inputs(), None, delivery='error', shared=True) as run:
        assert run.result['error_code'] == 'submission_failed'


def test_invalid_response():
    run_dispatch('return', 'invalid')


def test_revoked():
    run_dispatch('call', 'cancel')
    run_dispatch('return', 'cancel')
