"""S08 V1。只投递人工候选，采用依据和可继续范围均由业务契约判断。"""
import json
import subprocess
from itertools import cycle
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException
from langchain_core.messages import AIMessage

from app.core.tenant_access import TenantAsyncSession
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.production_objects import ObjectDesign
from app.schemas.studio.shooting_plans import PlanDirection
from app.services.chapters.plan_impact import adopted_basis, design_reviews
from app.services.chapters.production_objects import update_designs
from app.services.directing.errors import DirectingOutputError
from app.services.one_shot_agents import PLAN_DIRECTION
from app.services.studio.plan_references import require_plan_image
from app.services.chapters.direction_agent import direct
from app.services.chapters.plan_direction import check_choice, collaboration_scope, matching_inputs, requested_scope
from tests.agent_validation.test_shooting_facts import convert, edited, plan, span, two_ages


@pytest.mark.asyncio
async def test_split_candidate_is_local_to_its_collaboration():
    current = sample()
    scope = await collaboration_scope(None, 'project', current, 'offer', True, None)
    answer, reads = submit(scope, proposal('room', '冷色墙面'), proposal('room', '背影'),
                           proposal('offer', '脚步', sound=dict(layers='脚步')))
    assert reads[1]['candidate']['art']['text'] == '冷色墙面'
    assert 'candidate' not in reads[2]
    assert answer.parts['camera']['text'] == '背影\n摄影要求：保持原焦距'
    assert await matching_inputs(None, 'project', current, scope, answer.model_dump()) == ['art', 'camera', 'sound']
    separate = await requested_scope(None, 'project', current, 'room', False, None, '', profession='camera')
    assert '冷色墙面' not in separate.model_dump_json()
    db, chapter, task_id = receipt_session(scope, answer)
    sound_choice = PlanDirection(sound={'offer': dict(layers='脚步')}).model_dump()
    await check_choice(db, chapter, current, task_id, sound_choice)
    with pytest.raises(HTTPException, match='共同采用'):
        await check_choice(db, chapter, current, task_id, PlanDirection(camera={
            'room': dict(text=answer.parts['camera']['text'], video_ratio='')}).model_dump())
    current.requirements['art_requirements'] = '暖色'
    assert await matching_inputs(None, 'project', current, scope, answer.model_dump()) == ['sound']
    db, chapter, task_id = receipt_session(scope, answer)
    sound_only = PlanDirection(sound={'offer': dict(layers='脚步')}).model_dump()
    await check_choice(db, chapter, current, task_id, sound_only)
    with pytest.raises(HTTPException) as linked:
        await check_choice(db, chapter, current, task_id, dict(sound_only, camera={
            'room': dict(video_ratio='', text=answer.parts['camera']['text'])}))
    assert linked.value.status_code == 409
    current.direction = PlanDirection(art={'room': dict(text='冷色墙面')}).model_dump()
    adopted = await requested_scope(None, 'project', current, 'room', False, None, '', profession='camera')
    assert adopted.camera['environment'] == '冷色墙面'


def receipt_session(scope, answer):
    """数据库与授权策略为输入替身。任务正文来自本次工具查阅与候选校验。"""
    chapter = SimpleNamespace(id='chapter', project_id='project')
    task = SimpleNamespace(id='task', kind=PLAN_DIRECTION.key, status='succeeded', target_removed=False,
                           project_id='project', target_type='shooting_direction', target_id='plan',
                           initiator_user_id='author', result=answer.model_dump(),
                           input_snapshot=dict(agent_input=scope.model_dump(), task_public_metadata=dict(chapter_id='chapter')))
    db = Mock(spec=TenantAsyncSession)
    db.get.return_value = task
    db.access.principal.user.user_id = 'author'
    db.access.policy.allows = AsyncMock(return_value=True)
    project = SimpleNamespace(id='project', tenant_id='tenant')
    db.execute.side_effect = cycle([Mock(one_or_none=Mock(return_value=row)) for row in [task, project]])
    return db, chapter, task.id


def sample():
    script, _, _ = two_ages()
    current = plan(script)
    current.__dict__.update(id='plan', chapter_id='chapter', name='测试', revision=1, basis_version='a' * 64,
                            design_data={}, object_reviews=[], manual_objects=[], arrangements={},
                            shared_looks=[], object_designs=[])
    current.requirements['cinematography_requirements'] = '保持原焦距'
    current.direction = None
    return current


def proposal(target, text, **fields):
    return dict(target=target, text=text, status='candidate', excerpt='青年林渡伸手。', **fields)


def submit(scope, *proposals):
    """仅替代模型传输。由正式工具提供材料，正式校验器决定候选是否成立。"""
    replies = []
    for row in proposals:
        replies.extend([AIMessage(content='', tool_calls=[dict(name='read_direction_scope', args={}, id='read')]),
                        AIMessage(content=json.dumps(row, ensure_ascii=False))])
    transport = Mock()
    transport.invoke.side_effect = replies
    result = direct(transport, scope)
    reads = [json.loads(call.args[0][-1].content) for call in transport.invoke.call_args_list[1::2]]
    print(result)
    return result, reads


@pytest.mark.asyncio
async def test_performance_requires_current_participant_and_authority():
    current = sample()
    scope = await requested_scope(None, 'project', current, 'young', False, None, '', profession='performance')
    with pytest.raises(DirectingOutputError, match='范围或依据'):
        submit(scope, proposal('old', '握紧'))
    answer, _ = submit(scope, proposal('young', '握紧'))
    db, chapter, task_id = receipt_session(scope, answer)
    choice = PlanDirection(performance={'young': '握紧'}).model_dump()
    await check_choice(db, chapter, current, task_id, choice)
    db.access.policy.allows.return_value = False
    with pytest.raises(HTTPException) as denied:
        await check_choice(db, chapter, current, task_id, choice)
    assert denied.value.status_code == 403
    db.access.policy.allows.return_value = True
    current.structured_script['scenes'][0]['participants'][0]['position'] = '桌右'
    with pytest.raises(HTTPException) as stale:
        await check_choice(db, chapter, current, task_id, choice)
    assert stale.value.status_code == 409
    assert current.direction is None


def test_exception_survives_shared_edit_and_restore():
    current = plan(edited('synced'))
    first, middle, last = current.shooting_order
    current.object_reviews = []
    current.design_data = {}
    current.direction = PlanDirection(
        shared=[dict(targets=[first, middle, last], text='冷光')],
        decisions={last: '烛光'},
        art={key: dict(place_id='', text='灰墙') for key in (first, last)}).model_dump()
    current.design_data = adopted_basis(current, {}, current.direction, None)
    current.direction['shared'][0]['text'] = '晨光'
    assert design_reviews(current) == {'art': {first: ['direction']}}
    current.requirements['art_requirements'] = '保留裂纹'
    current.direction['shared'][0]['text'] = '冷光'
    assert design_reviews(current) == {'art': {first: ['requirements'], last: ['requirements']}}
    current.requirements.clear()
    assert design_reviews(current) == {}


@pytest.mark.asyncio
async def test_reveal_distinguishes_reference_hint_and_explicit_conflict():
    current = sample()
    current.structured_script['requirements'] = '暂不露脸'
    fields = dict(scene_id='room', object_id='identity:林渡', purposes=['subject'], members=[], relations=[])
    design = ObjectDesign(**fields, reference_file_id='front-photo', reference_note='正面照仅指导体态')
    current.object_designs = update_designs([], design, None)
    ordinary = await requested_scope(None, 'project', current, 'room', False, None, '', profession='camera')
    assert '正面照' not in ordinary.model_dump_json()
    scope = await requested_scope(None, 'project', current, 'room', False, None, '', profession='camera', reveal_check=True)
    review = dict(reference='正面照仅指导体态', hint='袖章暗示身份', risk='玻璃反光', conflict='无', impact='无', requires=[])
    result, reads = submit(scope, dict(camera=proposal('room', '手部特写，露袖章'), reveal=review))
    assert reads[0]['script_requirements'] == '暂不露脸'
    assert reads[0]['camera']['designs'][0]['reference_note'] == '正面照仅指导体态'
    assert 'front-photo' not in json.dumps(reads)
    assert result.status == 'candidate' and result.reveal.hint == '袖章暗示身份'
    review.update(conflict='正脸特写', impact='提前露脸', requires=['reveal'])
    blocked, _ = submit(scope, dict(camera=proposal('room', '正脸特写'), reveal=review))
    assert blocked.status == 'blocked'
    assert blocked.reveal.reference == result.reveal.reference
    current.object_designs[0]['reference_note'] = '仅参考袖章'
    assert await matching_inputs(None, 'project', current, scope, result.model_dump()) == []
    assert await matching_inputs(None, 'project', current, ordinary, {}) == ['single']


@pytest.mark.asyncio
async def test_missing_reference_requires_explicit_reselection():
    db = Mock(spec=TenantAsyncSession)
    db.access.principal.membership.is_tenant_admin = True
    db.scalar.return_value = None
    with pytest.raises(HTTPException) as missing:
        await require_plan_image(db, SimpleNamespace(project_id='project'), 'front-photo')
    assert missing.value.status_code == 409
    assert '重新选择' in missing.value.detail
    db.scalar.assert_awaited_once()


def test_waiting_is_limited_to_one_direct_source():
    text = '场1\n动作：林渡拿着钥匙。\n场2\n动作：林渡左手受伤。\n场3\n动作：林渡用受伤的左手拿钥匙。'
    draft = convert(text, []).model_dump()
    first, second, last = draft['scenes']
    target = last['items'][0]
    edges = draft['conversion']['continuity']
    for scene, kind, subject in [(first, '持有', '钥匙'), (second, '伤势', '左手')]:
        edges.append(dict(span(text, target['text']), source=scene['items'][0]['id'],
                          target=target['id'], kind=kind, subject=subject))
    script = AdoptedScript.model_validate(draft)
    order = [scene.id for scene in script.scenes]
    cases = []
    for key, injury in [('script', 'script'), ('board', 'script'), ('board', 'board'), ('footage', 'script'), ('footage', 'board'), ('look', 'board')]:
        direction = PlanDirection(continuity=[dict(edge=edges[0], need=key, shot='镜2' if key == 'footage' else ''),
                                              dict(edge=edges[1], need=injury)])
        cases.append(dict(shooting_order=order, direction=direction.model_dump()))
    cases.append(dict(cases[1], shooting_order=order[1:]))
    payload = dict(script=script.model_dump(mode='json'), cases=cases)
    renderer = Path(__file__).resolve().parents[3] / 'front/tests/shootingContinuityV1.mjs'
    output = subprocess.check_output(['node', renderer], input=json.dumps(payload), text=True, cwd=renderer.parent.parent)
    ready, single, both, footage, mixed, look, excluded = json.loads(output)
    print(output)
    assert ready.count('已有依据，可继续') == 2
    assert single.count('有效授权内可自动等待此场') == 1 and single.count('已有依据，可继续') == 1
    assert both.count('齐备后请主动继续') == 2 and '自动等待' not in both
    assert '缺少指定前镜选用素材' in footage and '镜2' in footage and '自动等待' not in footage
    assert '缺少指定前镜选用素材' in mixed and '主动继续' in mixed and '自动等待' not in mixed
    assert '缺少造型决定' in look and '主动继续' in look and '自动等待' not in look
    assert '来源不在可等待的前场范围内' in excluded and '自动等待' not in excluded


def test_camera_reviews_only_changed_scene_blocking_until_restored():
    current = sample()
    current.structured_script['scenes'].append(dict(current.structured_script['scenes'][0],
                                                    id='later', participants=[], items=[dict(current.structured_script['scenes'][0]['items'][0],
                                                    id='later-item', participant_ids=[], participation={})]))
    current.direction = PlanDirection(
        camera={key: dict(text='跟随', video_ratio='') for key in ('room', 'later')},
        blocking={'offer': dict(trigger='伸手', outcome='none', moves=[
            dict(participant='young', start='桌左', path='桌后绕行', end='门口')])}).model_dump()
    current.design_data = adopted_basis(current, {}, current.direction, None)
    move = current.direction['blocking']['offer']['moves'][0]
    move['path'] = '桌前经过'
    assert design_reviews(current) == {'camera': {'room': ['blocking']}}
    move['path'] = '桌后绕行'
    assert design_reviews(current) == {}


@pytest.mark.asyncio
async def test_sound_uses_only_adopted_audibility_in_single_and_team():
    current = sample()
    current.direction = PlanDirection(
        art={'room': dict(text='灰墙')},
        spaces=[dict(targets=['room'], layout='桌后通道', audibility='隔音门外听不到对白')]).model_dump()
    single = await requested_scope(None, 'project', current, 'offer', False, None, '', profession='sound')
    team = await collaboration_scope(None, 'project', current, 'offer', True, None)
    assert team.parts['sound'] == single
    assert single.scenes[0]['audibility'] == '隔音门外听不到对白'
    assert '桌后通道' not in single.model_dump_json()
    space = current.direction['spaces'][0]
    space['conflict'] = True
    assert not await matching_inputs(None, 'project', current, single, {})
    space['conflict'] = False
    current.direction['sound'] = dict(offer=dict(layers='脚步'))
    current.design_data = adopted_basis(current, {}, current.direction, None)
    space['layout'] = '桌前通道'
    assert design_reviews(current) == {}
    space['audibility'] = '门外也可听'
    assert design_reviews(current) == {'sound': {'offer': ['spaces']}}


@pytest.mark.asyncio
async def test_sound_space_needs_current_place_access_even_when_visual_decisions_are_reused():
    current = sample()
    current.direction = PlanDirection(
        art={'room': dict(text='灰墙', place_id='studio')},
        camera={'room': dict(text='固定', video_ratio='')},
        spaces=[dict(targets=['room'], layout='灰墙后有门', audibility='门外听不到对白')]).model_dump()
    db = Mock(spec=TenantAsyncSession)
    db.access.principal.membership.tenant_id = 'tenant'
    db.access.policy.allows = AsyncMock(return_value=True)
    db.get.side_effect = lambda _, key, **kwargs: {
        'studio': SimpleNamespace(id='studio', name='摄影棚', project_id='project', description='场所内部资料'),
        'project': SimpleNamespace(id='project'),
    }[key]
    scope = await collaboration_scope(db, 'project', current, 'offer', False, None)
    assert list(scope.parts) == ['sound']
    assert scope.parts['sound'].scenes[0]['audibility'] == '门外听不到对白'
    assert '场所内部资料' not in scope.model_dump_json()
    db.access.policy.allows.return_value = False
    assert await matching_inputs(db, 'project', current, scope, {}) == []
    with pytest.raises(HTTPException) as revoked:
        await requested_scope(db, 'project', current, 'offer', False, None, '', profession='sound')
    assert revoked.value.status_code == 403


@pytest.mark.asyncio
@pytest.mark.parametrize('rejected', [False, True])
async def test_partial_transport_retains_authorized_art(rejected):
    import httpx
    from app.services.directing.errors import InterruptedDirection

    current = sample()
    scope = await collaboration_scope(None, 'project', current, 'offer', True, None)
    first = AIMessage(content='', tool_calls=[dict(name='read_direction_scope', args={}, id='read')])
    error = httpx.HTTPStatusError('rejected', request=None, response=httpx.Response(400)) if rejected else httpx.ReadTimeout('unknown')
    transport = Mock()
    transport.invoke.side_effect = [first, AIMessage(content=json.dumps(proposal('room', '灰墙'))), error]
    with pytest.raises(InterruptedDirection) as stopped:
        direct(transport, scope)
    assert transport.invoke.call_count == 3
    assert stopped.value.code == ('submission_failed' if rejected else 'chapter_request_unknown')
    assert stopped.value.result['parts']['art']['text'] == '灰墙'
    assert stopped.value.result['parts']['camera']['status'] == 'failed'


def test_only_used_look_changes_trigger_review():
    current = sample()
    current.direction = PlanDirection(art={'room': dict(text='灰墙', place_id='')}).model_dump()
    current.shared_looks = [dict(id='winter', name='冬衣'), dict(id='summer', name='短衫')]
    current.object_designs = [dict(scene_id='room', object_id='young', look_id='winter')]
    current.design_data = adopted_basis(current, {}, current.direction, None)
    current.shared_looks[1]['name'] = '衬衫'
    assert not design_reviews(current)
    current.shared_looks[0]['name'] = '黑色冬衣'
    assert design_reviews(current) == {'art': {'room': ['objects']}}
    current.shared_looks[0]['name'] = '冬衣'
    assert not design_reviews(current)
