"""The public creation entry saves an accepted complete storyboard through the new harness."""

import asyncio
import json

import httpx
import pytest
from sqlalchemy import update

from app.models.llm import Model, Provider
from app.models.task import Task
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

            # Upgrade a terminal row that predates conversation storage.
            async with sessions.begin() as db:
                await db.execute(update(Task).where(Task.id == accepted['task_id']).values(storyboard_interaction=None))
            old_chat = f"/api/v1/studio/chat/sessions/storyboard/{accepted['task_id']}/snapshot"
            [message] = (await data(await client.get(old_chat)))['history']['messages']
            assert message['role'] == 'assistant' and message['text'] == '分镜已通过审查并保存。'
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


@pytest.mark.asyncio
@pytest.mark.parametrize('action', ['agree', 'reject', 'opinion', 'blocked', 'auto', 'structure'])
async def test_interactive_storyboard_answers_resume_the_same_draft(tmp_path, monkeypatch, action):
    """A task accepts a decision through the shared transport and finishes on its original canvas."""
    def disabled(*_args, **_kwargs):
        raise AssertionError('The old storyboard extraction Agent is disabled')

    draft_requests = []

    def provider(request):
        payload = json.loads(request.content)
        messages = payload['messages']
        inputs = json.loads(next(message['content'] for message in reversed(messages) if message['role'] == 'user'))
        corrected = {'agree': '两人面对面坐在桌旁。', 'reject': '两人在桌边相对站立。', 'opinion': '两人靠窗交谈。',
                     'auto': '两人在店中交谈。', 'structure': '保持原地交谈。'}
        draft_without_association = {'missed_objects': [{'id': 'brothers', 'kind': 'character', 'name': '兄弟', 'excerpt': '兄弟'}],
            'shots': [{'id': 'conversation', 'excerpt': '兄弟在店中交谈', 'designs': [{
                'id': 'blocking', 'card_type': 'direction.blocking', 'object_id': 'brothers',
                'fields': {'position': {'state': 'proposal', 'text': '保持原地交谈。'}}}]}]}
        if 'mode' in inputs and not any(key in inputs for key in ('prompt_unit', 'storyboard_draft', 'structure_resume')):
            draft_requests.append(inputs['script_text'])
        call = None
        if payload.get('tools'):
            if any(message['role'] == 'tool' for message in messages):
                result = '已处理分镜。'
            elif action in ('auto', 'structure') or inputs.get('answer') and action != 'blocked':
                if action == 'opinion':
                    assert inputs['answer']['opinion'] == '请让两人靠窗交谈。'
                call = ('repair_storyboard_issue', {'issue': 0, 'approach': corrected[action]})
            else:
                call = ('ask_storyboard_question', {'issue': 0, 'question': '两人要坐下交谈吗？',
                    'suggestion': '两人面对面坐在桌旁。'})
        elif 'repair_targets' in inputs:
            assert inputs['repair_approach'] == corrected[action]
            assert inputs['rejected_approaches'] == ([corrected['agree']] if action == 'reject' else [])
            result = {'edits': [{'shot_id': 'conversation', 'field_id': 'narrative_role', 'text': corrected[action]}]}
        elif 'prompt_unit' in inputs:
            result = {'segments': [{'kind': 'text', 'text': '固定机位，保留对话节奏。'}],
                      'designs': [{'card_id': item['card']['id'], 'placement': 'before'} for item in inputs['designs']]}
        elif 'storyboard_draft' in inputs:
            shot = inputs['storyboard_draft']['shots'][0]
            passed = shot['object_ids'] == ['brothers'] if action == 'structure' else shot['narrative_role']['text'] in corrected.values()
            result = {'issues': [] if passed else [{
                'kind': 'conflict', 'shot_ids': ['conversation'], 'requirements': '交谈站位矛盾',
                'suggestion': '确认两人站位', 'repair_targets': [
                    {'shot_id': 'conversation', 'field_id': 'narrative_role'}],
            }]}
        elif action == 'structure':
            result = draft_without_association
            if 'structure_resume' in inputs:
                assert inputs['structure_resume']['selected_option']['instruction'] == corrected['structure']
                result['shots'][0]['object_ids'] = ['brothers']
        else:
            result = {'shots': [{'id': 'conversation', 'excerpt': inputs['script_text'],
                'narrative_role': {'state': 'proposal', 'text': '两人同时坐下和站立。'}}]}
        message = {'role': 'assistant', 'content': None if call else json.dumps(result, ensure_ascii=False) if isinstance(result, dict) else result}
        if call:
            message['tool_calls'] = [{'id': 'call_storyboard', 'type': 'function',
                'function': {'name': call[0], 'arguments': json.dumps(call[1], ensure_ascii=False)}}]
        if payload.get('stream'):
            if call:
                message['tool_calls'][0]['index'] = 0
            chunk = {'id': 'fixture', 'object': 'chat.completion.chunk', 'created': 1, 'model': payload['model'],
                     'choices': [{'index': 0, 'delta': message, 'finish_reason': 'tool_calls' if call else 'stop'}]}
            return httpx.Response(200, headers={'content-type': 'text/event-stream'},
                                  text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n')
        return httpx.Response(200, json={'id': 'fixture', 'object': 'chat.completion', 'created': 1, 'model': payload['model'],
                     'choices': [{'index': 0, 'message': message, 'finish_reason': 'tool_calls' if call else 'stop'}]})

    monkeypatch.setattr('app.task_worker.generate_script_result', disabled)
    async with database(tmp_path) as sessions, client_for(sessions) as client, httpx.AsyncClient(
        transport=httpx.MockTransport(provider),
    ) as external:
        async with sessions.begin() as db:
            db.add(Provider(id='storyboard-provider', provider_key='openai', name='fixture', base_url='https://story.test/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='storyboard-model', name='gpt-4.1', category='text', provider_id='storyboard-provider'))

        def data(response):
            assert response.is_success, response.text
            return response.json()['data']

        chapter = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        source = data(await client.get(chapter))
        scene = data(await client.post(chapter + '/sequences', json={
            'title': '店内', 'position': 0, 'source_version': source['source_version'], 'span': {'start': 0, 'end': 7},
        }))
        scenes = f"{chapter}/sequences/{scene['id']}"
        tasks = scenes + '/storyboards'
        basis = data(await client.get(tasks + '/basis'))
        accepted = data(await client.post(tasks, json={'request_id': 'interactive-question', 'name': '店内分镜',
            'text_model_id': 'storyboard-model', 'pending_modality': 'video', 'basis_token': basis['token'], 'interactive': True}))
        task_id, canvas_id = accepted['task_id'], accepted['canvas_id']
        chat = f'/api/v1/studio/chat/sessions/storyboard/{task_id}'
        canvas_path = canvas_url('/api/v1/studio/generation-canvases/p1/') + canvas_id
        worker = TaskWorker(sessions, client=external)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            if action not in ('auto', 'structure'):
                assert data(await client.get(canvas_path))['document'].get('storyboard') is None
                snapshot = data(await client.get(chat + '/snapshot'))
                question = snapshot['history']['pending_question']
                assert question['question'] == '两人要坐下交谈吗？'
                assert question['shot_ids'] == ['conversation']
                answer = {'question_id': question['id'], 'draft_revision': question['draft_revision'],
                          'action': 'reject' if action == 'blocked' else action}
                if action == 'opinion':
                    answer['opinion'] = '请让两人靠窗交谈。'
                answer_path = chat + f'/turns/{task_id}/answer'
                assert (await client.post(answer_path, json={**answer, 'draft_revision': 'stale'})).status_code == 409
                assert (await client.post(chat + '/turns/another-task/answer', json=answer)).status_code == 404
                assert (await client.post(chat + '/turns', json={'text': 'arbitrary message'})).status_code == 405
                receipt = data(await client.post(answer_path, json=answer))
                assert receipt['turn_id'] == task_id
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
        assert draft_requests == ['兄弟在店中交谈']
        history = data(await client.get(chat + '/snapshot'))['history']
        assert history.get('pending_question') is None
        assert [message['role'] for message in history['messages']] == (
            ['assistant'] if action in ('auto', 'structure') else ['user', 'assistant'])
        assert all(call['duration_ms'] >= 0 for call in history['tool_calls'] if call['state'] == 'completed')
        event_stream = await client.get(chat + '/events?follow=false')
        assert event_stream.is_success and 'event: storyboard.message' in event_stream.text
        assert 'event: tool.started' in event_stream.text
        generic = data(await client.get(f'/api/v1/film/tasks/{task_id}/result'))
        assert 'storyboard_interaction' not in generic and 'resume' not in generic['result']

        task = data(await client.get(tasks + '/' + task_id))
        [summary] = data(await client.get(scenes + '/canvases'))['canvases']
        canvas = data(await client.get(canvas_path))
        if action == 'blocked':
            assert '已经收到答复' in history['messages'][-1]['text']
            assert task['review_state'] == 'conflict' and task['candidate']
            assert summary['applied_storyboard_task_id'] is None
            assert canvas['document'].get('storyboard') is None
        else:
            assert task['status'] == 'succeeded' and task['review_state'] == 'passed'
            assert summary['applied_storyboard_task_id'] == task_id
            assert canvas['document']['storyboard']['task_id'] == task_id
