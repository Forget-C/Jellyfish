"""Model planning exercises the same public creation and Worker path as the workbench."""

import asyncio
import json
from copy import deepcopy
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import delete

from app.models.llm import Model, Provider
from app.models.studio import FileItem, FileUsage
from app.task_worker import TaskWorker
from tests.chapter_save import save_chapter
from tests.storyboard_timing_fixture import ACTIONS, CONTINUOUS, CUTS
from tests.canvas_urls import canvas_url
from tests.directing.test_api import client_for
from tests.directing.test_store import database
from tests.test_generation_canvas_images import image_storage, result_png  # noqa: F401


def data(response):
    assert response.is_success, response.text
    return response.json()['data']


@pytest.mark.asyncio
@pytest.mark.parametrize('scenario', ['long_take', 'five_second', 'five_second_boundary', 'five_second_boundary_changes_mode', 'quick_cut', 'misfiled_cut', 'split', 'mode_error', 'retained', 'retained_retry', 'changed_design', 'rejected_change', 'accepted_change', 'protected_facts', 'change_model', 'stale_replan', 'timed_mismatch', 'timed_fake_cut', 'timed_extra_boundary', 'frame_pair'])
async def test_interactive_storyboard_uses_mode_specific_seconds(tmp_path, monkeypatch, image_storage, scenario):
    """A global ten-second allowance cannot stand in for the intended video mode."""
    misfiled = scenario == 'misfiled_cut'
    changes_boundary_mode = scenario == 'five_second_boundary_changes_mode'
    repair_boundary = scenario == 'five_second_boundary' or changes_boundary_mode
    if repair_boundary:
        scenario = 'five_second'
    if misfiled:
        scenario = 'quick_cut'
    def disabled(*_args, **_kwargs):
        pytest.fail('The old storyboard extraction Agent is disabled')

    first, second = '兄弟走到桌边站定。', '两人面对面交谈。'
    third = ''
    if scenario in ('timed_mismatch', 'timed_fake_cut'):
        first, second = '从零到第四秒，兄弟走到桌边站定。', '随后两人连续交谈六秒。'
    elif scenario == 'split':
        first, second = '从零到第5秒，兄弟走到桌边站定。', '随后两人连续交谈五秒。'
    elif scenario == 'timed_extra_boundary':
        first, second, third = '从零到第四秒，他走到门边并停下。', '他往门内看了一会儿，随后转过身。', '最后合上门，回到座位。'
    timing_cases = {'long_take': [15], 'five_second': [5, 5, 5], 'quick_cut': [6, 2, 7]}
    if scenario in timing_cases:
        first, second, third = ACTIONS
    source_text = first + second + third
    calls = []
    change_decision = scenario in ('rejected_change', 'accepted_change', 'protected_facts', 'change_model', 'stale_replan', 'timed_mismatch', 'timed_fake_cut')
    declined = scenario in ('rejected_change', 'timed_mismatch', 'timed_fake_cut')
    mode_error = scenario == 'mode_error' or change_decision
    design_only = scenario in ('retained', 'retained_retry', 'changed_design')
    state = {'position': '桌边', 'facing': '彼此', 'held_objects': '无', 'motion': '停在原处', 'sound': '保留店内底噪'}
    if scenario == 'five_second':
        state = {'position': '门边', 'facing': '门', 'held_objects': '手搭在门把上', 'motion': '停住', 'sound': '门外敲击'}
    shared = {'state': 'proposal', 'excerpt': first, 'scope': {'shot_ids': ['conversation'], 'phase': 'image'}}
    shared_designs = [
        {'id': 'camera-movement', 'topic': 'movement', 'fields': {
            'movement_start': {**shared, 'text': '从桌旁观察'}}},
        {'id': 'framing', 'topic': 'composition',
         'fields': {'composition': {**shared, 'text': '桌边留出视线空间'}}},
    ]

    def provider(request):
        payload = json.loads(request.content)
        inputs = json.loads(next(message['content'] for message in reversed(payload['messages'])
                                 if message['role'] == 'user'))
        calls.append(inputs)
        if payload.get('tools'):
            call = None
            if change_decision and (not inputs.get('answer') or scenario == 'rejected_change') and not any(
                message['role'] == 'tool' for message in payload['messages']
            ):
                call = {'id': 'production-change', 'type': 'function', 'index': 0, 'function': {
                    'name': 'ask_storyboard_question',
                    'arguments': json.dumps({'issue': 0, 'question': '是否改制作方案？',
                        'suggestion': '另一个说法' if inputs.get('answer') else '在站定处切镜',
                        'change': {'kind': 'change_model', 'shot_ids': ['conversation'], 'model_id': 'planning-alt'}
                        if scenario == 'change_model' else {'kind': 'split', 'shot_ids': ['conversation'],
                            'excerpts': [first, second], 'seconds': [5, 5]}}, ensure_ascii=False),
                }}
            delta = {'role': 'assistant', **({'tool_calls': [call]} if call else {'content': '保留草案。'})}
            chunk = {'id': 'fixture', 'object': 'chat.completion.chunk', 'created': 1, 'model': payload['model'],
                     'choices': [{'index': 0, 'delta': delta, 'finish_reason': 'tool_calls' if call else 'stop'}]}
            return httpx.Response(200, headers={'content-type': 'text/event-stream'},
                                  text='data: ' + json.dumps(chunk) + '\n\ndata: [DONE]\n\n')
        if 'boundary_feedback' in inputs:
            result = deepcopy(inputs['boundary_feedback']['proposal'])
            segments = result['shots'][0]['segments']
            assert [segment['seconds'] for segment in segments] == [5, 5, 5]
            segments[1]['start_state'] = segments[0]['end_state']
            if changes_boundary_mode:
                segments[1]['mode'] = 'first_frame'
        elif 'organization_inputs' in inputs:
            if scenario == 'retained_retry' and sum('organization_inputs' in row for row in calls) == 1:
                return httpx.Response(400, json={'error': {'message': '生产规划暂不可用'}})
            result = {'shots': [{'id': 'conversation', 'segments': [
                {'id': 'arrival', 'excerpt': first, 'seconds': (4 if change_decision else 6) if mode_error and scenario not in ('timed_mismatch', 'timed_fake_cut') else 5, 'ratio': '16:9',
                 'resolution': '720p', 'mode': 'text_to_video', 'end_state': state},
                {'id': 'dialogue', 'excerpt': second, 'seconds': (6 if change_decision else 4) if mode_error and scenario not in ('timed_mismatch', 'timed_fake_cut') else 5, 'ratio': '16:9',
                 'resolution': '720p', 'mode': 'first_frame', 'start_state': state, 'cut_reason': '站定后开始交谈'},
            ]}]}
            if scenario == 'timed_fake_cut':
                result['shots'][0]['segments'][0]['excerpt'] += '随后两人'
                result['shots'][0]['segments'][1]['excerpt'] = second.removeprefix('随后两人')
            if third:
                segments = result['shots'][0]['segments']
                segments[0]['seconds'] = segments[1]['seconds'] = 4
                segments[1].update(end_state=state, cut_reason='停在门边后向门内看')
                segments.append({'id': 'finish', 'excerpt': third, 'seconds': 4, 'ratio': '16:9',
                                 'resolution': '720p', 'mode': 'first_frame', 'start_state': state,
                                 'cut_reason': '转身结束后开始关门'})
            if scenario == 'five_second':
                for index, segment in enumerate(segments):
                    label = 'segment-a' if index == 0 else 'conversation.' + segment['id']
                    segment.update(id=label, seconds=5, mode='text_to_video')
                for segment, reason in zip(segments[1:], ['手搭上门把后响起敲击', '停住后收回手']):
                    segment['cut_reason'] = reason
                if repair_boundary:
                    segments[1]['start_state'] = {**state, 'sound': '门外响起第一声敲击'}
        elif 'approved_change' in inputs:
            assert inputs['approved_change']['excerpts'] == [first, second]
            result = {'designs': inputs['prior_draft']['designs'], 'shots': [
                {'id': 'planned-arrival', 'excerpt': first, 'estimated_seconds': 5,
                 'visible_result': {'state': 'fact', 'text': first, 'excerpt': first}} if scenario != 'protected_facts' else
                {'id': 'planned-arrival', 'excerpt': first, 'estimated_seconds': 5},
                {'id': 'planned-dialogue', 'excerpt': second, 'estimated_seconds': 5},
            ]}
        elif 'prompt_unit' in inputs:
            if scenario == 'five_second':
                index = ACTIONS.index(inputs['script_text'])
                assert inputs['prompt_unit']['segment_number'] == index + 1
                assert inputs['prompt_unit']['segment_count'] == len(ACTIONS)
                if index:
                    assert inputs['prompt_unit']['previous_segment_text'] == ACTIONS[index - 1]
            if scenario == 'quick_cut':
                assert inputs['script_text'] in ACTIONS and CUTS in str(inputs['shooting_notes'])
            result = {'segments': [{'kind': 'text', 'text': inputs['prompt_unit'].get('excerpt', inputs['script_text'])}],
                      'designs': [{'card_id': item['card']['id'], 'placement': 'before'} for item in inputs['designs']]}
        elif 'storyboard_draft' in inputs:
            result = {'issues': []}
        else:
            assert inputs['script_text'] == source_text
            result = {'designs': shared_designs if change_decision else [],
                      'shots': [{'id': 'conversation', 'excerpt': source_text, 'estimated_seconds': 5 if scenario == 'frame_pair' else 12 if third else 10,
                             **({'planned_frame_mode': 'first_last_frames'} if scenario == 'frame_pair' else {}),
                             **({'visible_result': {'state': 'fact', 'text': first, 'excerpt': first}} if change_decision else {})}]}
            if scenario in timing_cases:
                timing = inputs['video_timing']['video_modes']['text_to_video']['duration_by_resolution']['720p']
                quick = CUTS in str(inputs)
                result = {'shots': [{'id': 'door', 'excerpt': source_text, 'estimated_seconds': 15}]}
                if quick:
                    assert timing == list(range(1, 16))
                    result['shots'] = [{'id': f'cut-{i}', 'excerpt': excerpt, 'estimated_seconds': seconds}
                                       for i, (excerpt, seconds) in enumerate(zip(ACTIONS, [6, 2, 7]))]
                else:
                    assert timing == ([5] if scenario == 'five_second' else [5, 10, 15])
                if scenario == 'five_second':
                    result['shots'][0].update(id='conversation', occurrences=[{'id': identity, 'excerpt': action}
                        for identity, action in zip(('arrival', 'dialogue', 'finish'), ACTIONS)])
        content = json.dumps(result, ensure_ascii=False)
        if scenario == 'quick_cut' and 'supported_design_fields' in inputs and 'format_feedback' not in inputs:
            if misfiled:
                result['shots'][1]['designs'] = [{'id': 'camera2', 'topic': 'camera',
                    'fields': {'shot_size': {'state': 'proposal', 'text': '门把特写'},
                               'support': {'state': 'proposal', 'text': '固定支撑'}}}]
                content = json.dumps(result, ensure_ascii=False)
            else:
                content = content[:-1]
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
            db.add_all([Provider(tenant_id="default", id='planning-text', provider_key='openai', name='text', base_url='https://story.test/v1', api_key='test'),
                        Provider(tenant_id="default", id='planning-video', provider_key='vidu', name='video', base_url='https://video.test', api_key='test')])
            await db.flush()
            db.add_all([Model(id='planning-llm', name='gpt-4.1', category='text', provider_id='planning-text'),
                        Model(id='planning-vidu', name='viduq3-pro' if scenario in timing_cases else 'viduq2-pro', category='video', provider_id='planning-video',
                              capability_profile={'video_modes': {mode: {
                                  'ratios': ['16:9'],
                                  'supported': scenario != 'frame_pair' or mode == 'first_last_frames',
                                  'duration_by_resolution': {'720p': {'long_take': [5, 10, 15], 'quick_cut': list(range(1, 16)), 'five_second': [5]}.get(scenario, [4] if third else [5])},
                              } for mode in ('text_to_video', 'first_frame', 'first_last_frames')}}),
                        Model(id='planning-alt', name='viduq2-alternate', category='video', provider_id='planning-video',
                              capability_profile={'video_modes': {'text_to_video': {
                                  'ratios': ['16:9'], 'duration_by_resolution': {'720p': [10]},
                              }}})])
            if scenario in ('frame_pair', 'split'):
                for name in ('opening', 'ending'):
                    image_storage[f'files/frames/{name}.png'] = (result_png(name.encode()), 'image/png', {})
                    db.add(FileItem(tenant_id='default', owner_user_id='admin', id=f'{name}-frame', type='image', name=name, storage_key=f'files/frames/{name}.png'))
                await db.flush()
                for name in ('opening', 'ending'):
                    db.add(FileUsage(file_id=f'{name}-frame', project_id='p1', usage_kind='upload'))
        chapter = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        data(await save_chapter(client, '/api/v1/studio/chapters/ch1', json={'raw_text': source_text}))
        source = data(await client.get(chapter))
        scene = data(await client.post(chapter + '/sequences', json={
            'title': '店内', 'position': 0, 'source_version': source['source_version'], 'span': {'start': 0, 'end': len(source_text)},
        }))
        if scenario in timing_cases:
            data(await client.put(chapter + '/shooting-explanations', json={
                'request_id': 'camera', 'expected_version': 0, 'source_version': source['source_version'],
                'preparation': {'notes': [{'id': 'timing', 'text': CUTS if scenario == 'quick_cut' else CONTINUOUS}]},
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
            if change_decision:
                task_id = accepted['task_id']
                chat = f'/api/v1/studio/chat/sessions/storyboard/{task_id}'
                task_path = tasks + '/' + task_id
                waiting = data(await client.get(task_path))
                assert waiting['stage'] == 'awaiting_storyboard_answer', waiting
                assert waiting['candidate']['document']['storyboard']['shots'][0]['estimated_seconds'] == 10
                question = data(await client.get(chat + '/snapshot'))['history']['pending_question']
                assert '5 秒' in question['question']
                if scenario == 'timed_fake_cut':
                    assert '语句内部' in question['question']
                else:
                    assert '4 秒' in question['question']
                assert '镜头 1' in question['impact']
                assert not data(await client.get(canvas_path))['document'].get('storyboard')
                answer = {'question_id': question['id'], 'draft_revision': question['draft_revision'], 'action': 'reject' if declined else 'agree'}
                answer_path = chat + f'/turns/{task_id}/answer'
                receipt = data(await client.post(answer_path, json=answer))
                assert data(await client.post(answer_path, json=answer)) == receipt
                if scenario == 'stale_replan':
                    data(await save_chapter(client, '/api/v1/studio/chapters/ch1', json={'raw_text': source_text + '修订。'}))
                await run_worker()
                history = data(await client.get(chat + '/snapshot'))['history']
                assert history['pending_question'] is None
                assert [message['role'] for message in history['messages']] == ['user', 'assistant']
                assert all(message['question_id'] == question['id'] for message in history['messages'])
                if scenario in ('accepted_change', 'change_model'):
                    assert '同意建议' in history['messages'][0]['text']
                    assert '复查' in history['messages'][-1]['text'] and '写入画布' in history['messages'][-1]['text']
                    published = data(await client.get(canvas_path))
                    assert published['document']['storyboard']['task_id'] == task_id
                    shots = published['document']['storyboard']['shots']
                    cards = {card['id']: card for card in published['document']['cards']}
                    if scenario == 'accepted_change':
                        assert [cards[shot['card_id']]['visible_result']['text'] for shot in shots] == [first, second]
                        for shot in shots:
                            video = cards[shot['model_card_ids'][0]]
                            text = ''.join(part['text'] for part in video['prompt']['segments'])
                            assert '从桌旁观察' not in text and '桌边留出视线空间' not in text
                        reviewed = next(call['storyboard_draft'] for call in reversed(calls) if 'storyboard_draft' in call)
                        movement, framing = reviewed['designs']
                        assert movement['fields']['movement_start']['scope']['shot_ids'] == [s['id'] for s in reviewed['shots']]
                        assert framing['fields']['composition']['scope']['shot_ids'] == [s['id'] for s in reviewed['shots']]
                    else:
                        [original_shot] = shots
                        model = cards[original_shot['model_card_ids'][0]]
                        assert model['model_id'] == 'planning-alt' and model['config']['seconds'] == 10
                    receipt = data(await client.post(task_path + '/apply', json={
                        'expected_revision': waiting['candidate']['base_revision'], 'overwrite_card_ids': [],
                    }))
                    assert receipt['revision'] == published['revision'] and receipt['document'] == published['document']
                    assert len([row for row in calls if 'approved_change' in row]) == int(scenario == 'accepted_change')
                    assert len([row for row in calls if 'storyboard_draft' in row]) == 1
                    return
                if scenario == 'stale_replan':
                    assert '分镜依据已变化' in history['messages'][-1]['text']
                    assert not any('approved_change' in row for row in calls)
                elif scenario == 'protected_facts':
                    assert '同意建议' in history['messages'][0]['text'] and '原文事实' in history['messages'][-1]['text']
                    assert len([row for row in calls if 'approved_change' in row]) == 1
                else:
                    assert '拒绝建议' in history['messages'][0]['text'] and '已保留分镜草案' in history['messages'][1]['text']
            if design_only:
                task_path = tasks + '/' + accepted['task_id']
                source_task = data(await client.get(task_path))
                design = data(await client.get(canvas_path))
                assert source_task['production_base_revision'] == design['revision']
                [draft_shot] = design['document']['storyboard']['shots']
                assert draft_shot['estimated_seconds'] == 10
                assert not draft_shot['model_card_ids']
                assert not any(len(group['card_ids']) == 1 for group in design['document']['groups'])
                assert not any(card['type'].startswith('model.') for card in design['document']['cards'])
                assert not any('organization_inputs' in request for request in calls)
                if scenario == 'changed_design':
                    next(card for card in design['document']['cards'] if card['id'] == draft_shot['card_id'])['name'] = '修改镜头'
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
                if scenario == 'retained_retry':
                    failed_path = tasks + '/' + submitted['task_id']
                    assert data(await client.get(failed_path))['status'] == 'failed'
                    assert data(await client.get(canvas_path))['revision'] == design['revision']
                    preview = data(await client.get(failed_path + '/retry/basis'))
                    assert preview['production_only'] and preview['canvas_id'] == accepted['canvas_id']
                    retry = {'request_id': 'retry-saved-planning', 'basis_token': preview['basis']['token']}
                    accepted = data(await client.post(failed_path + '/retry', json=retry))
                    assert accepted['canvas_id'] == submitted['canvas_id'] and accepted['task_id'] != submitted['task_id']
                    assert data(await client.post(failed_path + '/retry', json=retry)) == accepted
                    await run_worker()
                assert len([row for row in calls if row.get('script_text') == source_text and not any(
                    key in row for key in ('storyboard_draft', 'prompt_unit'))]) == 1
                assert data(await client.post(task_path + '/production', json=command))['task_id'] == submitted['task_id']
        finally:
            worker.text_pool.shutdown(wait=False)
        task = data(await client.get(tasks + '/' + accepted['task_id']))
        canvas = data(await client.get(canvas_path))
        if changes_boundary_mode:
            assert canvas['revision'] == 0
            assert sum('boundary_feedback' in call for call in calls) == 1
            assert '自然接点缺少一致' in task['production_conflicts'][0]['requirements']
            return
        if scenario in timing_cases:
            assert task['status'] == 'succeeded', task
            document = canvas['document']
            shots = document['storyboard']['shots']
            assert len(shots) == (3 if scenario == 'quick_cut' else 1)
            if repair_boundary:
                assert canvas['revision'] == 1
                assert sum('boundary_feedback' in call for call in calls) == 1
            cards = {card['id']: card for card in document['cards']}
            videos = [cards[key] for shot in shots for key in shot['model_card_ids']]
            assert [video['config']['seconds'] for video in videos] == timing_cases[scenario]
            planning = data(await client.get('/api/v1/studio/generation-canvases/models/planning-vidu/capability',
                                             params={'video_planning': True}))
            declared = planning['capability']['video_modes']['text_to_video']['duration_by_resolution']
            assert all(video['config']['seconds'] in declared[video['config']['resolution']] for video in videos)
            if misfiled:
                assert sum('supported_design_fields' in call for call in calls) == 1
                text = ''.join(part['text'] for v in videos for part in v['prompt']['segments'])
                assert '门把特写' in text and '固定支撑' in text
            assert all(action in ''.join(part['text'] for v in videos for part in v['prompt']['segments']) for action in ACTIONS)
            return
        if scenario == 'split':
            initial = next(row for row in calls if 'supported_design_fields' in row)
            assert initial['video_timing']['video_modes']['text_to_video']['duration_by_resolution'] == {'720p': [5]}
        if scenario == 'frame_pair':
            assert task['status'] == 'succeeded' and task['review_state'] == 'passed', task
            assert task['frozen_basis']['production_capability']['video_modes']['first_last_frames']['duration_by_resolution'] == {'720p': [5]}
            assert task['frozen_basis']['production_model_name'] == 'viduq2-pro'
            [shot] = canvas['document']['storyboard']['shots']
            [segment] = shot['segments']
            assert (segment['seconds'], segment['resolution'], segment['mode']) == (5, '720p', 'first_last_frames')
            preview = data(await client.post(canvas_path + '/precheck', json={'card_id': segment['model_card_id']}))
            assert not preview['can_run']
            assert any(issue['code'] == 'STORYBOARD_FRAME_PAIR_REQUIRED' for issue in preview['diagnostics'])
            document = canvas['document']
            card_id = segment['model_card_id']
            video = next(card for card in document['cards'] if card['id'] == card_id)
            for index, (name, port) in enumerate((('opening', 'first_frame'), ('ending', 'last_frame')), 1):
                source_id = f'{name}-image'
                edge_id = f'connect-{name}'
                document['cards'].append({'id': source_id, 'type': 'content.image', 'file_id': f'{name}-frame'})
                document['edges'].append({'id': edge_id, 'source_card': source_id, 'source_port': 'image',
                                          'target_card': card_id, 'target_port': port})
                document['input_order'].setdefault(card_id, {})[port] = [edge_id]
                video.setdefault('input_bindings', []).append({'id': f'adopt-{name}', 'input_port': port,
                    'source': {'canvas_id': document['id'], 'card_id': source_id, 'port_id': 'image', 'position': 0}})
                data(await client.put(canvas_path, json={'request_id': name, 'expected_revision': canvas['revision'] + index - 1,
                                                        'document': document}))
                preview = data(await client.post(canvas_path + '/precheck', json={'card_id': card_id}))
                assert preview['can_run'] == (index == 2), preview
            frames = preview['input']['video_media']['frames']
            assert (frames['first']['file_id'], frames['last']['file_id']) == ('opening-frame', 'ending-frame')
            return
        assert any('organization_inputs' in request for request in calls), task
        if third:
            assert task['review_state'] == 'passed', task
            [shot] = canvas['document']['storyboard']['shots']
            assert shot['estimated_seconds'] == 12
            assert [segment['seconds'] for segment in shot['segments']] == [4, 4, 4]
            return
        if mode_error:
            assert task['production_conflicts'][0]['shot_id'] == 'conversation'
            assert task['production_conflicts'][0]['model_id'] == 'planning-vidu'
            assert task['candidate']['document']['storyboard']['shots'][0]['estimated_seconds'] == 10
            asserted = '语句内部' if scenario == 'timed_fake_cut' else '4 秒' if change_decision else '6 秒'
            assert asserted in task['production_conflicts'][0]['requirements']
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
                group = next(group for group in document['groups'] if group['id'] == shot['group_id'])
                assert group['card_ids'] == [shot['card_id'], *shot['model_card_ids']]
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
            if scenario == 'split':
                cards[shot['card_id']]['productions'].reverse()
                saved = data(await client.put(canvas_path, json={'request_id': 'reverse-segments',
                    'expected_revision': canvas['revision'], 'document': document}))
                empty = data(await client.post(canvas_path + '/precheck', json={'card_id': successor}))
                assert not empty['can_run'] and any(issue['code'] == 'STORYBOARD_FIRST_FRAME_REQUIRED'
                                                    for issue in empty['diagnostics'])
                document['cards'].append({'id': 'fixed', 'type': 'content.image', 'file_id': 'opening-frame'})
                document['edges'].append({'id': 'fixed-edge', 'source_card': 'fixed', 'source_port': 'image',
                                          'target_card': successor, 'target_port': 'first_frame'})
                document['input_order'].setdefault(successor, {})['first_frame'] = ['fixed-edge']
                cards[successor].setdefault('input_bindings', []).append({'id': 'kept', 'input_port': 'first_frame',
                    'source': {'canvas_id': document['id'], 'card_id': 'fixed', 'port_id': 'image', 'position': 0}})
                data(await client.put(canvas_path, json={'request_id': 'use-fixed-frame',
                    'expected_revision': saved['revision'], 'document': document}))
                valid = data(await client.post(canvas_path + '/precheck', json={'card_id': successor}))
                assert valid['can_run'] and valid['input']['video_media']['frames']['first']['file_id'] == 'opening-frame', valid
                for missing in (False, True):
                    async with sessions.begin() as db:
                        if missing:
                            db.add(FileUsage(file_id='opening-frame', project_id='p1', usage_kind='upload'))
                            (await db.get(FileItem, 'opening-frame')).deleted_at = datetime.now(UTC)
                        else:
                            await db.execute(delete(FileUsage).where(FileUsage.file_id == 'opening-frame'))
                    inaccessible = data(await client.post(canvas_path + '/precheck', json={'card_id': successor}))
                    assert not inaccessible['can_run'] and not inaccessible['preview_token'], inaccessible
                    assert any(issue['target']['card_id'] == successor and 'run' in issue['blocks']
                               for issue in inaccessible['diagnostics'])
            chat = f"/api/v1/studio/chat/sessions/storyboard/{accepted['task_id']}/snapshot"
            messages = data(await client.get(chat))['history']['messages']
            assert any('预计 10 秒' in message['text'] and '5 秒' in message['text'] for message in messages)


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['merge', 'reorder', 'reorder_restart', 'reorder_unknown', 'change_shooting', 'unchanged_shooting'])
async def test_storyboard_topology_requires_explicit_consent(tmp_path, monkeypatch, kind):
    """The public workbench answer is the only entry that can change shot topology."""
    def disabled(*_args, **_kwargs):
        pytest.fail('The old storyboard extraction Agent is disabled')

    unchanged = kind == 'unchanged_shooting'
    if unchanged:
        kind = 'change_shooting'
    unknown = kind == 'reorder_unknown'
    restart = unknown or kind == 'reorder_restart'
    if restart:
        kind = 'reorder'
    clock_origin, elapsed = datetime.now(UTC).replace(tzinfo=None), 0
    prompt_entered = asyncio.Event()
    recovered_budgets = []
    if restart:
        monkeypatch.setattr('app.services.chat.execution_budget.monotonic', lambda: elapsed)
        monkeypatch.setattr('app.services.task_service.utcnow', lambda: clock_origin + timedelta(seconds=elapsed))

    first, second, outside = '哥哥回头。', '弟弟推门。', '灯仍亮着。'
    raw = first + second + outside
    draft = {'shots': [{'id': identity, 'excerpt': text, 'estimated_seconds': 5}
                       for identity, text in zip(('look', 'door', 'light'), (first, second, outside), strict=True)]}
    if kind == 'change_shooting':
        draft['shots'][0]['beat'] = {'state': 'proposal', 'text': '固定侧拍', 'purpose': 'constraint',
                                     'excerpt': first, 'reason': '保持原始依据'}
    replan_inputs = []

    async def provider(request):
        nonlocal elapsed
        payload = json.loads(request.content)
        inputs = json.loads(next(message['content'] for message in reversed(payload['messages'])
                                 if message['role'] == 'user'))
        call = None
        if payload.get('tools'):
            proposal = {'kind': kind, 'shot_ids': ['door', 'look'] if kind == 'reorder' else ['look', 'door']}
            if kind == 'change_shooting':
                proposal['direction'] = '两镜均采用固定中全景'
            if kind == 'merge':
                proposal['excerpts'] = [first + second]
            call = {'id': 'confirmed-topology', 'type': 'function', 'index': 0, 'function': {
                'name': 'ask_storyboard_question',
                'arguments': json.dumps({'issue': 0, 'question': '是否调整两个镜头？', 'suggestion': '调整镜头', 'change': proposal}),
            }}
        elif 'approved_change' in inputs:
            replan_inputs.append(inputs)
            if restart:
                elapsed += 20
            prior = inputs['prior_draft']
            left, right, unaffected = prior['shots']
            if kind == 'change_shooting':
                edits = [{'shot_id': shot['id'], 'field_id': 'beat', 'text': '固定中全景'} for shot in (left, right)]
                result = {'edits': [] if unchanged else edits}
            else:
                shots = [right, left, unaffected] if kind == 'reorder' else [
                    {'id': 'merged', 'excerpt': first + second, 'estimated_seconds': 10}, unaffected]
                result = {**prior, 'shots': shots}
        elif 'storyboard_draft' in inputs:
            result = {'issues': [] if replan_inputs else [{'kind': 'conflict', 'shot_ids': ['look', 'door'],
                'requirements': '两个动作的呈现方式有歧义', 'suggestion': '核对镜头结构'}]}
        elif 'prompt_unit' in inputs:
            if restart and replan_inputs:
                if unknown and not prompt_entered.is_set():
                    prompt_entered.set()
                    await asyncio.Event().wait()
                recovered_budgets.append(payload['messages'][0]['content'])
            result = {'segments': [{'kind': 'text', 'text': '依原文设计'}],
                      'designs': [{'card_id': item['card']['id'], 'placement': 'before'} for item in inputs['designs']]}
        else:
            result = draft
        delta = {'role': 'assistant', **({'tool_calls': [call]} if call else {'content': json.dumps(result, ensure_ascii=False)})}
        chunk = {'id': 'fixture', 'object': 'chat.completion.chunk', 'created': 1, 'model': payload['model'],
                 'choices': [{'index': 0, 'delta': delta, 'finish_reason': 'tool_calls' if call else 'stop'}]}
        return httpx.Response(200, headers={'content-type': 'text/event-stream'},
                              text='data: ' + json.dumps(chunk) + '\n\ndata: [DONE]\n\n')

    monkeypatch.setattr('app.task_worker.generate_script_result', disabled)
    async with database(tmp_path) as sessions, client_for(sessions) as client, httpx.AsyncClient(
        transport=httpx.MockTransport(provider),
    ) as external:
        async with sessions.begin() as db:
            db.add(Provider(tenant_id="default", id='topology-video', provider_key='vidu', name='vidu', base_url='https://video.test', api_key='test'))
            db.add(Provider(tenant_id="default", id='topology-text', provider_key='openai', name='text', base_url='https://story.test/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='topology-vidu', name='viduq2', category='video', provider_id='topology-video'))
            db.add(Model(id='topology-llm', name='gpt-4.1', category='text', provider_id='topology-text'))
        chapter = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        data(await save_chapter(client, '/api/v1/studio/chapters/ch1', json={'raw_text': raw}))
        source = data(await client.get(chapter))
        scene = data(await client.post(chapter + '/sequences', json={
            'title': '门口', 'position': 0, 'source_version': source['source_version'], 'span': {'start': 0, 'end': len(raw)},
        }))
        tasks = f"{chapter}/sequences/{scene['id']}/storyboards"
        basis = data(await client.get(tasks + '/basis'))
        admission = data(await client.post(tasks, json={'request_id': 'topology', 'name': '分镜',
            'text_model_id': 'topology-llm', **({'production_model_id': 'topology-vidu'} if restart else {}), 'basis_token': basis['token'], 'interactive': True}))
        task_id, canvas_id = admission['task_id'], admission['canvas_id']
        path = canvas_url('/api/v1/studio/generation-canvases/p1/') + canvas_id
        chat = f'/api/v1/studio/chat/sessions/storyboard/{task_id}'
        worker = TaskWorker(sessions, client=external)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            snapshot = data(await client.get(chat + '/snapshot'))
            question = snapshot['history']['pending_question']
            assert question['shot_ids'] == (['door', 'look'] if kind == 'reorder' else ['look', 'door'])
            expected_change = {'reorder': '镜头 2 → 镜头 1', 'merge': '合并这 2 个故事镜头', 'change_shooting': '两镜均采用固定中全景'}
            assert expected_change[kind] in question['suggestion']
            assert not data(await client.get(path))['document'].get('storyboard')
            assert not replan_inputs
            data(await client.post(chat + f'/turns/{task_id}/answer', json={
                'action': 'agree', 'question_id': question['id'], 'draft_revision': question['draft_revision'],
            }))
            if restart and not unknown:
                # Interrupt after the approved order commits, before any new model request.
                from sqlalchemy.ext.asyncio import AsyncSession
                from app.models.task import Task
                commit = AsyncSession.commit

                async def interrupt_after_commit(session):
                    await commit(session)
                    if replan_inputs and not prompt_entered.is_set():
                        async with sessions() as reader:
                            row = await reader.get(Task, task_id)
                            shots = (row.result or {}).get('review_draft', {}).get('shots', [])
                        if shots and shots[0]['id'] == 'door':
                            prompt_entered.set()
                            await asyncio.Event().wait()

                monkeypatch.setattr(AsyncSession, 'commit', interrupt_after_commit)
            await worker.tick()
            if restart:
                await asyncio.wait_for(prompt_entered.wait(), timeout=10)
                running = worker.jobs[task_id]
                running.cancel()
                await asyncio.gather(running, return_exceptions=True)
                worker.text_pool.shutdown(wait=False)
                stopped = data(await client.get(tasks + '/' + task_id))
                if unknown:
                    assert stopped['status'] == 'failed' and '重复计费' in stopped['error'], stopped
                    worker = TaskWorker(sessions, client=external)
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
                    assert not recovered_budgets and len(replan_inputs) == 1
                    assert not data(await client.get(path))['document'].get('storyboard')
                    return
                assert stopped['status'] == 'queued', stopped
                worker = TaskWorker(sessions, client=external)
                await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
        canvas = data(await client.get(path))
        if unchanged:
            assert canvas['revision'] == 0
            assert data(await client.get(tasks + '/' + task_id))['review_state'] == 'incomplete'
            return
        saved = canvas['document']
        assert saved['storyboard']['task_id'] == task_id
        cards = {card['id']: card for card in saved['cards']}
        expected = {'reorder': [second, first, outside], 'change_shooting': [first, second, outside], 'merge': [first + second, outside]}
        assert [cards[shot['card_id']]['visible_result']['text'] for shot in saved['storyboard']['shots']] == expected[kind]
        if kind == 'change_shooting':
            assert [shot['estimated_seconds'] for shot in saved['storyboard']['shots']] == [5, 5, 5]
            assert not any(card['type'] == 'direction.beat' for card in cards.values())
            beats = [cards[shot['card_id']]['narrative_role'] for shot in saved['storyboard']['shots'][:2]]
            assert [beat['text'] for beat in beats] == ['固定中全景', '固定中全景']
            assert beats[0]['purpose'] == 'constraint' and beats[0]['source_locator'] == first
            assert beats[0]['extraction_reason'] == '保持原始依据'
        assert len(replan_inputs) == 1
        if restart:
            assert recovered_budgets and all('已用 20 秒' in budget for budget in recovered_budgets)


@pytest.mark.parametrize('scope,limit', [('shot', 30), ('scene', 160)])
def test_misfiled_fields_cannot_expand_full_design_scope(scope, limit):
    from app.core.contracts.directing.scene_storyboard import SceneStoryboard
    from app.services.directing.storyboard_assembly import organize_design_fields, storyboard_design_fields
    note = {'state': 'proposal', 'text': '固定机位'}
    designs = [{'id': f'camera-{i}', 'topic': 'camera', 'fields': {'support': note}} for i in range(limit)]
    designs[0]['fields']['shot_size'] = {'state': 'proposal', 'text': '特写'}
    shot = {'id': 'door', 'excerpt': '她握住门把。'}
    source = {'shots': [shot]}
    (shot if scope == 'shot' else source)['designs'] = designs
    draft = SceneStoryboard.model_validate(source)
    original = draft.model_dump()
    organize_design_fields(draft, storyboard_design_fields())
    assert draft.model_dump() == original


def test_association_repair_resumes_from_reclassified_designs():
    from unittest.mock import Mock
    from app.services.directing.errors import DirectingOutputError
    from app.services.directing.storyboard_harness import draft_storyboard
    note = {'state': 'proposal', 'text': '固定机位'}
    excerpt = '她握住门把。'
    camera = {'id': 'camera', 'topic': 'camera', 'fields': {'support': note, 'shot_size': note}}
    subject = {'id': 'performance', 'topic': 'performance', 'fields': {'hands': note}}
    raw = json.dumps({'shots': [{'id': 's', 'excerpt': excerpt, 'designs': [camera, subject]}]})
    harness = Mock(design_instructions='')
    harness.invoke.return_value.content = raw
    with pytest.raises(DirectingOutputError) as error:
        draft_storyboard(harness, {'mode': 'complete', 'objects': [], 'script_text': excerpt})
    saved = error.value.storyboard_structure
    assert saved['output'] == raw
    assert 'object_id' in saved['issues'][0]
    assert [(item['topic'], list(item['fields'])) for item in saved['draft']['shots'][0]['designs']] == [
        ('camera', ['support']), ('performance', ['hands']), ('composition', ['shot_size'])]
