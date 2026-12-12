"""只在隔离库验证升级前检查与旧操作失效。"""
from uuid import uuid4

import pytest

from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.models.directing import StoryboardDraft
from app.models.generation_canvas import GenerationCanvas
from app.models.task import Task
from tests.chat_events import canvas_chat_action_url, read_canvas_chat_snapshot
from tests.test_canvas_approval_upgrade import proposal
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


async def upgrade(client):
    from app.services.generation_canvas.retirement_upgrade import protect_retired_writes
    async with client.canvas_sessions.begin() as db:
        await db.run_sync(lambda session: protect_retired_writes(session.connection()))


@pytest.mark.asyncio
async def test_guard_all_writers_before_expiring_affected_turns(canvas_client):
    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '旧画布'})).raise_for_status().json()['data']
    key = canvas['id']
    old = {'id': 'retired', 'type': 'direction.movement'}
    writers = ['image_generation', 'video_generation', 'text_chat', 'canvas_media_processing', 'canvas_check',
               'canvas_auto_check', 'directing_storyboard', 'directing_storyboard_check']
    async with client.canvas_sessions.begin() as db:
        row = await db.get(GenerationCanvas, key)
        row.document = {**row.document, 'cards': [old]}
        db.add_all([Task(id=kind, kind=kind, status='running', input_snapshot={'canvas_id': key}) for kind in writers])
        db.add(Task(id='unrelated', kind='image_generation', status='running', input_snapshot={'canvas_id': 'other'}))
        db.add(CanvasAssistantSession(canvas_id=key, pending_token='lease', pending_request={'command': {'request_id': 'reply'}}))
        await db.flush()
        for number, name in enumerate(('old', 'current'), 1):
            plan = proposal()
            if name == 'old':
                plan['groups'][1]['edits'][0]['card_id'] = old['id']
            db.add(CanvasAssistantTurn(canvas_id=key, request_id=name, model_id='assistant', sequence=number,
                                       text='改稿', reply='回复保留', proposal=plan))
    with pytest.raises(RuntimeError) as blocked:
        await upgrade(client)
    assert all(name in str(blocked.value) for name in [key, 'reply', *writers])
    assert 'unrelated' not in str(blocked.value)
    async with client.canvas_sessions.begin() as db:
        assert (await db.get(CanvasAssistantTurn, (key, 'old'))).proposal['state'] == 'pending'
        for kind in writers:
            (await db.get(Task, kind)).status = 'succeeded'
        session = await db.get(CanvasAssistantSession, key)
        session.pending_token = session.pending_request = None
    await upgrade(client)
    await upgrade(client)
    url = '/canvases/' + key
    response = await client.post(canvas_chat_action_url(url, '/proposals/old'), json={
        'action': 'approve', 'group_ids': ['second'], 'expected_revision': 0, 'decision_id': 'held'})
    assert response.status_code == 409 and '失效' in response.text, response.text
    history = (await read_canvas_chat_snapshot(client, url)).raise_for_status().json()['data']['history']
    old_turn, current = history['turns']
    assert old_turn['reply'] == '回复保留' and old_turn['proposal']['groups'][0]['state'] == 'applied'
    assert old_turn['proposal']['groups'][1]['state'] == 'superseded'
    assert current['proposal']['state'] == 'pending'
    async with client.canvas_sessions() as db:
        assert (await db.get(Task, 'unrelated')).status == 'running'
        assert (await db.get(GenerationCanvas, key)).document['cards'] == [old]


@pytest.mark.asyncio
async def test_chapter_delivery_refuses_only_expired_candidates(canvas_client):
    client = canvas_client
    draft_id = uuid4().hex
    await client.post('/chapters', json={'id': 'ch', 'project_id': 'p', 'title': '雨', 'index': 1, 'raw_text': '下雨'})
    snapshot = {'canvas_id': 'new-canvas', 'scene_id': 'scene', 'run_args': {}}
    result = {'document': {'project_id': 'p', 'cards': [{'type': 'direction.composition', 'id': 'old'}]}}
    async with client.canvas_sessions.begin() as db:
        db.add(StoryboardDraft(id=draft_id, chapter_id='ch', name='草稿', revision=2, raw_text='下雨',
                               canvas_id='new-canvas', stage='configure', task_ids={'scene': 'candidate'},
                               scenes=[{'id': 'scene', 'title': '雨', 'span': {'start': 0, 'end': 2}}]))
        db.add(Task(id='candidate', target_type='storyboard_draft', target_id=draft_id, kind='directing_storyboard',
                    status='running', project_id='p', input_snapshot=snapshot))
    with pytest.raises(RuntimeError, match='candidate'):
        await upgrade(client)
    async with client.canvas_sessions.begin() as db:
        task = await db.get(Task, 'candidate')
        task.status, task.result = 'succeeded', result
    await upgrade(client)
    await upgrade(client)
    base = '/chapters/ch/storyboard-drafts/' + draft_id
    response = await client.post(base + '/deliver?project_id=p', json={'revision': 2, 'task_ids': ['candidate']})
    assert response.status_code == 409 and '失效' in response.text, response.text
    progress = (await client.get(base + '?project_id=p')).raise_for_status().json()['data']
    assert progress['scenes'][0]['title'] == '雨' and progress['revision'] == 3
    assert not progress['runs'] and progress['stale_scene_ids'] == ['scene']
    async with client.canvas_sessions() as db:
        task = await db.get(Task, 'candidate')
        assert task.input_snapshot == snapshot and task.result == result
