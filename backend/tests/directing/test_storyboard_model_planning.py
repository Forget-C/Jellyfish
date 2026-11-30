"""Model planning exercises the same public creation and Worker path as the workbench."""

import asyncio
import json
from copy import deepcopy

import httpx
import pytest

from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.canvas_urls import canvas_url
from tests.directing.test_api import client_for
from tests.directing.test_store import database


def data(response):
    assert response.is_success, response.text
    return response.json()['data']


@pytest.mark.asyncio
@pytest.mark.parametrize('scenario', ['split', 'mode_error', 'retained', 'changed_design'])
async def test_interactive_storyboard_uses_mode_specific_seconds(tmp_path, monkeypatch, scenario):
    """A global ten-second allowance cannot stand in for the intended video mode."""
    def disabled(*_args, **_kwargs):
        pytest.fail('The old storyboard extraction Agent is disabled')

    first, second = '兄弟走到桌边站定。', '两人面对面交谈。'
    source_text = first + second
    calls = []
    mode_error = scenario == 'mode_error'
    design_only = scenario in ('retained', 'changed_design')
    state = {'position': '桌边', 'facing': '彼此', 'held_objects': '无', 'motion': '停在原处', 'sound': '保留店内底噪'}

    def provider(request):
        payload = json.loads(request.content)
        inputs = json.loads(next(message['content'] for message in reversed(payload['messages'])
                                 if message['role'] == 'user'))
        calls.append(inputs)
        if 'organization_inputs' in inputs:
            result = {'shots': [{'id': 'conversation', 'segments': [
                {'id': 'arrival', 'excerpt': first, 'seconds': 6 if mode_error else 5, 'ratio': '16:9',
                 'resolution': '720p', 'mode': 'text_to_video', 'end_state': state},
                {'id': 'dialogue', 'excerpt': second, 'seconds': 4 if mode_error else 5, 'ratio': '16:9',
                 'resolution': '720p', 'mode': 'first_frame', 'start_state': state, 'cut_reason': '站定后开始交谈'},
            ]}]}
        elif 'prompt_unit' in inputs:
            result = {'segments': [{'kind': 'text', 'text': inputs['prompt_unit'].get('excerpt', inputs['script_text'])}],
                      'designs': [{'card_id': item['card']['id'], 'placement': 'before'} for item in inputs['designs']]}
        elif 'storyboard_draft' in inputs:
            result = {'issues': []}
        else:
            assert inputs['script_text'] == source_text
            result = {'shots': [{'id': 'conversation', 'excerpt': source_text, 'estimated_seconds': 10}]}
        content = json.dumps(result, ensure_ascii=False)
        if payload.get('stream'):
            chunk = {'id': 'fixture', 'object': 'chat.completion.chunk', 'created': 1, 'model': payload['model'],
                     'choices': [{'index': 0, 'delta': {'role': 'assistant', 'content': content}, 'finish_reason': 'stop'}]}
            return httpx.Response(200, headers={'content-type': 'text/event-stream'},
                                  text='data: ' + json.dumps(chunk) + '\n\ndata: [DONE]\n\n')
        return httpx.Response(200, json={'id': 'fixture', 'object': 'chat.completion', 'created': 1, 'model': payload['model'],
                                        'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': content},
                                                     'finish_reason': 'stop'}]})

    monkeypatch.setattr('app.task_worker.generate_script_result', disabled)
    async with database(tmp_path) as sessions, client_for(sessions) as client, httpx.AsyncClient(
        transport=httpx.MockTransport(provider),
    ) as external:
        async with sessions.begin() as db:
            db.add_all([Provider(id='planning-text', provider_key='openai', name='text', base_url='https://story.test/v1', api_key='test'),
                        Provider(id='planning-video', provider_key='vidu', name='video', base_url='https://video.test', api_key='test')])
            await db.flush()
            db.add_all([Model(id='planning-llm', name='gpt-4.1', category='text', provider_id='planning-text'),
                        Model(id='planning-vidu', name='viduq2-pro', category='video', provider_id='planning-video',
                              capability_profile={'video_modes': {mode: {
                                  'ratios': ['16:9'],
                                  'duration_by_resolution': {'720p': [5]},
                              } for mode in ('text_to_video', 'first_frame')}})])
        chapter = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        data(await client.patch('/api/v1/studio/chapters/ch1', json={'raw_text': source_text}))
        source = data(await client.get(chapter))
        scene = data(await client.post(chapter + '/sequences', json={
            'title': '店内', 'position': 0, 'source_version': source['source_version'], 'span': {'start': 0, 'end': len(source_text)},
        }))
        tasks = f"{chapter}/sequences/{scene['id']}/storyboards"
        basis = data(await client.get(tasks + '/basis'))
        accepted = data(await client.post(tasks, json={'request_id': 'plan-model', 'name': '分镜',
            'text_model_id': 'planning-llm', **({} if design_only else {'production_model_id': 'planning-vidu'}),
            'pending_modality': 'video', 'basis_token': basis['token'], 'interactive': True}))
        if scenario == 'split':
            # Worker planning must still obey the admission snapshot after the model changes.
            async with sessions.begin() as db:
                model = await db.get(Model, 'planning-vidu')
                model.capability_profile = {'video_modes': {'text_to_video': {'duration_by_resolution': {'720p': [5, 10]}}}}
        worker = TaskWorker(sessions, client=external)
        async def run_worker():
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())

        canvas_path = canvas_url('/api/v1/studio/generation-canvases/p1/') + accepted['canvas_id']
        try:
            await run_worker()
            if design_only:
                task_path = tasks + '/' + accepted['task_id']
                source_task = data(await client.get(task_path))
                design = data(await client.get(canvas_path))
                assert source_task['production_base_revision'] == design['revision']
                [draft_shot] = design['document']['storyboard']['shots']
                assert draft_shot['estimated_seconds'] == 10
                [draft_video] = [card for card in design['document']['cards'] if card['type'] == 'model.video']
                assert draft_video['model_id'] is None and draft_video['config']['seconds'] is None
                assert not any('organization_inputs' in request for request in calls)
                if scenario == 'changed_design':
                    draft_video['config']['seconds'] = 5
                    edited = data(await client.put(canvas_path, json={'request_id': 'edited-design',
                        'expected_revision': design['revision'], 'document': design['document']}))
                    refused = await client.post(task_path + '/production', json={'request_id': 'plan-saved',
                        'expected_revision': edited['revision'], 'production_model_id': 'planning-vidu'})
                    assert refused.status_code == 409 and '已修改' in refused.text
                    return
                command = {'request_id': 'plan-saved', 'expected_revision': design['revision'],
                           'production_model_id': 'planning-vidu'}
                submitted = data(await client.post(task_path + '/production', json=command))
                assert submitted['canvas_id'] == accepted['canvas_id']
                assert submitted['task_id'] != accepted['task_id']
                assert data(await client.post(task_path + '/production', json=command)) == submitted
                accepted = submitted
                await run_worker()
                assert len([row for row in calls if row.get('script_text') == source_text and not any(
                    key in row for key in ('storyboard_draft', 'prompt_unit'))]) == 1
                assert data(await client.post(task_path + '/production', json=command))['task_id'] == submitted['task_id']
        finally:
            worker.text_pool.shutdown(wait=False)
        task = data(await client.get(tasks + '/' + accepted['task_id']))
        canvas = data(await client.get(canvas_path))
        assert any('organization_inputs' in request for request in calls), task
        if mode_error:
            assert task['production_conflicts'][0]['shot_id'] == 'conversation'
            assert task['production_conflicts'][0]['model_id'] == 'planning-vidu'
            assert task['candidate']['document']['storyboard']['shots'][0]['estimated_seconds'] == 10
            assert '6 秒' in task['production_conflicts'][0]['requirements']
            blocked = await client.post(tasks + '/' + accepted['task_id'] + '/apply', json={
                'expected_revision': canvas['revision'], 'overwrite_card_ids': [],
            })
            assert blocked.status_code == 409
            assert not canvas['document'].get('storyboard')
        else:
            assert task['status'] == 'succeeded', task
            document = canvas['document']
            [shot] = document['storyboard']['shots']
            assert shot['estimated_seconds'] == 10
            if design_only:
                assert shot['shot_id'] == draft_shot['shot_id'] and document['id'] == design['document']['id']
            assert [(segment['seconds'], segment['resolution'], segment['mode']) for segment in shot['segments']] == [
                (5, '720p', 'text_to_video'), (5, '720p', 'first_frame')]
            assert shot['segments'][1]['start_state'] == state
            cards = {card['id']: card for card in document['cards']}
            for segment, excerpt in zip(shot['segments'], (first, second)):
                card = cards[segment['model_card_id']]
                assert card['config']['seconds'] == 5 and card['config']['resolution'] == '720p'
                assert card['prompt']['segments'][0]['text'] == excerpt
            preview = data(await client.post(canvas_path + '/precheck', json={'card_id': shot['model_card_ids'][0]}))
            assert preview['can_run'], preview
            successor = shot['segments'][1]['model_card_id']
            blocked = data(await client.post(canvas_path + '/precheck', json={'card_id': successor}))
            assert not blocked['can_run'], blocked
            assert any(issue['code'] == 'STORYBOARD_TAIL_FRAME_REQUIRED' and issue['target']['card_id'] == successor
                       for issue in blocked['diagnostics']), blocked
            altered = deepcopy(document)
            altered['storyboard']['shots'][0]['segments'][1]['mode'] = 'text_to_video'
            forbidden = await client.put(canvas_path, json={'request_id': 'drop-tail-requirement',
                'expected_revision': canvas['revision'], 'document': altered})
            assert forbidden.status_code == 409, forbidden.text
            chat = f"/api/v1/studio/chat/sessions/storyboard/{accepted['task_id']}/snapshot"
            messages = data(await client.get(chat))['history']['messages']
            assert any('预计 10 秒' in message['text'] and '5 秒' in message['text'] for message in messages)
