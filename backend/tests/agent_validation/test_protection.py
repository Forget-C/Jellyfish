"""在真实请求抵达回环提供方后、响应返回之前执行人工操作。"""
from uuid import uuid4

from .controlled import CHAPTER, analyze
from .handover import candidate, inputs


def test_cancel_refresh():
    def cancel(client, task, _chapter):
        client.post(task + '/cancel', json={}).raise_for_status()

    prior = candidate()
    prior['classifications'][0]['events'][0]['action'] = '原有事件'
    with analyze(inputs(True), candidate(), shared=True, merge_owner=True, prior_answer=prior, during=cancel) as run:
        assert run.before == run.after
        assert run.after['understanding']['events'][0]['action'] == '原有事件'
        assert run.result['status'] == 'cancelled'
        assert set(run.result['result']) == {'budget'}
        assert run.result['result']['budget']['task']['used']['requests'] == 1


def test_manual_merge():
    def merge(client, _task, chapter):
        people = chapter['source_identities'] + [dict(id='owner', name='工程师', start=11, end=14,
                                                    excerpt='工程师', source='manual', mentioned_only=True)]
        change = dict(source='owner', target='person-0', reason='两处工程师指同一人')
        draft = dict(source_identities=people, identity_changes=[change])
        preview = client.post(CHAPTER + '/identity-preview', json=draft).raise_for_status().json()['data']
        change['confirmation'] = preview['confirmation']
        client.patch(CHAPTER, json=dict(draft, expected_basis_version=chapter['basis_version'])).raise_for_status()

    with analyze(inputs(True), candidate(), shared=True, during=merge) as run:
        assert run.after['manual_decisions'] != run.before['manual_decisions']
        assert not (run.result['result'] or {}).get('applied')
        assert not run.after['understanding'].get('events')


def test_abandoned_local_draft():
    draft = str(uuid4())
    active = str(uuid4())

    def leave(client, _task, _chapter):
        # 未保存草稿仅在本地，切走后没有服务端草稿保存操作。
        assert client.get('/api/v1/studio/chapters/' + draft).status_code == 404
        clients.append(client)

    clients = []
    with analyze(inputs(True), candidate(), shared=True, draft_id=draft, during=leave) as run:
        assert run.before == run.after
        result = run.result['result']
        assert result['draft_id'] == draft
        assert clients[0].get('/api/v1/studio/chapters/' + draft).status_code == 404
        save = dict(raw_text=run.before['raw_text'], source_classifications=result['classifications'],
                    expected_basis_version=run.before['basis_version'],
                    draft_analysis=dict(draft_id=active, task_id=run.result['task_id']))
        assert clients[0].patch(CHAPTER, json=save).status_code == 409


def test_decline_extension_preserves_accepted_draft():
    import json
    from tests.simplification_baseline import BACKEND, wait_for, workload
    from .controlled import provider

    assert not (BACKEND / '.env').exists()
    env = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': '{"operation":{"requests":1}}'}
    method = dict(type='function', id='method', function=dict(name='load_source_method', arguments='{}'))
    rounds = [([method], 'tool_calls'), (json.dumps(candidate(), ensure_ascii=False), 'stop')]
    with workload(iter(rounds), worker_env=env, provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        endpoint = CHAPTER + '/analysis/tasks'
        tasks = '/api/v1/film/tasks/'
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                       expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        initial = get(CHAPTER)
        history = get(CHAPTER + '/history')
        worker = launch()
        request = dict(request_id=str(uuid4()), interactive=True)
        key = client.post(endpoint, json=request).raise_for_status().json()['data']['task_id']
        path = tasks + key
        wait_for(worker, lambda: get(path + '/status')['stage'] == 'awaiting_source_answer')
        pending = get(path + '/result')['result']['pending']
        assert pending['resource'] == 'requests'
        worker.terminate()
        worker.wait(timeout=10)
        draft = str(uuid4())
        accepted = client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=dict(
            request_id=str(uuid4()), project_id='project', chapter_id='chapter', draft_id=draft,
            raw_text=inputs().raw_text)).raise_for_status().json()['data']
        other = tasks + accepted['task_id']
        assert get(path + '/result')['result']['pending'] == pending and len(receipts) == 1
        decision = dict(task_id=key, question_id=pending['id'], action='reject')
        client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision)).raise_for_status()
        assert get(other + '/status')['status'] == 'queued'
        worker = launch()
        late = dict(decision, action='extend', amount=1)
        assert client.post(endpoint, json=dict(request_id=str(uuid4()), decision=late)).status_code == 409
        assert client.post(endpoint, json=request).raise_for_status().json()['data']['task_id'] == key
        wait_for(worker, lambda: get(other + '/status')['stage'] == 'finished')
        assert get(other + '/result')['result']['draft_id'] == draft
        assert get(path + '/result')['error_code'] == 'source_rejected'
        assert len(receipts) == 2 and get(CHAPTER) == initial and get(CHAPTER + '/history') == history
