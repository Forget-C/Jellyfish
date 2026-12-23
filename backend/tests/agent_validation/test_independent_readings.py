"""同章两个独立专项的受理和采用。"""
import json
from threading import Barrier, Event
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


raw = '场记：黑衣人是林渡，此时不能露脸。'
labels = dict(classifications=[dict(excerpt=raw, category='拍摄要求')])
roster = dict(identities=[dict(unit=1, excerpt='黑衣人是林渡', name='林渡',
                              attributes=dict(kind='person'), reason='场记明示')])


@pytest.mark.parametrize('first_scope', ['classification', 'identity_reading', 'simultaneous'])
def test_parallel_readings(first_scope):
    assert not (BACKEND / '.env').exists()
    both = Barrier(2, timeout=12)
    release = Event()

    def respond(request):
        data = json.loads(request['messages'][-1]['content'])
        scope = 'classification' if 'raw_text' in data else 'identity_reading'
        both.wait()
        if first_scope != 'simultaneous' and scope != first_scope:
            assert release.wait(12)
        return json.dumps(labels if scope == 'classification' else roster)

    replies = [(respond, 'stop')] * 2
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def submit(scope, **extra):
            return client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **extra))

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        first = submit('classification').raise_for_status()
        followup = dict(intent='reanalyze_with_new_budget', task_id=first.json()['data']['task_id'])
        assert submit('identity_reading', followup=dict(followup, intent='revise')).status_code == 409
        second = submit('identity_reading', followup=followup)
        assert second.is_success, second.text
        assert submit('classification').status_code == submit('identity_reading').status_code == 409
        worker = launch()
        ordered = (first, second) if first_scope == 'classification' else (second, first)
        try:
            early = execute(client, worker, ordered[0])
        finally:
            release.set()
        for task in (early, execute(client, worker, ordered[1])):
            assert task['status'] == 'succeeded' and task['result']['applied'], task
        assert len(receipts) == 2
        payloads = [json.loads(item['request']['messages'][-1]['content']) for item in receipts]
        assert any(item.get('raw_text') == raw for item in payloads)
        assert any(item.get('units') == [dict(unit=1, text=raw)] for item in payloads)
        chapter = read()
        label, = chapter['source_classifications']
        assert label['category'] == '拍摄要求' and label['excerpt'] == raw
        identity, = chapter['understanding']['identity_reading']['identities']
        assert identity['name'] == '林渡' and not identity['evidence']
        assert raw[identity['start']:identity['end']] == '黑衣人是林渡'


@pytest.mark.parametrize('first_scope', ['identity_reading', 'classification'])
def test_draft_specialists_survive_save(first_scope):
    assert not (BACKEND / '.env').exists()
    scopes = dict(identity_reading=roster, classification=labels)
    ordered = [first_scope, next(key for key in scopes if key != first_scope)]
    replies = [(json.dumps(scopes[key]), 'stop') for key in ordered]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        worker = launch()
        url = '/api/v1/studio/chapters'
        draft_id = str(uuid4())
        body = dict(project_id='project', raw_text=raw, draft_id=draft_id)
        for scope in ordered:
            accepted = client.post(url + '/drafts/analysis/tasks', json=dict(body, request_id=str(uuid4()), scope=scope))
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded', task
            result = task['result']
            body.update(previous_task_id=task['task_id'], source_classifications=result['classifications'],
                        followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
        assert len(receipts) == 2
        client.post(url, json=dict(project_id='project', raw_text=raw, id=draft_id, index=2, title='混合稿',
            source_classifications=result['classifications'],
            draft_analysis=dict(task_id=task['task_id'], draft_id=draft_id))).raise_for_status()
        chapter = client.get(url + '/' + draft_id).raise_for_status().json()['data']
        assert chapter['source_classifications'][0]['excerpt'] == raw
        assert chapter['understanding']['identity_reading']['identities'][0]['name'] == '林渡'
        assert chapter['understanding']['analyzed']


@pytest.mark.parametrize('failure', ['classification', 'identity_reading', 'omission'])
def test_failed_specialist_preserves_success(failure):
    assert not (BACKEND / '.env').exists()
    search = dict(type='function', id='verify', function=dict(name='search_source',
                  arguments=json.dumps(dict(query='林渡'))))
    replies = [(json.dumps(labels), 'stop'), ([search], 'tool_calls'), (json.dumps(roster), 'stop')]
    if failure == 'classification':
        replies[0] = (None, 400)
    elif failure == 'identity_reading':
        replies[-1] = (None, 400)
    else:
        replies[-1] = (json.dumps(dict(identities=[])), 'stop')
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        extra = {}
        for scope in ('classification', 'identity_reading'):
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **extra))
            task = execute(client, worker, accepted)
            extra = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
            if scope == failure or (scope == 'identity_reading' and failure == 'omission'):
                assert task['status'] == 'failed' and task['error']
            else:
                assert task['status'] == 'succeeded' and task['result']['applied']
        assert len(receipts) == 3
        assert json.loads(receipts[1]['request']['messages'][-1]['content'])['units'] == [dict(unit=1, text=raw)]
        feedback = json.loads(receipts[2]['request']['messages'][-1]['content'])
        assert feedback['matches'][0]['context'] == raw
        chapter = read()
        if failure == 'classification':
            assert not chapter['source_classifications']
            assert chapter['understanding']['identity_reading']['identities'][0]['name'] == '林渡'
        else:
            assert chapter['source_classifications'][0]['excerpt'] == raw
            assert not chapter['understanding'].get('identity_reading')
