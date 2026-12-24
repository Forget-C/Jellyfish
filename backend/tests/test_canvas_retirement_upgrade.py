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
    async with client.canvas_sessions.kw['bind'].begin() as connection:
        await connection.run_sync(protect_retired_writes)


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
        db.add_all([Task(initiator_user_id="admin", tenant_id="default", id=kind, kind=kind, status='running', input_snapshot={'canvas_id': key}) for kind in writers])
        db.add(Task(initiator_user_id="admin", tenant_id="default", id='unrelated', kind='image_generation', status='running', input_snapshot={'canvas_id': 'other'}))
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
        session.pending_token = None
        session.sequence = 2
        session.pending_request = {'command': {'request_id': 'interrupted', 'text': '暂停的改稿'},
                                   'model_id': 'assistant', 'context': {'cards': [old]}}
    await upgrade(client)
    await upgrade(client)
    url = '/canvases/' + key
    response = await client.post(canvas_chat_action_url(url, '/proposals/old'), json={
        'action': 'approve', 'group_ids': ['second'], 'expected_revision': 0, 'decision_id': 'held'})
    assert response.status_code == 409 and '失效' in response.text, response.text
    history = (await read_canvas_chat_snapshot(client, url)).raise_for_status().json()['data']['history']
    old_turn, current, interrupted = history['turns']
    assert interrupted['stopped'] and '退役' in interrupted['reply']
    assert old_turn['reply'] == '回复保留' and old_turn['proposal']['groups'][0]['state'] == 'applied'
    assert old_turn['proposal']['groups'][1]['state'] == 'superseded'
    assert current['proposal']['state'] == 'pending'
    async with client.canvas_sessions() as db:
        assert (await db.get(Task, 'unrelated')).status == 'running'
        assert (await db.get(GenerationCanvas, key)).document['cards'] == [old]


@pytest.mark.asyncio
@pytest.mark.parametrize('legacy_standard', ['retired', 'standard', 'manual'])
async def test_chapter_delivery_refuses_only_expired_candidates(canvas_client, legacy_standard):
    async def migrate_candidate():
        if legacy_standard == 'manual':
            await manual_upgrade(client)
        elif legacy_standard == 'standard':
            from tests.test_canvas_standard_upgrade import upgrade as convert
            await convert(client.canvas_sessions)
        else:
            await upgrade(client)

    client = canvas_client
    draft_id = uuid4().hex
    await client.post('/chapters', json={'id': 'ch', 'project_id': 'p', 'title': '雨', 'index': 1, 'raw_text': '下雨'})
    snapshot = {'canvas_id': 'new-canvas', 'scene_id': 'scene', 'run_args': {}}
    result = {'document': {'project_id': 'p', 'cards': [{'type': 'direction.composition', 'id': 'old'}]}}
    if legacy_standard == 'manual':
        result['document']['cards'] = [{'type': 'direction.criterion', 'id': 'shared'}]
    elif legacy_standard == 'standard':
        result['document']['cards'] = [{'type': 'direction.criterion', 'id': 'shared', 'standard': {'text': '左手'}}]
    async with client.canvas_sessions.begin() as db:
        db.add(StoryboardDraft(id=draft_id, chapter_id='ch', name='草稿', revision=2, raw_text='下雨',
                               canvas_id='new-canvas', stage='configure', task_ids={'scene': 'candidate'},
                               scenes=[{'id': 'scene', 'title': '雨', 'span': {'start': 0, 'end': 2}}]))
        db.add(Task(initiator_user_id="admin", tenant_id="default", id='candidate', target_type='storyboard_draft', target_id=draft_id, kind='directing_storyboard',
                    status='running', project_id='p', input_snapshot=snapshot))
    with pytest.raises(RuntimeError, match='candidate'):
        await migrate_candidate()
    async with client.canvas_sessions.begin() as db:
        task = await db.get(Task, 'candidate')
        task.status, task.result = 'succeeded', result
    await migrate_candidate()
    await migrate_candidate()
    base = '/chapters/ch/storyboard-drafts/' + draft_id
    response = await client.post(base + '/deliver?project_id=p', json={'revision': 2, 'task_ids': ['candidate']})
    assert response.status_code == 409 and '失效' in response.text, response.text
    progress = (await client.get(base + '?project_id=p')).raise_for_status().json()['data']
    assert progress['scenes'][0]['title'] == '雨' and progress['revision'] == 3
    assert not progress['runs'] and progress['stale_scene_ids'] == ['scene']
    async with client.canvas_sessions() as db:
        task = await db.get(Task, 'candidate')
        assert task.input_snapshot == snapshot and task.result == result


@pytest.mark.asyncio
async def test_upgrade_retains_unaffected_groups_and_history(canvas_client):
    from app.models.canvas_assistant import CanvasAssistantPreview
    from app.models.generation_canvas import CanvasCheckReport
    from app.schemas.generation_canvas import TextContentCard
    from app.services.approval import ApprovalAccess, ApprovalScope, ApprovalService
    from app.services.generation_canvas.approved_edits import CanvasEditApprovals
    from app.services.generation_canvas.edits import CanvasEditGroup, canvas_edits
    from app.services.task_service import utcnow
    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '分组'})).raise_for_status().json()['data']
    key = canvas['id']
    url = '/canvases/' + key
    access = ApprovalAccess(scope=ApprovalScope(kind='canvas', id=key), actor_id='artist', permissions={'submit', 'read', 'decide'})
    async with client.canvas_sessions.begin() as db:
        plan = await canvas_edits(db, None).preview(key, [
            CanvasEditGroup(id=name, cards=[TextContentCard(id=name, text='direction.movement')]) for name in ['retired', 'current']])
        request = await CanvasEditApprovals(db).submit(access, None, plan, object_id='old', version='1', idempotency_key='old')
        row = await db.get(GenerationCanvas, key)
        row.document = {**row.document, 'cards': [{'id': 'retired', 'type': 'direction.movement'}]}
        row.card_types = {'m': 'model.text'}
        db.add(CanvasAssistantPreview(id='preview', canvas_id=key, source_id='old', model_id='model', basis='old',
                                      draft=False, snapshot={'proposal': {'target': {'kind': 'movement_field'}}}))
        source = {'canvas_id': key, 'card_id': 'retired', 'port_id': 'text', 'position': 0}
        report = {'id': 'old-check', 'check_card_id': 'm', 'created_at': utcnow().isoformat(), 'scope': 'all',
                  'basis': {'target_card_id': 'm', 'revision': 1, 'basis_hash': 'basis', 'model_id': None,
                            'parameters': {}, 'input': {'card_id': 'm', 'text': '历史正文'}},
                  'items': [{'id': 'lost', 'category': 'movement', 'label': '运镜', 'source': source,
                             'field_id': 'speed', 'requirement': '推近', 'enabled': True}],
                  'results': [{'item_id': 'lost', 'outcome': 'risk', 'message': '原结论', 'boundary': '文字'}]}
        report['basis']['input']['used'] = [{
            'source': source, 'modality': 'text', 'text': '推近',
            'payload': {'kind': 'design', 'design_type': 'direction.movement', 'text': '推近',
                        'fields': {'movement_speed': {'text': '慢'}}, 'scope': {}, 'participant_id': None},
        }, {
            'source': {**source, 'card_id': 'shot'}, 'modality': 'text', 'text': '回望',
            'payload': {'kind': 'design', 'design_type': 'direction.shot', 'text': '回望', 'scope': {},
                        'fields': {'visible_result': {}, 'narrative_role': {}, 'estimated_duration': {}},
                        'participant_id': None},
        }]
        db.add(CanvasCheckReport(id='old-check', canvas_id=key, check_card_id='m', created_at=utcnow(), report=report))
    await upgrade(client)
    await upgrade(client)
    async with client.canvas_sessions() as db:
        assert (await ApprovalService(db).read(access, request.id)).group_states == {'retired': 'expired', 'current': 'pending'}
        assert await db.get(CanvasAssistantPreview, 'preview') is None
        stored = (await db.get(CanvasCheckReport, 'old-check')).report
    reports = (await client.get(url + '/checks/m/reports')).raise_for_status().json()['data']
    archived = (await client.get(url + '/check-reports/archived')).raise_for_status().json()['data']
    assert archived == reports
    assert reports[0]['results'][0]['message'] == '原结论'
    assert reports[0]['basis']['input']['used'][0]['text'] == '推近'
    assert reports[0]['basis']['input']['used'][1]['payload']['design_type'] == 'direction.shot'
    assert stored['basis']['input']['text'] == '历史正文'
    assert stored['basis']['input']['used'][0]['source'] == source
    assert stored['basis']['input']['used'][0]['payload'] == {'kind': 'text', 'text': '推近'}
    response = await client.post(url + '/checks/m/reports/old-check/recheck', json={'request_id': 'retired-recheck', 'item_id': 'lost', 'clarification': '再核对'})
    assert response.status_code == 404, response.text


async def manual_upgrade(client):
    from app.services.generation_canvas.retirement_upgrade import upgrade_manual_acceptance
    async with client.canvas_sessions.kw['bind'].begin() as connection:
        await connection.run_sync(upgrade_manual_acceptance)


@pytest.mark.asyncio
async def test_manual_upgrade_blocks_old_writers_before_expiring_pending_edits(canvas_client):
    from app.models.generation_canvas import CanvasCheckReport
    from app.services.task_service import utcnow

    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '验收'})).raise_for_status().json()['data']
    key = canvas['id']
    url = '/canvases/' + key
    old = {'id': 'gen', 'type': 'model.text', 'automatic_check': {'enabled': True}}
    plan = proposal()
    plan['groups'][1]['edits'][0]['card_id'] = 'gen'
    async with client.canvas_sessions.begin() as db:
        row = await db.get(GenerationCanvas, key)
        row.document = {**row.document, 'cards': [old]}
        db.add(CanvasAssistantSession(canvas_id=key, sequence=1, pending_token='lease',
                                     pending_request={'command': {'request_id': 'answer'}}))
        await db.flush()
        db.add(CanvasAssistantTurn(canvas_id=key, request_id='edit', sequence=1, model_id='assistant',
                                   text='改稿', reply='已修改第一镜', proposal=plan))
        db.add(CanvasCheckReport(id='report', canvas_id=key, check_card_id='removed', created_at=utcnow(), report={
            'id': 'report', 'check_card_id': 'removed', 'created_at': utcnow().isoformat(), 'automatic': True,
            'scope': 'all', 'items': [], 'results': [], 'basis': {
                'target_card_id': 'gen', 'revision': 0, 'basis_hash': 'fixed', 'parameters': {}, 'model_id': None,
                'input': {'card_id': 'gen', 'text': '旧版实际输入'},
            },
        }))
        db.add_all([
            Task(initiator_user_id="admin", tenant_id="default", id='generate', kind='image_generation', status='running', input_snapshot={'canvas_id': key}),
            Task(initiator_user_id="admin", tenant_id="default", id='dispatch', kind='canvas_auto_check', status='queued', input_snapshot={'canvas_id': key}),
            Task(initiator_user_id="admin", tenant_id="default", id='check', kind='canvas_check', status='queued', target_id='report'),
            Task(initiator_user_id="admin", tenant_id="default", id='unrelated', kind='video_generation', status='running', input_snapshot={'canvas_id': 'other'}),
        ])
    with pytest.raises(RuntimeError) as blocked:
        await manual_upgrade(client)
    assert all(f'{key}/{name}' in str(blocked.value) for name in ['answer', 'generate', 'dispatch', 'check'])
    assert 'unrelated' not in str(blocked.value)
    async with client.canvas_sessions.begin() as db:
        assert (await db.get(CanvasAssistantTurn, (key, 'edit'))).proposal == plan
        assert (await db.get(GenerationCanvas, key)).document['cards'] == [old]
        for name in ('generate', 'dispatch', 'check'):
            (await db.get(Task, name)).status = 'succeeded'
        session = await db.get(CanvasAssistantSession, key)
        session.pending_token = None
        session.pending_request = {'command': {'request_id': 'answer'}, 'context': {'cards': [old]}}
    await manual_upgrade(client)
    await manual_upgrade(client)
    response = await client.post(canvas_chat_action_url(url, '/proposals/edit'), json={
        'action': 'approve', 'group_ids': ['second'], 'expected_revision': 0, 'decision_id': 'late'})
    assert response.status_code == 409 and '失效' in response.text
    history = (await read_canvas_chat_snapshot(client, url)).raise_for_status().json()['data']['history']
    previous, interrupted = history['turns']
    assert previous['reply'] == '已修改第一镜' and previous['proposal']['groups'][0]['state'] == 'applied'
    assert previous['proposal']['groups'][1]['state'] == 'superseded'
    assert interrupted['stopped']
    reopened = (await client.get(url)).raise_for_status().json()['data']
    assert reopened['id'] == key
    assert 'automatic_check' not in reopened['document']['cards'][0]
    assert reopened['revision'] == 1
    archived, = (await client.get(url + '/check-reports/archived')).raise_for_status().json()['data']
    assert archived['automatic'] and archived['id'] == 'report'
    assert archived['basis']['input']['text'] == '旧版实际输入'


@pytest.mark.asyncio
async def test_manual_upgrade_checks_frozen_writes_after_document_has_changed(canvas_client):
    from app.models.generation_canvas import CanvasRun, CanvasRunNode

    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '已修改'})).raise_for_status().json()['data']
    key = canvas['id']
    snapshot = {'automatic_checks': [{'card': {'id': 'gen'}}], 'input': {'text': '实际提交'}}
    async with client.canvas_sessions.begin() as db:
        db.add(CanvasRun(id='run', canvas_id=key, revision=0))
        await db.flush()
        db.add(CanvasRunNode(id='node', canvas_id=key, run_id='run', card_id='gen', status='running',
                             basis={}, basis_hash='old', execution_snapshot=snapshot))
        db.add(Task(initiator_user_id="admin", tenant_id="default", id='dispatch', kind='canvas_auto_check', status='queued', input_snapshot={'canvas_id': key}))
    with pytest.raises(RuntimeError) as blocked:
        await manual_upgrade(client)
    assert f'{key}/node' in str(blocked.value) and f'{key}/dispatch' in str(blocked.value)
    async with client.canvas_sessions.begin() as db:
        (await db.get(CanvasRunNode, 'node')).status = 'succeeded'
        (await db.get(Task, 'dispatch')).status = 'succeeded'
    await manual_upgrade(client)
    await manual_upgrade(client)
    async with client.canvas_sessions() as db:
        assert (await db.get(CanvasRunNode, 'node')).execution_snapshot == snapshot
        assert (await db.get(Task, 'dispatch')).status == 'succeeded'


@pytest.mark.asyncio
async def test_manual_upgrade_defers_approved_generation_and_expires_unaccepted_preview(canvas_client):
    from app.models.approval import ApprovalRequest, ApprovalSubject
    from app.models.canvas_generation_approval import CanvasGenerationApproval

    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '生成审批'})).raise_for_status().json()['data']
    key = canvas['id']
    async with client.canvas_sessions.begin() as db:
        db.add(ApprovalSubject(id='subject', scope_key='canvas', scope_kind='canvas', scope_id=key,
                               object_type='generation', object_id='gen'))
        await db.flush()
        for state in ('approved', 'pending'):
            db.add(ApprovalRequest(id=state, subject_id='subject', version='1', submission_key=state,
                                   submission_hash='hash', applicant_id='a', snapshot_ref='preview',
                                   group_ids=['generate'], group_states={'generate': state}))
            db.add(CanvasGenerationApproval(request_id=state, canvas_id=key, card_id='gen', group_id='generate',
                                           basis_hash='basis', preview={'automatic_checks': [{'target_card_id': 'gen'}]}))
    with pytest.raises(RuntimeError, match=f'{key}/approved'):
        await manual_upgrade(client)
    async with client.canvas_sessions.begin() as db:
        assert (await db.get(ApprovalRequest, 'pending')).group_states == {'generate': 'pending'}
        entry = await db.get(CanvasGenerationApproval, 'approved')
        entry.state, entry.task_id = 'succeeded', 'original'
    await manual_upgrade(client)
    await manual_upgrade(client)
    async with client.canvas_sessions() as db:
        assert (await db.get(ApprovalRequest, 'pending')).group_states == {'generate': 'expired'}
        assert (await db.get(CanvasGenerationApproval, 'approved')).task_id == 'original'
        assert (await db.get(ApprovalRequest, 'approved')).group_states == {'generate': 'approved'}


@pytest.mark.asyncio
async def test_manual_upgrade_closes_conflict_retries_only_for_old_requirements(canvas_client):
    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '写入冲突'})).raise_for_status().json()['data']
    key = canvas['id']
    plan = proposal('conflict')
    plan['groups'][0]['edits'][0]['target'] = {'kind': 'acceptance_requirement', 'requirement_id': 'local'}
    audit = [{'outcome': 'conflict', 'decision_id': 'old', 'group_ids': ['first']}]
    async with client.canvas_sessions.begin() as db:
        db.add(CanvasAssistantSession(canvas_id=key, sequence=1))
        await db.flush()
        db.add(CanvasAssistantTurn(canvas_id=key, request_id='edit', sequence=1, model_id='assistant',
                                   text='改稿', reply='存在冲突', proposal=plan, approval_audit=audit))
    await manual_upgrade(client)
    await manual_upgrade(client)
    async with client.canvas_sessions() as db:
        turn = await db.get(CanvasAssistantTurn, (key, 'edit'))
        assert turn.approval_audit == [{**audit[0], 'abandoned': True}]
        assert turn.proposal['groups'][1]['state'] == 'pending'
