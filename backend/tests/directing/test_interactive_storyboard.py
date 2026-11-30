"""The public creation entry saves an accepted complete storyboard through the new harness."""

import asyncio
import json

import httpx
import pytest

from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.canvas_urls import canvas_url
from tests.directing.test_api import client_for
from tests.directing.test_store import database


@pytest.mark.asyncio
@pytest.mark.parametrize('outcome', ['saved', 'review_warning', 'concurrent_revision'])
async def test_interactive_storyboard_protects_first_save_with_legacy_agent_disabled(tmp_path, monkeypatch, outcome):
    def disabled(*_args, **_kwargs):
        raise AssertionError('The old storyboard extraction Agent is disabled')

    def provider(request):
        payload = json.loads(request.content)
        inputs = json.loads(next(message['content'] for message in reversed(payload['messages'])
                                 if message['role'] == 'user'))
        if 'prompt_unit' in inputs:
            result = {'segments': [{'kind': 'text', 'text': '固定机位，保留对话节奏。'}],
                      'designs': [{'card_id': item['card']['id'], 'placement': 'before'} for item in inputs['designs']]}
        elif 'storyboard_draft' in inputs:
            result = {'issues': [{'kind': 'insufficient_basis', 'shot_ids': ['conversation'],
                                  'requirements': '未说明两人座位的空间关系', 'suggestion': '核对场面调度'}]
                      if outcome == 'review_warning' else []}
        else:
            assert inputs['script_text'] == '兄弟在店中交谈'
            result = {'shots': [{'id': 'conversation', 'excerpt': inputs['script_text']}]}
        content = json.dumps(result, ensure_ascii=False)
        if payload.get('stream'):
            chunk = {'id': 'fixture', 'object': 'chat.completion.chunk', 'created': 1, 'model': payload['model'],
                     'choices': [{'index': 0, 'delta': {'role': 'assistant', 'content': content}, 'finish_reason': 'stop'}]}
            return httpx.Response(200, headers={'content-type': 'text/event-stream'},
                                  text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n')
        return httpx.Response(200, json={'id': 'fixture', 'object': 'chat.completion', 'created': 1, 'model': payload['model'],
                                        'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': content},
                                                     'finish_reason': 'stop'}]})

    monkeypatch.setattr('app.task_worker.generate_script_result', disabled)
    async with database(tmp_path) as sessions, client_for(sessions) as client, httpx.AsyncClient(
        transport=httpx.MockTransport(provider),
    ) as external:
        async with sessions.begin() as db:
            db.add(Provider(id='storyboard-provider', provider_key='openai', name='fixture', base_url='https://story.test/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='storyboard-model', name='gpt-4.1', category='text', provider_id='storyboard-provider'))

        async def data(response):
            assert response.is_success, response.text
            return response.json()['data']

        chapter = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        source = await data(await client.get(chapter))
        scene = await data(await client.post(chapter + '/sequences', json={
            'title': '店内', 'position': 0, 'source_version': source['source_version'],
            'span': {'start': 0, 'end': 7},
        }))
        scenes = f"{chapter}/sequences/{scene['id']}"
        tasks = scenes + '/storyboards'
        basis = await data(await client.get(tasks + '/basis'))
        command = {'request_id': 'interactive-start', 'name': '店内分镜', 'text_model_id': 'storyboard-model',
                   'pending_modality': 'video', 'basis_token': basis['token'], 'interactive': True}
        accepted = await data(await client.post(tasks, json=command))
        replay = await data(await client.post(tasks, json=command))
        assert (replay['task_id'], replay['canvas_id']) == (accepted['task_id'], accepted['canvas_id'])
        canvas_path = canvas_url('/api/v1/studio/generation-canvases/p1/') + accepted['canvas_id']
        original = await data(await client.get(canvas_path))
        if outcome == 'concurrent_revision':
            edited = await data(await client.put(canvas_path, json={'request_id': 'manual-rename',
                'expected_revision': original['revision'], 'document': {**original['document'], 'name': '人工改名'}}))

        worker = TaskWorker(sessions, client=external)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)

        task = await data(await client.get(tasks + '/' + accepted['task_id']))
        assert task['status'] == 'succeeded', task
        [summary] = (await data(await client.get(scenes + '/canvases')))['canvases']
        canvas = await data(await client.get(canvas_path))
        if outcome == 'saved':
            assert task['review_state'] == 'passed' and task['candidate'] is None
            assert summary['applied_storyboard_task_id'] == accepted['task_id']
            assert canvas['revision'] == original['revision'] + 1
            receipt = await data(await client.post(tasks + '/' + accepted['task_id'] + '/apply', json={
                'expected_revision': original['revision'], 'overwrite_card_ids': [],
            }))
            assert receipt['revision'] == canvas['revision']
            assert receipt['document'] == canvas['document']
            document = canvas['document']
        else:
            assert summary['applied_storyboard_task_id'] is None
            assert canvas['document'].get('storyboard') is None
            assert task['pending_application']
            if outcome == 'concurrent_revision':
                assert '画布已更新' in task['error']
                assert canvas['revision'] == edited['revision']
                assert canvas['document']['name'] == '人工改名'
            else:
                assert task['review_state'] == 'warning'
                assert canvas['revision'] == original['revision']
            document = task['candidate']['document']
        assert document['storyboard']['task_id'] == accepted['task_id']
        [video] = [card for card in document['cards'] if card['type'] == 'model.video']
        assert video['prompt']['segments'][0]['text'] == '固定机位，保留对话节奏。'
