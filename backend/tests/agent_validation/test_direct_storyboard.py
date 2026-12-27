"""非交互生成的候选和画布写入权限。"""
import json

import pytest

from .controlled import BACKEND, CHAPTER, task_cap, wait_for, workload
from .shooting_baseline import DIRECTING, stream_provider

SOURCE = '兄弟在店中交谈'


@pytest.mark.parametrize('case', ['correct', 'limit', 'choice'])
def test_direct_candidate(case):
    limit = 1 if case == 'limit' else None
    assert not (BACKEND / '.env').exists()

    def reply(request):
        assert not request.get('tools')
        if case == 'choice':
            if len(receipts) == 1:
                return json.dumps(dict(shots=[dict(id='conversation', excerpt=SOURCE, object_ids=['unknown'])]))
            return json.dumps(dict(structure_choices=[], reason='无法确认是哪位兄弟'))
        if limit or len(receipts) == 3:
            return '{}'
        if 'storyboard_draft' in request['messages'][-1]['content']:
            return json.dumps(dict(issues=[]))
        return json.dumps(dict(shots=[dict(id='conversation', excerpt=SOURCE)]))

    with workload(reply, worker_env=task_cap(limit), provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        scene = client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'],
            span=dict(start=0, end=len(SOURCE)))).raise_for_status().json()['data']
        path = DIRECTING + '/sequences/' + scene['id']
        tasks = path + '/storyboards'
        client.patch('/api/v1/llm/models/model', json=dict(capability_profile=dict(tool_calling=False))).raise_for_status()
        command = dict(request_id='direct', name='店内分镜', text_model_id='model', pending_modality='video',
                       basis_token=get(tasks + '/basis')['token'])
        response = client.post(tasks, json=command)
        assert response.status_code == 200, response.text
        accepted = response.json()['data']
        task = accepted['task_id']
        canvas = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'
        initial = get(canvas)
        worker = launch()
        detail = tasks + '/' + task
        wait_for(worker, lambda: get(detail)['status'] in ('failed', 'succeeded'))
        result = get(detail)
        print(task, result.get('error'), [r['size'] for r in receipts])
        assert get(canvas)['revision'] == initial['revision']
        assert get(canvas)['document'] == initial['document']
        assert get('/api/v1/film/tasks/' + task + '/result')['usage']['plan']['requests'] == len(receipts)
        if case == 'choice':
            assert len(receipts) == 2 and result['status'] == 'failed', result
            assert not result.get('candidate') and not result.get('interactive')
            assert '无法确认是哪位兄弟' in result['structure_issues'], result
            assert '草稿' in result['error'] and '无法继续' in result['error']
            return
        if limit:
            assert len(receipts) == 1 and result['status'] == 'failed'
            assert not result.get('candidate')
            return
        assert len(receipts) == 2 and result['candidate'] and not result.get('interactive')
        assert json.loads(receipts[0]['request']['messages'][1]['content'])['mode'] == 'complete'

        saved = client.post(detail + '/apply', json=dict(
            expected_revision=initial['revision'], overwrite_card_ids=[])).raise_for_status().json()['data']
        assert saved['document']['storyboard']['task_id'] == task
        target = path + '/canvases/' + accepted['canvas_id'] + '/storyboards'
        reextract = dict(request_id='again', mode='faithful', text_model_id='model', pending_modality='video')
        assert client.post(target, json=dict(reextract, interactive=True)).status_code == 422
        other = client.post(target, json=reextract).raise_for_status().json()['data']['task_id']
        wait_for(worker, lambda: get(tasks + '/' + other)['status'] in ('failed', 'succeeded'))
        candidate = get(tasks + '/' + other)
        print(other, candidate.get('error'), [r['size'] for r in receipts])
        assert candidate['candidate'] and candidate['pending_application']
        assert get(canvas)['document'] == saved['document']
        assert get(canvas)['revision'] == saved['revision']
        assert get('/api/v1/film/tasks/' + other + '/result')['usage']['plan']['requests'] == len(receipts) - 2 == 3
        assert json.loads(receipts[2]['request']['messages'][1]['content'])['mode'] == 'faithful'
        assert '只修正' in receipts[3]['request']['messages'][-1]['content']
