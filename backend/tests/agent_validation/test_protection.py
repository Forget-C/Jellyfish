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
