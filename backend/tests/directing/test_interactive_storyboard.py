"""The public creation entry saves an accepted complete storyboard through the new harness."""

import asyncio
import json

import httpx
import pytest
from sqlalchemy import update

from app.models.llm import Model, Provider
from app.models.task import Task
from app.task_worker import TaskWorker
from tests.chapter_save import save_chapter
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
        assert 'prompt_unit' not in inputs
        if 'storyboard_draft' in inputs:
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
            db.add(Provider(tenant_id="default", id='storyboard-provider', provider_key='openai', name='fixture', base_url='https://story.test/v1', api_key='test'))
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
        assert accepted['frozen_basis']['source_text'] == '兄弟在店中交谈'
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
        assert task['frozen_basis'] == accepted['frozen_basis']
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
        assert not any(card['type'].startswith('model.') for card in document['cards'])
        assert len(document['storyboard']['shots']) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('action', ['agree', 'reject', 'opinion', 'blocked', 'auto', 'structure',
                                    'restart_recheck', 'restart_recheck_crash', 'race', 'expired', 'invalid_tool',
                                    'changed_canvas', 'changed_source', 'changed_span', 'ordinary_read', 'oversized_read'])
async def test_interactive_storyboard_answers_resume_the_same_draft(tmp_path, monkeypatch, action):
    """A task accepts a decision through the shared transport and finishes on its original canvas."""
    def disabled(*_args, **_kwargs):
        raise AssertionError('The old storyboard extraction Agent is disabled')

    draft_requests = []
    repair_requests = []
    recheck_requests = []
    recheck_entered, release_recheck = asyncio.Event(), asyncio.Event()
    scenario = action
    # 6k 输入已无法容纳完整的首笔请求。用多字段长文本验证有足够整轮空间时仍分段读取。
    oversized = scenario == 'oversized_read'
    fields = ['narrative_role', 'visible_result', 'beat'] if oversized else ['narrative_role']
    original_design = '"坐"\n"站"\n' * 490 if oversized else '两人同时坐下和站立。'
    retained_reference = None
    repair_reference = None
    shot_fragments = []
    restart = scenario in ('restart_recheck', 'restart_recheck_crash')
    stale_question = scenario in ('expired', 'changed_canvas', 'changed_source', 'changed_span')
    if restart or stale_question or scenario in ('race', 'invalid_tool', 'ordinary_read', 'oversized_read'):
        action = 'agree'

    async def provider(request):
        nonlocal retained_reference, repair_reference
        payload = json.loads(request.content)
        messages = payload['messages']
        inputs = json.loads(next(message['content'] for message in reversed(messages) if message['role'] == 'user'))
        corrected = {'agree': '两人面对面坐在桌旁。', 'reject': '两人在桌边相对站立。', 'opinion': '两人靠窗交谈。',
                     'auto': '两人在店中交谈。', 'structure': '保持原地交谈。'}
        draft_without_association = {'missed_objects': [{'id': 'brothers', 'kind': 'character', 'name': '兄弟', 'excerpt': '兄弟'}],
            'shots': [{'id': 'conversation', 'excerpt': '兄弟在店中交谈', 'designs': [{
                'id': 'blocking', 'topic': 'blocking', 'object_id': 'brothers',
                'fields': {'position': {'state': 'proposal', 'text': '保持原地交谈。'}}}]}]}
        if 'mode' in inputs and not any(key in inputs for key in ('prompt_unit', 'storyboard_draft', 'structure_resume')):
            draft_requests.append(inputs['script_text'])
        call = None
        if payload.get('tools'):
            tool_result = next((item for item in reversed(messages) if item['role'] == 'tool'), None)
            if scenario == 'invalid_tool' and not inputs.get('answer') and not tool_result:
                call = ('read_storyboard_issue', {'issue': 99})
            elif scenario == 'ordinary_read' and not inputs.get('answer'):
                if tool_result:
                    page = json.loads(tool_result['content'])
                    assert set(page) == {'issue', 'basis', 'shots', 'production', 'production_conflicts', 'listed_models'}
                    assert page['shots'][0]['narrative_role']['text'] == original_design
                    call = ('ask_storyboard_question', {'issue': 0, 'question': '两人要坐下交谈吗？',
                        'suggestion': '两人面对面坐在桌旁。'})
                else:
                    call = ('read_storyboard_issue', {'issue': 0})
            elif scenario == 'oversized_read' and not inputs.get('answer'):
                if not tool_result:
                    call = ('read_storyboard_issue', {'issue': 0})
                elif tool_result['tool_call_id'] == 'issue-read':
                    page = json.loads(tool_result['content'])
                    assert page['summarized'] is True
                    assert page['issue']['requirements'] == '交谈站位矛盾'
                    assert page['issue']['shot_ids'] == ['conversation']
                    assert page['basis']['script_text'] == '兄弟在店中交谈'
                    assert original_design not in tool_result['content']
                    retained_reference = page['read_reference']
                    call = ('read_storyboard_issue', {'issue': 0, 'read_reference': retained_reference, 'section': 'shots'})
                else:
                    fragment = json.loads(tool_result['content'])
                    assert fragment['section'] == 'shots' and fragment['status'] == 'available'
                    assert fragment['offset'] == sum(map(len, shot_fragments))
                    shot_fragments.append(fragment['content'])
                    if fragment['next_offset'] is not None:
                        assert fragment['next_offset'] == sum(map(len, shot_fragments))
                        call = ('read_storyboard_issue', {'issue': 0, 'read_reference': retained_reference,
                            'section': 'shots', 'offset': fragment['next_offset']})
                    else:
                        assert len(shot_fragments) > 1
                        [shot] = json.loads(''.join(shot_fragments))
                        assert shot['narrative_role']['text'] == original_design
                        call = ('ask_storyboard_question', {'issue': 0, 'question': '两人要坐下交谈吗？',
                            'suggestion': '两人面对面坐在桌旁。'})
            elif scenario == 'oversized_read' and tool_result:
                if tool_result['tool_call_id'] == 'call_storyboard':
                    receipt = json.loads(tool_result['content'])
                    assert receipt['summarized'] is True
                    assert receipt['repair']['status'] == 'applied'
                    assert receipt['review']['state'] == 'passed'
                    assert original_design not in tool_result['content']
                    repair_reference = receipt['read_reference']
                    call = ('read_storyboard_issue', {'issue': 0, 'read_reference': retained_reference, 'section': 'shots'})
                elif tool_result['tool_call_id'] == 'stale-issue':
                    assert '引用不匹配当前任务、草案或问题' in tool_result['content']
                    call = ('read_storyboard_issue', {'read_reference': repair_reference, 'section': 'repair'})
                else:
                    fragment = json.loads(tool_result['content'])
                    assert fragment['section'] == 'repair' and fragment['status'] == 'available'
                    assert '两人面对面坐在桌旁。' in fragment['content']
                    assert fragment['next_offset'] == len(fragment['content'])
                    result = '已核对原修正回执。'
            elif tool_result and tool_result.get('tool_call_id') != 'invalid-storyboard-tool':
                result = '已处理分镜。'
            elif action in ('auto', 'structure') or inputs.get('answer') and action != 'blocked':
                if action == 'opinion':
                    assert inputs['answer']['opinion'] == '请让两人靠窗交谈。'
                call = ('repair_storyboard_issue', {'issue': 0, 'approach': corrected[action]})
            else:
                call = ('ask_storyboard_question', {'issue': 0, 'question': '两人要坐下交谈吗？',
                    'suggestion': '两人面对面坐在桌旁。'})
        elif 'repair_targets' in inputs:
            repair_requests.append(inputs['repair_approach'])
            assert inputs['repair_approach'] == corrected[action]
            assert inputs['rejected_approaches'] == ([corrected['agree']] if action == 'reject' else [])
            result = {'edits': [{'shot_id': 'conversation', 'field_id': field, 'text': corrected[action]} for field in fields]}
        elif 'prompt_unit' in inputs:
            result = {'segments': [{'kind': 'text', 'text': '固定机位，保留对话节奏。'}],
                      'designs': [{'card_id': item['card']['id'], 'placement': 'before'} for item in inputs['designs']]}
        elif 'storyboard_draft' in inputs:
            if restart and 'recheck_shot_ids' in inputs:
                recheck_requests.append(inputs['recheck_shot_ids'])
                recheck_entered.set()
                await release_recheck.wait()
            shot = inputs['storyboard_draft']['shots'][0]
            passed = shot['object_ids'] == ['brothers'] if action == 'structure' else shot['narrative_role']['text'] in corrected.values()
            result = {'issues': [] if passed else [{
                'kind': 'conflict', 'shot_ids': ['conversation'], 'requirements': '交谈站位矛盾',
                'suggestion': '确认两人站位', 'repair_targets': [
                    {'shot_id': 'conversation', 'field_id': field} for field in fields],
            }]}
        elif action == 'structure':
            result = draft_without_association
            if 'structure_resume' in inputs:
                assert inputs['structure_resume']['selected_option']['instruction'] == corrected['structure']
                result['shots'][0]['object_ids'] = ['brothers']
        else:
            result = {'shots': [{'id': 'conversation', 'excerpt': inputs['script_text'],
                **{field: {'state': 'proposal', 'text': original_design} for field in fields}}]}
        message = {'role': 'assistant', 'content': None if call else json.dumps(result, ensure_ascii=False) if isinstance(result, dict) else result}
        if call:
            call_id = 'call_storyboard'
            if call[0] == 'read_storyboard_issue':
                call_id = 'invalid-storyboard-tool'
                if scenario in ('ordinary_read', 'oversized_read'):
                    if inputs.get('answer'):
                        call_id = 'repair-reread' if call[1]['section'] == 'repair' else 'stale-issue'
                    else:
                        call_id = f"issue-reread-{call[1].get('offset', 0)}" if 'read_reference' in call[1] else 'issue-read'
            message['tool_calls'] = [{'id': call_id, 'type': 'function',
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
            db.add(Provider(tenant_id="default", id='storyboard-provider', provider_key='openai', name='fixture', base_url='https://story.test/v1', api_key='test'))
            await db.flush()
            model = Model(id='storyboard-model', name='gpt-4.1', category='text', provider_id='storyboard-provider')
            if scenario == 'oversized_read':
                model.capability_profile = {'max_input_tokens': 160000, 'tool_calling': {'declaration': 'supported'}}
            db.add(model)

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
                assert question, data(await client.get(tasks + '/' + task_id))['error']
                assert question['question'] == '两人要坐下交谈吗？'
                assert question['shot_ids'] == ['conversation']
                if scenario == 'invalid_tool':
                    rejected = next(call for call in snapshot['history']['tool_calls'] if call['name'] == 'read_storyboard_issue')
                    assert rejected['state'] == 'failed'
                if scenario == 'oversized_read':
                    assert retained_reference['draft_revision'] == question['draft_revision']
                    assert [call['state'] for call in snapshot['history']['tool_calls']
                            if call['name'] == 'read_storyboard_issue'] == ['completed'] * (1 + len(shot_fragments))
                assert not worker.jobs
                if scenario == 'restart_recheck':
                    worker.text_pool.shutdown(wait=False)
                    restarted = TaskWorker(sessions, client=external)
                    restarted.stopping.set()
                    await restarted.run()
                    assert data(await client.get(chat + '/snapshot')) == snapshot
                    worker = TaskWorker(sessions, client=external)
                answer = {'question_id': question['id'], 'draft_revision': question['draft_revision'],
                          'action': 'reject' if action == 'blocked' else action}
                if action == 'opinion':
                    answer['opinion'] = '请让两人靠窗交谈。'
                answer_path = chat + f'/turns/{task_id}/answer'
                if scenario == 'agree':
                    from tests.directing.test_access import Team, ProjectAccess
                    team = Team()
                    async with client_for(sessions, overrides=team.overrides()) as other:
                        assert (await other.get(chat + '/events?after=1&follow=false')).status_code == 404
                        assert (await other.get(chat + '/snapshot')).status_code == 404
                        assert (await other.post(answer_path, json=answer)).status_code == 409
                        team.user = 'admin'
                        team.access = ProjectAccess.READ
                        assert (await other.post(answer_path, json=answer)).status_code == 403
                assert (await client.post(answer_path, json={**answer, 'draft_revision': 'stale'})).status_code == 409
                assert (await client.post(chat + '/turns/another-task/answer', json=answer)).status_code == 404
                assert (await client.post(chat + '/turns', json={'text': 'arbitrary message'})).status_code == 405
                if stale_question:
                    if scenario == 'expired':
                        data(await client.post(f'/api/v1/film/tasks/{task_id}/cancel', json={}))
                    elif scenario == 'changed_canvas':
                        original = data(await client.get(canvas_path))
                        data(await client.put(canvas_path, json={'request_id': 'changed-while-waiting',
                            'expected_revision': original['revision'], 'document': {**original['document'], 'name': '人工修改'}}))
                    elif scenario == 'changed_source':
                        data(await save_chapter(client, '/api/v1/studio/chapters/ch1', json={'raw_text': '改写场次原文。'}))
                    else:
                        data(await client.put(scenes, json={'expected_version': scene['version'], 'title': scene['title'],
                            'position': scene['position'], 'source_version': source['source_version'], 'span': {'start': 0, 'end': 6}}))
                    stale = await client.post(answer_path, json=answer)
                    assert stale.status_code == 409
                    assert '刷新' in stale.text
                    await worker.tick()
                    assert not worker.jobs and not repair_requests
                    history = data(await client.get(chat + '/snapshot'))['history']
                    assert all(message['role'] != 'user' for message in history['messages'])
                    if scenario == 'expired':
                        assert history['messages'][-1]['text'] == '任务已取消'
                        assert history['tool_calls'][-1]['state'] == 'unconfirmed'
                        assert history['tool_calls'][-1].get('active_since') is None
                    return
                if scenario == 'race':
                    alternate = {**answer, 'action': 'reject'}
                    first, other = await asyncio.gather(
                        client.post(answer_path, json=answer), client.post(answer_path, json=alternate))
                    assert sorted([first.status_code, other.status_code]) == [202, 409]
                    if other.is_success:
                        first, answer, action = other, alternate, 'reject'
                    retry = await client.post(answer_path, json=answer)
                else:
                    first, retry = await asyncio.gather(*(client.post(answer_path, json=answer) for _ in range(2)))
                receipt = data(first)
                assert data(retry) == receipt
                assert receipt['turn_id'] == task_id
                different = await client.post(answer_path, json={**answer, 'action': 'agree' if answer['action'] != 'agree' else 'reject', 'opinion': None})
                assert different.status_code == 409
                if restart:
                    running = asyncio.create_task(worker.run())
                    try:
                        await asyncio.wait_for(recheck_entered.wait(), timeout=10)
                        assert data(await client.get(tasks + '/' + task_id))['status'] == 'running'
                        if scenario == 'restart_recheck_crash':
                            # Recover the abandoned row before the blocked old executor can settle it.
                            recovery = TaskWorker(sessions, client=external)
                            recovery.stopping.set()
                            await recovery.run()
                            assert data(await client.get(tasks + '/' + task_id))['status'] == 'failed'
                    finally:
                        worker.stopping.set()
                        await running
                        release_recheck.set()
                    worker = TaskWorker(sessions, client=external)
                    running = asyncio.create_task(worker.run())
                    try:
                        for _ in range(100):
                            if data(await client.get(tasks + '/' + task_id))['status'] in ('succeeded', 'failed'):
                                break
                            await asyncio.sleep(0.05)
                    finally:
                        worker.stopping.set()
                        await running
                    assert data(await client.post(answer_path, json=answer)) == receipt
                    assert len(repair_requests) == 1
                else:
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
        assert draft_requests == ['兄弟在店中交谈']
        history = data(await client.get(chat + '/snapshot'))['history']
        assert history.get('pending_question') is None
        assert [message['role'] for message in history['messages']] == (
            ['assistant'] if action in ('auto', 'structure') else ['user', 'assistant'])
        if action not in ('auto', 'structure'):
            assert history['messages'][0]['answered_question'] == question
        if scenario == 'opinion':
            assert '镜头 1 及相邻承接' in history['messages'][-1]['result_details'][0]
            assert '修正已完成并通过复查。' in history['messages'][-1]['result_details']
        assert all(call['duration_ms'] >= 0 for call in history['tool_calls'] if call['state'] == 'completed')
        if scenario == 'oversized_read':
            assert repair_requests == ['两人面对面坐在桌旁。']
            assert next(call['state'] for call in history['tool_calls'] if call['id'].endswith(':stale-issue')) == 'failed'
            assert next(call['state'] for call in history['tool_calls'] if call['id'].endswith(':repair-reread')) == 'completed'
        event_stream = await client.get(chat + '/events?follow=false')
        assert event_stream.is_success and 'event: storyboard.message' in event_stream.text
        assert 'event: tool.started' in event_stream.text
        if restart:
            replay = await client.get(chat + f'/events?follow=false&after={receipt["cursor"]}')
            assert replay.is_success and replay.text.count('event: storyboard.message') == 2
        generic = data(await client.get(f'/api/v1/film/tasks/{task_id}/result'))
        assert 'storyboard_interaction' not in generic and 'resume' not in generic['result']

        task = data(await client.get(tasks + '/' + task_id))
        [summary] = data(await client.get(scenes + '/canvases'))['canvases']
        canvas = data(await client.get(canvas_path))
        if restart:
            # 复查已实发，接管时无可信响应。保留修正，禁止重发或按审查通过首存。
            assert len(recheck_requests) == 1
            assert generic["result"]["review_draft"]["shots"][0]["excerpt"] == "兄弟在店中交谈"
            assert task['status'] == 'failed' and '未核实' in task['error'], task['error']
            assert summary['applied_storyboard_task_id'] is None
            assert canvas['document'].get('storyboard') is None
        elif action == 'blocked':
            assert '已经收到答复' in history['messages'][-1]['text']
            assert task['review_state'] == 'conflict' and task['candidate']
            assert summary['applied_storyboard_task_id'] is None
            assert canvas['document'].get('storyboard') is None
        else:
            assert task['status'] == 'succeeded' and task['review_state'] == 'passed'
            assert summary['applied_storyboard_task_id'] == task_id
            assert canvas['document']['storyboard']['task_id'] == task_id
