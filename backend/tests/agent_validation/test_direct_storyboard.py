"""分镜生成的候选、结构纠错和画布写入权限。"""
from functools import partial
import json

import pytest

from .controlled import BACKEND, CHAPTER, task_cap, wait_for
from .storyboard_receipts import storyboard_workload
from .shooting_baseline import DIRECTING, stream_provider

SOURCE = '兄弟在店中交谈'


@pytest.mark.parametrize('case', ['correct', 'limit', 'choice', 'reference', 'interactive', 'rewrite', 'duplicate', 'fenced', 'partial_usage'])
def test_direct_candidate(case):
    limit = 1 if case == 'limit' else None
    assert not (BACKEND / '.env').exists()

    interactive = case == 'interactive'

    def reply(request):
        if request.get('tools') and interactive:
            if request['messages'][-1]['role'] == 'tool':
                return '已处理分镜。'
            return [dict(id='repair', type='function', function=dict(name='repair_storyboard_issue',
                         arguments=json.dumps(dict(issue=0, approach='删除镜头中没有依据的引用。'))))]
        if case in ('fenced', 'partial_usage'):
            if len(receipts) == 1:
                return '```json\n' + json.dumps(dict(shots=[dict(id='conversation', excerpt=SOURCE)])) + '\n```'
            return json.dumps(dict(issues=[]))
        if case == 'duplicate' and len(receipts) == 1:
            return json.dumps(dict(shots=[dict(id='one', excerpt=SOURCE)] * 2))
        if case in ('reference', 'interactive', 'rewrite', 'duplicate'):
            if len(receipts) == 1:
                return json.dumps(dict(shots=[dict(id='conversation', excerpt=SOURCE, object_ids=['unknown'])]))
            if 'storyboard_draft' in request['messages'][-1]['content']:
                return json.dumps(dict(issues=[]))
            return json.dumps(dict(shots=[dict(id='new' if case == 'rewrite' else 'conversation', excerpt=SOURCE)]))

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

    handler = stream_provider
    if case == 'partial_usage':
        handler = partial(stream_provider, usage=[
            dict(prompt_tokens=0, prompt_tokens_details=dict(cached_tokens=9)),
            dict(prompt_tokens=20, completion_tokens=0, total_tokens=20, prompt_tokens_details=dict(cached_tokens=4)),
        ])
    with storyboard_workload(reply, worker_env=task_cap(limit), provider_handler=handler) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        scene = client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'],
            span=dict(start=0, end=len(SOURCE)))).raise_for_status().json()['data']
        path = DIRECTING + '/sequences/' + scene['id']
        tasks = path + '/storyboards'
        if not interactive:
            client.patch('/api/v1/llm/models/model', json=dict(capability_profile=dict(tool_calling=False))).raise_for_status()
        command = dict(request_id='direct', interactive=interactive, name='店内分镜', text_model_id='model', pending_modality='video',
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
        receipt = get('/api/v1/film/tasks/' + task + '/result')['usage']
        usage = receipt['plan']
        assert usage['requests'] == len(receipts)
        if case in ('interactive', 'reference', 'rewrite'):
            assert usage['corrections'] == 1
            assert receipt['stages']['semantic']['requests'] == 1, receipt['stages']
        if interactive:
            assert result['review_state'] == 'passed', result['error']
            assert get(canvas)['revision'] == initial['revision'] + 1
            assert 'shots.0.object_ids' in receipts[2]['request']['messages'][-1]['content']
            return
        assert get(canvas)['revision'] == initial['revision']
        assert get(canvas)['document'] == initial['document']
        if case in ('fenced', 'partial_usage'):
            if case == 'partial_usage':
                print(receipt)
                assert usage['input_tokens'] == 20 and usage['estimated_input'] == 0
                assert usage['output_tokens'] == 0 and usage['estimated_output'] > 0
                assert usage['cached_tokens'] == receipt['stages']['initial']['cached_tokens'] == 4
            assert usage['corrections'] == 0 and len(receipts) == 2 and result['candidate']
            return
        if case in ('duplicate', 'rewrite'):
            assert not result['candidate'] and result['status'] == 'failed'
            assert len(receipts) == (1 if case == 'duplicate' else 2)
            return
        if case == 'reference':
            assert 'shots' in receipts[1]['request']['messages'][-1]['content']
            assert result['candidate'] and result['review_state'] == 'passed'
            assert len(receipts) == 3
            return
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
        retried = get('/api/v1/film/tasks/' + other + '/result')['usage']
        assert retried['plan']['requests'] == len(receipts) - 2 == 3
        assert retried['stages']['structure']['requests'] == 1
        assert json.loads(receipts[2]['request']['messages'][1]['content'])['mode'] == 'faithful'
        assert '只修正' in receipts[3]['request']['messages'][-1]['content']

        application = tasks + '/' + other
        choice = dict(expected_revision=saved['revision'], overwrite_card_ids=[])

        def submit(action):
            response = client.post(application + '/' + action, json=choice)
            assert response.status_code == 200, response.text
            return response.json()['data']

        assert submit('diff') == submit('diff')
        assert submit('receipt') is None
        assert get(canvas) == saved
        # A separate save after preview invalidates the old command.
        document = get(canvas)['document']
        document['cards'].append(dict(type='content.text', id='manual', text='保留笔记'))
        client.put(canvas, json=dict(request_id='edit', expected_revision=saved['revision'],
                                     document=document)).raise_for_status()
        edited = get(canvas)
        note = next(card for card in edited['document']['cards'] if card['id'] == 'manual')
        for action in ('diff', 'apply'):
            assert client.post(application + '/' + action, json=choice).status_code == 409
        assert submit('receipt') is None
        assert get(canvas) == edited
        choice['expected_revision'] = edited['revision']
        assert submit('diff')
        applied = submit('apply')
        assert note in applied['document']['cards']
        assert applied['revision'] == edited['revision'] + 1
        assert applied['document']['storyboard']['task_id'] == other
        assert submit('receipt') == submit('apply') == applied == get(canvas)
        assert len(receipts) == 5
