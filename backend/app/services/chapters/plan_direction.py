"""以方案实际采用的剧本和要求受理导演任务。"""
from copy import deepcopy
from hashlib import sha256
import json
from typing import Literal, get_args
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select

from app.core.contracts.task import TaskStatus
from app.core.tenant_access import request_initiator
from app.models.task import Task
from app.schemas.studio.shooting_plans import ObjectQuestion, PositionPrompt

from app.services.chapters.shot_structure import StructureRequest, attach_structure
from app.services.chapters.direction_agent import DirectionScope
from app.services.chapters.shooting_plans import blocking_positions, performance_targets, project_place, read
from app.services.chapters.plan_impact import production_for_plan, visual_materials
from app.services.chapters.plan_editor import require_editor
from app.services.one_shot_agents import PLAN_DIRECTION
from app.services.one_shot_tasks import create_one_shot_task, find_one_shot_request


Profession = Literal['storyboard', 'direction', 'art', 'camera', 'sound', 'editing', 'performance', 'blocking', 'objects']


class CorrectionPart(BaseModel, extra='forbid'):
    shot_id: UUID
    focus: Literal['blocking', 'sound']


class ShotReview(BaseModel, extra='forbid'):
    """默认只读核对已保存镜头。单镜补漏需明确授权，并独立复查。"""
    focus: Literal['all', 'coverage', 'direction', 'camera', 'art', 'performance', 'blocking', 'editing', 'sound']
    shot_id: UUID | None = None
    correction: str | None = Field(None, min_length=1, max_length=500,
                                   description='本镜遗漏问题与已有尝试。仅 sound 补声音或 blocking 补动作收尾，采用后才改稿。')
    restart: bool = Field(False, strict=True, description='重新授权本镜修正，不携带已有尝试')
    package: list[CorrectionPart] = Field(default_factory=list, description='共同处理的镜头及专业，含本项。各项单独授权，以同一问题和相同位置集合配套。')
    retry: bool = Field(False, strict=True, description='仅局部补漏可授权。独立复查确认新依据或实质进展且额度足够时最多再补一次。')
    scenes: list[str] = Field(default_factory=list, description="除 target 外同时审查的场次")


class PromptDraft(PositionPrompt):
    """首次编写可没有现稿。"""
    text: str = ''


class PromptCorrection(BaseModel, extra='forbid'):
    """授权修正本人同版审查回执中的一项，不允许改绑素材。"""
    review_id: str = Field(min_length=1, max_length=64)
    index: int = Field(ge=0, strict=True, description="审查发现的零基序号")
    retry: bool = Field(False, strict=True, description="有实质进展或新依据且额度允许时再试一次")


class DirectionRequest(BaseModel):
    storyboard_operation_id: UUID | None = Field(
        None, description='本人同一方案内同批分镜任务的共用操作编号。重试沿用原编号，省略表示单独授权。')
    prompt_correction: PromptCorrection | None = None
    prompt_review: list[PositionPrompt] | None = Field(None, min_length=1, description="只读核对单份正文或同镜同拍法按时序连续的片段正文")
    writing: PromptDraft | None = Field(None, description='单独授权对该位置的现稿和已选引用智能编写')
    shot_review: ShotReview | None = None
    model_config = ConfigDict(extra='forbid')
    structure: StructureRequest | None = None
    wait_for_scene: str | None = Field(None, min_length=1, description='单独授权等待指定前场正式分镜齐备后自动生成一次本场草案')
    storyboard: bool = Field(False, description='生成待审文字分镜，指定 shot_review 时核对已保存分镜')
    object_question: ObjectQuestion | None = None
    blocking: bool = Field(False, description="仅为指定剧本条目生成走位候选")
    performance: bool = Field(False, description="单独生成指定剧本参与者的本场表演")
    editing: bool = Field(False, description='仅为指定剧本场次生成剪辑候选')
    coordinate_from: str | None = Field(None, min_length=1, max_length=64, description="另授权调度与导演核对本场受阻的摄影任务，只可提出摄影候选")
    collaboration: Literal["combined", "split"] | None = Field(None, description="以本条所属场次补缺美术、摄影及本条声音")
    sound: bool = Field(False, description='仅为指定剧本条目生成声音候选')
    reveal_check: bool = Field(False, description="摄影单项另授权核对本场声音、剪辑和参考用途文字，不发送图片")
    camera: bool = Field(False, description="为指定场次单独生成摄影方向")
    art_place: str | None = Field(None, max_length=64, description='单项美术或协作补缺美术可指定项目场所编号，空串表示仅用文字，不可借协作更换已有场所')
    suggestion: str = Field(default='', max_length=2000, description='只指导本次所选专业和位置的判断')
    edit_token: UUID
    redo: bool = False
    request_id: UUID
    revision: int = Field(ge=1)
    target: str = Field(description='指定场次或条目 ID，表演使用参与者 ID，空字符串表示方案拍摄范围内的完整阐述')


    def single_profession(self) -> Profession:
        """在请求边界将兼容的多选标记收敛成一次单项授权。"""
        selected = [key for key in get_args(Profession) if getattr(self, key, False)]
        if self.art_place is not None and not self.collaboration:
            selected.append('art')
        if self.object_question:
            selected.append('objects')
        if len(selected) > 1 or (self.collaboration and selected):
            raise HTTPException(422, '不同专业请单独授权或使用协作补缺')
        return selected[0] if selected else 'direction'


def _pending_items(script):
    proof = script.get('conversion') or {}
    pending = {row['target'] for row in proof.get('pending_participants', [])}
    pending.update(key for row in proof.get('fact_waits', []) for key in row['targets'])
    pending.update(key for row in script.get('recipient_edits', []) for key in row['pending'])
    return pending


def direction_scope(plan, target, redo=False, *, profession: Profession = 'direction'):
    """正向投影正文。未决仅阻止包含相应位置的任务，不以原文或旧解释补项。"""
    storyboard = profession == 'storyboard'
    camera = profession == 'camera'
    performance = profession == 'performance'
    sound = profession == 'sound'
    blocking = profession == 'blocking'
    editing = profession == 'editing'
    script = plan.structured_script
    pending = _pending_items(script)
    direction = plan.direction or {}
    statement = direction.get('statement', '')
    # 仅将实际生效的值投影到任务，例外优先于共同设计。
    decisions = {key: row['text'] for row in direction.get('shared', []) for key in row['targets']}
    decisions.update(direction.get('decisions', {}))
    existing = bool(statement) if not target else target in decisions
    if storyboard:
        if target not in plan.shooting_order or redo:
            raise HTTPException(422, '请单独选择一场生成分镜草案')
        existing = False
    if editing:
        if redo or target not in plan.shooting_order:
            raise HTTPException(422, '请选择单独一场剪辑范围')
        if target in direction.get('editing', {}):
            raise HTTPException(409, '已有可复用的剪辑决定')
        existing = False
    location = target
    if blocking:
        if redo or not target or target in plan.shooting_order:
            raise HTTPException(422, '请单独选择一个走位条目')
        if target in direction.get('blocking', {}):
            raise HTTPException(409, '已有可复用的走位')
        existing = False
    if performance:
        location = performance_targets(script, plan.shooting_order).get(target)
        if not location:
            raise HTTPException(422, '请选择一名实际参与者单独设计表演')
        existing = target in direction.get('performance', {})
        if existing and not redo:
            raise HTTPException(409, '已有可复用的表演决定')
    if sound:
        if redo or not target or target in plan.shooting_order:
            raise HTTPException(422, '请单独选择一个声音条目')
        if target in direction.get('sound', {}):
            raise HTTPException(409, '已有可复用的声音决定')
        existing = False
    if camera:
        if target not in plan.shooting_order:
            raise HTTPException(422, '请选择单独一场摄影范围')
        existing = target in direction.get('camera', {})
        if existing and not redo:
            raise HTTPException(409, '已有可复用的摄影方向')
    if profession == 'art':
        if target not in plan.shooting_order or redo:
            raise HTTPException(422, '请选择一场尚未设计的美术范围')
        if target in direction.get('art', {}):
            raise HTTPException(409, '已有可复用的美术决定')
        existing = False
    if redo and not existing:
        raise HTTPException(409, '该范围没有可重做的决定')
    if existing and not redo and profession != 'objects':
        raise HTTPException(409, '已有可复用的导演决定')
    staging = None
    scenes = []
    related = {}
    for scene in script['scenes']:
        if scene['id'] not in plan.shooting_order:
            continue
        names = {p['id']: p['name'] for p in scene['participants']}
        positions = {p['id']: p.get('position', '') for p in scene['participants']} if storyboard or camera or blocking or sound or performance else {}
        items = []
        for item in scene['items']:
            if location and location not in (scene['id'], item['id']):
                continue
            if item['id'] in pending or (item.get('piece') or {}).get('original') in pending:
                raise HTTPException(409, '本次范围有未决剧情，请先核对或缩小范围')
            if blocking:
                positions = blocking_positions(item, scene['participants'])
                if not positions:
                    raise HTTPException(422, '该条没有在场人物')
                staging = dict(positions=positions, performance={
                    key: value for key, value in direction.get('performance', {}).items() if key in positions})
            participants = [dict(name=names[key], **item['participation'].get(key, {}))
                            for key in item['participant_ids']]
            if storyboard or camera or blocking or sound or performance:
                for key, participant in zip(item['participant_ids'], participants):
                    participant.update(id=key, position=positions.get(key, ""))
            items.append(dict(id=item['id'], kind=item['kind'], text=item['text'], participants=participants,
                              attributes=item['attributes']))
            if (editing or performance or sound) and item['id'] in direction.get('cues', {}):
                items[-1]['cue'] = direction['cues'][item['id']]
            if editing:
                for key, person in zip(item['participant_ids'], participants):
                    if key in direction.get('performance', {}):
                        person['performance'] = direction['performance'][key]
                if item['id'] in direction.get('sound', {}):
                    items[-1]['sound'] = direction['sound'][item['id']]
            if item['id'] in decisions:
                related[item['id']] = decisions[item['id']]
        if items:
            if scene['id'] in decisions:
                related[scene['id']] = decisions[scene['id']]
            scenes.append(dict(id=scene['id'], heading=scene.get('heading') or scene.get('title'),
                               requirements=scene.get('requirements'), items=items))
    if not scenes:
        raise HTTPException(422, '请选择方案内有效的场次或条目')
    requirements = dict(plan.requirements or {})
    if requirements.get('timings'):
        included = {row['id'] for scene in scenes for row in [scene, *scene['items']]}
        requirements['timings'] = {key: value for key, value in requirements['timings'].items()
                                   if not key or key in included}
    acting = None
    if performance or blocking:
        requirements = {key: value for key, value in requirements.items()
                        if key in ('creative_direction', 'directing_requirements', 'performance_requirements', 'timings') and value}
    if performance:
        scene = next(row for row in script['scenes'] if row['id'] == location)
        member = next(person for person in scene['participants'] if person['id'] == target)
        acting = dict(name=member['name'], position=member.get('position'), location=scene.get('location'),
                      environment=direction.get('art', {}).get(location, {}).get('text'),
                      previous=direction.get('performance', {}).get(target))
    return DirectionScope(blocking=staging, editing=editing, performance=acting, sound=sound, redo=redo, target=target, scenes=scenes, requirements=requirements,
                          script_requirements=script.get('requirements') or '', statement=statement, decisions=related)


async def adopted_space(db, project_id, direction, target):
    """只有核实关联场所权限后才可共享该场有效的文字关系。"""
    for space in direction.get('spaces', []):
        if target in space['targets'] and not space['conflict']:
            for place_id in {direction['art'][scene]['place_id'] for scene in space['targets']}:
                if place_id:
                    await project_place(db, project_id, place_id)
            return {key: space[key] for key in ('layout', 'passage', 'visibility', 'audibility', 'unverified')}
    return None


def _carry_states(plan, items):
    """只读取明确引用的状态。未实收的前场成果不能由说明代替。"""
    script = plan.structured_script
    direction = plan.direction or {}
    pending = _pending_items(script)
    sources = {item['id']: (scene, item) for scene in script['scenes'] for item in scene['items']}
    needs = {'look': '待造型', 'footage': '待选片', 'material': '待承接素材', 'board': '待前场分镜'}
    states = []
    for row in direction.get('carry', []):
        if row['target'] not in items:
            continue
        scene, item = sources[row['source']]
        state = dict(row, scene=scene['id'], story_time=scene.get('story_time', ''))
        if row['need'] == 'script':
            if row['source'] in pending or (item.get('piece') or {}).get('original') in pending:
                raise HTTPException(409, f"请核对{row['subject']}状态或补充承接说明")
            state['text'] = item['text']
        elif row['need'] in needs:
            state['waiting'] = needs[row['need']]
        states.append(state)
    for edge in (script.get('conversion') or {}).get('continuity', []):
        if edge['target'] not in items or edge['source'] not in sources:
            continue
        scene, item = sources[edge['source']]
        if item['id'] in items:
            continue
        note = next((n for n in direction.get('continuity', []) if n['edge'] == edge), {})
        state = dict(source=item['id'], target=edge['target'], subject=edge['subject'], kind=edge['kind'],
                     scene=scene['id'], story_time=scene.get('story_time', ''), participants=item.get('participant_ids', []))
        if note.get('need') in needs:
            state['waiting'] = needs[note['need']]
        elif item['id'] in pending or note.get('action'):
            state['waiting'] = '待核对承接'
        else:
            state['text'] = edge['excerpt']
        states.append(state)
    return states


def review_neighbors(plan, scope):
    """首审只读剧本呈现顺序中的相邻场边界，跨场共用镜不外发。"""
    scenes = [scene for scene in plan.structured_script['scenes'] if scene['id'] in plan.shooting_order]
    index = next(i for i, scene in enumerate(scenes) if scene['id'] == scope.target)
    neighbors = {}
    for side, pos in (('before', index-1), ('after', index+1)):
        if not 0 <= pos < len(scenes):
            continue
        items = {item['id'] for item in scenes[pos]['items']}
        shots = reversed(plan.shots) if side == 'before' else plan.shots
        shot = next((row for row in shots if items.intersection(row['item_ids'])), None)
        if not shot:
            continue
        if not items.issuperset(shot['item_ids']):
            neighbors[side] = None
            continue
        fields = ('id', 'picture', 'sound', 'technique', 'duration', 'beats', 'source_ranges', 'staging')
        boundary = deepcopy({key: shot[key] for key in fields if key in shot})
        for player in (boundary.get('staging') or {}).get('players', []):
            for entry in [player, *player.get('spans', [])]:
                entry.pop('reference', None)
        neighbors[side] = boundary
    if neighbors:
        scope.storyboard['neighbors'] = neighbors


async def requested_scope(db, project_id, plan, target, redo, art_place, suggestion, *, profession: Profession, reveal_check=False):
    """按专业限制外发内容。声音只读所选条目、本场可听关系、导演决定和相关要求。"""
    scope = direction_scope(plan, target, redo, profession=profession)
    scope.suggestion = suggestion
    if profession == 'storyboard':
        direction = plan.direction or {}
        scene = scope.scenes[0]
        scene['location'] = next(row.get('location') for row in plan.structured_script['scenes'] if row['id'] == target)
        items = {row['id'] for row in scene['items']}
        people = {p['id'] for row in scene['items'] for p in row['participants']}
        design = {part: direction[part][target] for part in ('camera', 'editing') if target in direction.get(part, {})}
        if target in direction.get('art', {}):
            design['art'] = direction['art'][target]['text']
        for part in ('sound', 'blocking', 'cues', 'performance'):
            keys = people if part == 'performance' else items
            design[part] = {k: v for k, v in direction.get(part, {}).items() if k in keys}
        if states := _carry_states(plan, items):
            design['continuity'] = states
        design['space'] = await adopted_space(db, project_id, direction, target)
        if any(target in row['targets'] and row['conflict'] for row in direction.get('spaces', [])):
            raise HTTPException(409, '请先核对共享拍摄空间，再授权分镜')
        if (not (design['space'] or {}).get('passage')
                and any(move['needs_passage'] for row in design['blocking'].values() for move in row['moves'])):
            raise HTTPException(409, '本场走位依赖通道，请先补齐共享拍摄空间的人物通行')
        scope.storyboard = dict(review=True, design=design, **visual_materials(plan, target, production_for_plan(plan), False))
        # 只发送允许重做的条目标识，手写镜头正文不在授权范围内。
        redo_ids = sorted({key for shot in plan.shots if shot.get('redesigned')
                           for key in shot['item_ids'] if key in items})
        if len(items) >= 3 or any(row['attributes'].get('shot_number') for row in scene['items']):
            scope.storyboard.update(arrange=True, redo_ids=redo_ids)
        scope.requirements = {k: v for k, v in scope.requirements.items() if v and k != 'target_video_model'}
    if scope.editing:
        scope.requirements = {key: value for key, value in scope.requirements.items()
                              if key in ('creative_direction', 'directing_requirements', 'editing_requirements',
                                         'performance_requirements', 'sound_requirements', 'timings') and value}
        return scope
    if scope.performance or scope.blocking:
        space = await adopted_space(db, project_id, plan.direction or {}, scope.scenes[0]['id'])
        if space:
            (scope.performance or scope.blocking)['space'] = space
        return scope
    if scope.sound:
        scene = scope.scenes[0]
        space = await adopted_space(db, project_id, plan.direction or {}, scene['id'])
        if space and space['audibility']:
            scene['audibility'] = space['audibility']
        scope.requirements = {key: value for key, value in scope.requirements.items()
                              if key in ('creative_direction', 'directing_requirements', 'sound_requirements',
                                         'timings') and value}
        return scope
    if profession not in ('art', 'camera'):
        return scope
    place = await project_place(db, project_id, art_place) if art_place else None
    materials = visual_materials(plan, target, production_for_plan(plan), reveal_check)
    if profession == 'camera':
        direction = plan.direction or {}
        scope.camera = dict(**materials,
                            environment=direction.get('art', {}).get(target, {}).get('text'),
                            previous=direction.get('camera', {}).get(target))
        if reveal_check:
            sounds = direction.get('sound', {})
            scope.camera['reveal'] = dict(
                sound={item['id']: sounds[item['id']] for item in scope.scenes[0]['items'] if item['id'] in sounds},
                editing=direction.get('editing', {}).get(target))
        # 只读投影当前场的已采用走位。反向观察不改变人物编号、位置或行动。
        moves = direction.get('blocking', {})
        adopted = {item['id']: moves[item['id']] for item in scope.scenes[0]['items'] if item['id'] in moves}
        if adopted:
            scope.camera['blocking'] = adopted
        space = await adopted_space(db, project_id, direction, target)
        if space:
            scope.camera['space'] = space
        scope.requirements = {key: value for key, value in scope.requirements.items()
                              if key in ('creative_direction', 'directing_requirements', 'cinematography_requirements',
                                         'style_reference', 'visual_style', 'video_ratio') and value}
        return scope
    scope.art = dict(place=place, **materials)
    scope.requirements = {key: value for key, value in scope.requirements.items()
                          if key in ('creative_direction', 'directing_requirements', 'art_requirements',
                                     'style_reference', 'visual_style') and value}
    return scope


def place_version(place):
    """任务元数据只保留场所编号及所见文字的摘要。"""
    return sha256((place['name'] + '\0' + place['description']).encode()).hexdigest()


async def collaboration_scope(db, project_id, plan, target, split, art_place):
    """条目决定声音范围，所属场次决定美术、摄影范围。只投影缺失部分。"""
    scene = next((row for row in plan.structured_script['scenes'] if row['id'] in plan.shooting_order
                  and any(item['id'] == target for item in row['items'])), None)
    if not scene:
        raise HTTPException(422, '请指定协作条目')
    parts = {}
    for key in ('art', 'camera', 'sound'):
        position = target if key == 'sound' else scene['id']
        saved = (plan.direction or {}).get(key, {}).get(position)
        if saved:
            if key == 'art' and art_place is not None and saved['place_id'] != art_place:
                raise HTTPException(409, '已有美术决定，协作补缺不可换场所')
            if key == 'camera' and saved['video_ratio'] != (plan.requirements or {}).get('video_ratio', '').strip():
                raise HTTPException(409, '画幅已变化，请先单独复查摄影方向')
            continue
        parts[key] = await requested_scope(db, project_id, plan, position, False, (art_place or '') if key == 'art' else None,
                                           '', profession=key)
    if not parts:
        raise HTTPException(409, '各专业已有决定，请复用或单独核对')
    return DirectionScope(split=split, parts=parts, target=target, scenes=next(iter(parts.values())).scenes,
                          requirements={}, script_requirements='', statement='', decisions={})


def _work(scope):
    """美术与摄影共用场景资料，声音按条目独立。导演方向未定时不并发。"""
    if scope.parts:
        return set().union(*(_work(part) for part in scope.parts.values()))
    if scope.storyboard:
        return {('storyboard', scope.target)}
    if scope.sound:
        return {('sound', scope.target)}
    if scope.art or scope.camera:
        return {('visual', scope.target)}
    return set()


async def _require_independent(db, chapter, plan_id, scope):
    """章锁下检查每个在途任务，避免协作与单项重复受理。"""
    requested = _work(scope)
    # 未决外发不因换请求编号变成一次可重试的失败。只拦截同一份分镜输入。
    active = await db.scalars(select(Task).where(
        Task.project_id == chapter.project_id,
        Task.input_snapshot['task_public_metadata']['chapter_id'].as_string() == chapter.id,
        Task.target_type == 'shooting_direction', Task.target_id == plan_id, Task.kind == PLAN_DIRECTION.key,
        Task.target_removed.is_(False), or_(
            Task.status.in_((TaskStatus.queued, TaskStatus.running)),
            (Task.status == TaskStatus.failed) & (Task.error_code == 'chapter_request_unknown'))))
    for row in active:
        if row.status == TaskStatus.failed:
            if scope.storyboard and row.input_snapshot['agent_input'] == scope.model_dump(mode='json'):
                raise HTTPException(409, '原分镜请求结果与消耗待核实，请先查看原任务回执')
            continue
        pending = DirectionScope.model_validate(row.input_snapshot['agent_input'])
        # 只有两份独立正文可以并行。整镜审查、拆合等仍按原范围互斥。
        if (scope.storyboard or {}).get('writing') and (pending.storyboard or {}).get('writing'):
            if any(scope.storyboard['original'][key] != pending.storyboard['original'][key]
                   for key in ('shot_id', 'approach_id', 'position_id', 'purpose')):
                continue
        existing = _work(pending)
        if not requested or not existing or requested & existing:
            raise HTTPException(409, 'task_target_busy')


def _reviewable(task):
    return task.status == 'succeeded' or (
        task.status == 'failed' and task.error_code in ('chapter_request_unknown', 'submission_failed')
        and bool((task.result or {}).get('parts')))


async def owned_direction_task(db, chapter, plan, task_id):
    from app.services.task_service import require_task_access, require_task_initiator
    task = await db.get(Task, task_id)
    if (not task or task.kind != PLAN_DIRECTION.key or not _reviewable(task)
            or (task.project_id, task.target_id) != (chapter.project_id, plan.id)
            or task.input_snapshot['task_public_metadata']['chapter_id'] != chapter.id):
        raise HTTPException(409, '没有可采用的导演候选')
    require_task_initiator(db, task)
    await require_task_access(db, chapter.project_id, task_id=task.id)
    return task


async def _coordinate(db, chapter, plan, scope, task_id):
    """只能沿用本人同一摄影依据下的受阻回执，不允许转交协作结果继续委派。"""
    task = await owned_direction_task(db, chapter, plan, task_id)
    result = task.result or {}
    if (not scope.camera or not scope.camera.get('blocking') or result.get('status') != 'blocked'
            or task.input_snapshot['task_public_metadata']['chapter_id'] != chapter.id
            or DirectionScope.model_validate(task.input_snapshot['agent_input']) != scope):
        raise HTTPException(409, '请核对本场摄影受阻时的建议、走位与依据')
    # 同一次授权重放已在入口返回。换请求编号不能重开同一障碍，未知回执也须先核对。
    previous = await db.scalar(select(Task.id).where(
        Task.kind == PLAN_DIRECTION.key, Task.target_id == plan.id,
        Task.input_snapshot['agent_request']['coordinate_from'].as_string() == task.id).limit(1))
    if previous:
        raise HTTPException(409, '请先核对原协调回执，补充依据或决定后再从摄影受阻处继续')
    scope.excluded = result.get('excluded', [])
    if not scope.excluded:
        raise HTTPException(409, '缺少已排除的拍法，请先核对本场摄影')
    scope.problem = result['text']
    scope.problem_excerpt = result['excerpt']


async def _inspection(db, project_id, plan, scope, review):
    """仅目标镜头进入问题定位表，相邻位置只作交接证据。"""
    if (review.shot_id and review.scenes) or len(set([scope.target, *review.scenes])) != len(review.scenes) + 1:
        raise HTTPException(422, '请选择一个镜头或不重复的场次')
    if review.retry and not review.correction:
        raise HTTPException(422, '再次修正须先指定单镜遗漏')
    if review.correction is not None and (
            not review.correction.strip() or not review.shot_id or review.focus not in ('sound', 'blocking') or scope.redo):
        raise HTTPException(422, '请指定一个镜头和需要补回的声音或动作收尾')
    for target in review.scenes:
        part = await requested_scope(db, project_id, plan, target, False, None, '', profession='storyboard')
        scene = part.scenes[0]
        scene['storyboard'] = part.storyboard
        scope.scenes.append(scene)
        scope.decisions.update(part.decisions)
        scope.requirements.setdefault('timings', {}).update(part.requirements.get('timings', {}))
    items = {item['id'] for scene in scope.scenes for item in scene['items']}
    selected = [i for i, shot in enumerate(plan.shots) if items.intersection(shot['item_ids'])
                and (not review.shot_id or shot['id'] == str(review.shot_id))]
    if not selected:
        raise HTTPException(422, '请在所选场次内选择已保存的镜头')
    if review.restart and not review.correction:
        raise HTTPException(422, '仅局部修正支持重新执行')
    if review.package:
        places = {(str(row.shot_id), row.focus) for row in review.package}
        allowed = {row['id'] for row in plan.shots if set(row['item_ids']) <= items}
        if (not review.correction or len(places) < 2 or len(places) != len(review.package)
                or (str(review.shot_id), review.focus) not in places or any(key not in allowed for key, _ in places)):
            raise HTTPException(422, '配套修改需包含本项与同场不同位置')
    shots = [plan.shots[i] for i in selected]
    if review.shot_id:
        items.intersection_update(shots[0]['item_ids'])
        scene = scope.scenes[0]
        scene['items'] = [item for item in scene['items'] if item['id'] in items]
        people = {person['id'] for item in scene['items'] for person in item['participants']}
        scope.decisions = {k: v for k, v in scope.decisions.items() if k in items or k == scope.target}
        if 'timings' in scope.requirements:
            scope.requirements['timings'] = {k: v for k, v in scope.requirements['timings'].items() if k in items}
        design = scope.storyboard['design']
        for key in ('sound', 'cues', 'blocking', 'performance'):
            allowed = people if key == 'performance' else items
            design[key] = {k: v for k, v in design[key].items() if k in allowed}
        if 'continuity' in design:
            design['continuity'] = [row for row in design['continuity'] if row['target'] in items]
    neighbors = sorted({n for i in selected for n in (i-1, i+1) if 0 <= n < len(plan.shots)} - set(selected))
    coverage = {key: [i for i, shot in enumerate(shots, 1) if key in shot['item_ids']] for key in sorted(items)}
    scope.storyboard.pop('arrange', None)
    scope.storyboard.pop('redo_ids', None)
    scope.storyboard['inspection'] = dict(focus=review.focus, shots=shots, coverage=coverage,
                                          neighbors=[plan.shots[i] for i in neighbors])
    if review.correction:
        if set(shots[0]['item_ids']) != items:
            raise HTTPException(422, '跨场镜头需要人工核对')
        if review.retry:
            scope.storyboard['inspection']['retry'] = True
        scope.storyboard['inspection']['correction'] = review.correction
        scope.storyboard = {key: scope.storyboard[key] for key in ('design', 'inspection', 'review')}
        for key in ('art', 'camera'):
            scope.storyboard['design'].pop(key, None)


async def _attempts(db, chapter, plan, review):
    """仅沿用本人对本版同一遗漏的尝试，不转交其他创作者或其他问题的材料。"""
    meta = Task.input_snapshot['task_public_metadata']
    user = request_initiator(db)
    prior = await db.scalars(select(Task).where(
        Task.project_id == chapter.project_id, Task.target_type == 'shooting_direction',
        Task.kind == PLAN_DIRECTION.key, Task.target_id == plan.id, Task.initiator_user_id == user,
        Task.target_removed.is_(False), Task.status == TaskStatus.succeeded,
        meta['chapter_id'].as_string() == chapter.id, meta['revision'].as_integer() == plan.revision,
        meta['inspection'].as_string() == review.focus, meta['correction'].as_string() == review.correction,
        Task.input_snapshot['agent_request']['shot_review']['shot_id'].as_string() == str(review.shot_id)
    ).order_by(Task.created_at.desc(), Task.id.desc()))
    attempts = []
    field = 'sound' if review.focus == 'sound' else 'picture'
    for task in prior:
        if task.initiator_user_id != user or task.input_snapshot['agent_request']['shot_review']['correction'] != review.correction:
            continue
        result = task.result or {}
        attempts.append(dict(candidate=next((row[field] for row in result.get('shots', [])), None),
                             reasons=[row['reason'] for row in result.get('draft_review', {}).get('findings', [])]))
    return attempts


async def submit_direction(db, chapter, plan_id, body):
    """同一章锁与方案修订保护授权，任务成功仅生成候选。"""
    plan = await read(db, chapter.id, plan_id)
    # 同一操作即使已有后续手改，也只查回原回执，不能用新依据再生成。
    request = dict(operation=PLAN_DIRECTION, request_id=body.request_id.hex,
                   target_type='shooting_direction', target_id=plan.id,
                   request_payload=dict(chapter_id=chapter.id, **body.model_dump(mode='json', exclude_defaults=True, exclude={'edit_token'})))
    replay = await find_one_shot_request(db, **request)
    if replay:
        return replay
    require_editor(db, plan, body.edit_token)
    if body.revision != plan.revision:
        raise HTTPException(409, '方案已更新，请重新打开核对')
    profession = body.single_profession()
    if body.storyboard_operation_id and not body.storyboard:
        raise HTTPException(422, '只有分镜任务可以共用分镜操作额度')
    if body.structure and (not body.storyboard or body.redo or body.wait_for_scene or body.shot_review):
        raise HTTPException(422, "结构建议须单独授权")
    if body.shot_review and (not body.storyboard or body.wait_for_scene):
        raise HTTPException(422, '只读审查不能同时授权其他专业或等待生成')
    if body.wait_for_scene and not body.storyboard:
        raise HTTPException(422, '仅分镜可授权等待直接前场')
    if body.storyboard and not body.writing:
        if body.coordinate_from or (body.suggestion and any((
                body.structure, body.shot_review, body.prompt_review, body.prompt_correction))):
            raise HTTPException(422, '本次建议只适用于分镜生成或正文编写，不混用协调授权')
    if body.reveal_check and (not body.camera or body.coordinate_from):
        raise HTTPException(422, '揭示核对只适用于单项摄影')
    if body.prompt_correction:
        from app.services.chapters.prompt_review import correction_scope
        title = '修正正文'
        scope = await correction_scope(db, chapter, plan, body)
    elif body.prompt_review:
        from app.services.chapters.prompt_review import review_scope as prompt_scope
        title = '独立审查正文'
        scope = await prompt_scope(db, chapter, plan, body)
    elif body.writing:
        from app.services.chapters.plan_writing import writing_scope
        title = '智能编写'
        scope = await writing_scope(db, chapter, plan, body)
    elif body.object_question:
        if any((body.redo, body.suggestion, body.coordinate_from, body.collaboration)):
            raise HTTPException(422, '制作补查仅授权一个疑点')
        from app.services.chapters.plan_object_review import review_scope
        title = '制作对象补查'
        scope = review_scope(plan, body.target, body.object_question)
    elif body.collaboration:
        if any((body.redo, body.suggestion, body.coordinate_from)):
            raise HTTPException(422, '协作任务不可混合单项授权')
        title = '专业协作'
        scope = await collaboration_scope(db, chapter.project_id, plan, body.target, body.collaboration == 'split', body.art_place)
    else:
        scope = await requested_scope(db, chapter.project_id, plan, body.target, body.redo, body.art_place,
                                      body.suggestion, reveal_check=body.reveal_check, profession=profession)

        if body.structure:
            title = '分镜结构建议'
        elif body.shot_review:
            title = '审查已保存分镜'
        elif body.reveal_check:
            title = '跨专业揭示核对'
        elif scope.parts or scope.problem:
            title = '专业协作'
        else:
            title = {
                'storyboard': '生成分镜草案', 'blocking': '生成人物走位', 'editing': '生成本场剪辑',
                'performance': '生成人物表演', 'sound': '生成条目声音', 'camera': '生成本场摄影',
                'art': '生成本场美术', 'direction': '生成导演决定', 'objects': '制作对象补查',
            }[profession]
    if body.structure:
        await attach_structure(db, plan, scope, body.structure)
    if body.shot_review:
        await _inspection(db, chapter.project_id, plan, scope, body.shot_review)
        if body.shot_review.correction:
            scope.storyboard['inspection']['attempts'] = (
                [] if body.shot_review.restart else await _attempts(db, chapter, plan, body.shot_review))
    if body.coordinate_from:
        await _coordinate(db, chapter, plan, scope, body.coordinate_from)
    await _require_independent(db, chapter, plan.id, scope)
    metadata = dict(chapter_id=chapter.id, plan_id=plan.id, target=body.target, revision=plan.revision, basis_version=plan.basis_version)
    if scope.storyboard:
        if not body.shot_review and not body.structure and not body.writing and not body.prompt_review and not body.prompt_correction:
            from app.services.chapters.plan_wait import require_boards
            require_boards(plan, scope, body.wait_for_scene)
            if not body.wait_for_scene:
                review_neighbors(plan, scope)
        from app.models.llm import ModelSettings
        from app.services.llm.model_capabilities import require_storyboard_tools
        model_id = await db.scalar(select(ModelSettings.default_text_model_id))
        await require_storyboard_tools(db, model_id)
        request['model_id'] = model_id
        metadata['storyboard_model'] = model_id
        if body.structure and body.structure.action == 'handoff':
            metadata['handoff'] = True
        if body.shot_review:
            metadata['inspection'] = body.shot_review.focus
            if body.shot_review.correction:
                metadata['correction'] = body.shot_review.correction
                metadata['package'] = [row.model_dump(mode='json') for row in body.shot_review.package]
            metadata['review_scenes'] = [body.target, *body.shot_review.scenes]
        if body.wait_for_scene:
            from app.services.chapters.plan_wait import authorize_wait
            await authorize_wait(db, chapter.project_id, plan, body.wait_for_scene, scope)
            metadata['wait_for_scene'] = body.wait_for_scene
        if body.prompt_correction:
            metadata['writing'] = scope.storyboard['inspection']['correction']['position']
            metadata['prompt_correction'] = body.prompt_correction.model_dump()
        elif body.prompt_review:
            metadata['prompt_review'] = [p.position_id for p in body.prompt_review]
        elif body.writing:
            metadata['writing'] = body.writing.position_id
        elif scope.storyboard['design']['space']:
            metadata.update(uses_space=True, space_scene=body.target)
    if scope.parts:
        # 发起人可经只读任务回执核对丢失的受理响应，不必再次提交。
        metadata['collaboration_request'] = str(body.request_id)
    for part in scope.parts.values() or [scope]:
        if ((part.camera or part.performance or part.blocking or {}).get('space')
                or (part.sound and part.scenes[0].get('audibility'))):
            metadata.update(uses_space=True, space_scene=part.scenes[0]['id'])
            break
    art = scope.parts.get('art', scope).art
    if art and art['place']:
        metadata.update(place_id=art['place']['id'], place_version=place_version(art['place']))
    if body.storyboard_operation_id:
        request['snapshot_metadata'] = await _operation_snapshot(db, chapter, plan, body, scope)
    return await create_one_shot_task(
        db, **request, inputs=scope, project_id=chapter.project_id, reject_active=False,
        title=title, metadata=metadata)


async def _operation_snapshot(db, chapter, plan, body, scope):
    """在受理章锁内按本人、方案与显式操作编号复用首任务。终态不重置额度。"""
    from app.services.directing import task_budget

    members = (
        Task.project_id == chapter.project_id, Task.initiator_user_id == request_initiator(db),
        Task.kind == PLAN_DIRECTION.key, Task.target_id == plan.id,
        Task.input_snapshot['task_public_metadata']['chapter_id'].as_string() == chapter.id,
        Task.input_snapshot['agent_request']['storyboard_operation_id'].as_string() == str(body.storyboard_operation_id),
    )
    prior = await db.scalar(select(Task.input_snapshot).where(*members).limit(1))
    snapshot = (dict(operation_root=prior['operation_root'], plan_storyboard_limits=prior['plan_storyboard_limits'])
                if prior else dict(plan_storyboard_limits=task_budget.source_limits()['operation']))
    if body.shot_review and body.shot_review.correction:
        # 现有补漏只允许按镜头补声音或动作收尾。换一句描述不能重复启动。
        issue = ['shot', str(body.shot_review.shot_id), body.shot_review.focus]
    elif body.prompt_correction:
        finding = scope.storyboard['inspection']['correction']
        issue = ['prompt', body.target, finding['position'], finding['layer'], finding['category'],
                 finding.get('reference'), finding['location']]
    else:
        return snapshot
    if prior and issue in await db.scalars(select(Task.input_snapshot['storyboard_issue']).where(*members)):
        raise HTTPException(409, '本批已处理该位置的问题，请核对原修正回执')
    return dict(snapshot, storyboard_issue=issue)


async def verify_direction(db, project_id, plan_id, metadata, *, task_id, recording_result=False):
    """领取和外发前核对修订。回执只供比较，保留归属与权限检查，采用时复核实际依据。"""
    from app.services.studio.project_access import require_chapter
    chapter = await require_chapter(db, metadata['chapter_id'], 'read')
    await require_chapter(db, chapter.id, 'execute')
    plan = await read(db, chapter.id, plan_id)
    if chapter.project_id != project_id or plan.id != metadata['plan_id']:
        raise HTTPException(409, '方案依据已变化，请重新核对')
    if not recording_result and plan.revision != metadata['revision']:
        # 仅带直接前场的分镜授权允许跨修订复核，不改变其他任务的修订保护。
        if not metadata.get('storyboard_model') or plan.basis_version != metadata['basis_version']:
            raise HTTPException(409, '方案依据已变化，请重新核对')
        original = await db.scalar(select(Task.input_snapshot['agent_input']).where(Task.id == task_id))
        scope = DirectionScope.model_validate(original)
        board = scope.storyboard or {}
        if not ((board.get('predecessor') or board.get('predecessors'))
                and await matching_inputs(db, project_id, plan, scope, {})):
            raise HTTPException(409, '方案依据已变化，请重新核对')
    # 目标视频能力可独立于方案修订变化；工具反馈外发前也要再核对。
    if not recording_result and metadata.get('handoff'):
        original = await db.scalar(select(Task.input_snapshot['agent_input']).where(Task.id == task_id))
        if not await matching_inputs(db, project_id, plan, DirectionScope.model_validate(original), {}):
            raise HTTPException(409, '接点或模型能力已变化，请核对后重新规划')
    if not recording_result and metadata.get('storyboard_model'):
        from app.services.llm.model_capabilities import require_storyboard_tools
        await require_storyboard_tools(db, metadata['storyboard_model'])
    if not recording_result:
        for target in metadata.get('review_scenes', [])[1:]:
            await adopted_space(db, project_id, plan.direction or {}, target)
    if not recording_result and metadata.get('uses_space'):
        await adopted_space(db, project_id, plan.direction or {}, metadata.get('space_scene', metadata['target']))
    if not recording_result and metadata.get('place_id'):
        place = await project_place(db, project_id, metadata['place_id'])
        if metadata['place_version'] != place_version(place):
            raise HTTPException(409, '场所资料已变化，请重新核对')


async def _current_scope(db, project_id, plan, scope):
    if scope.objects or (scope.storyboard or {}).get('writing') or (scope.storyboard or {}).get('prompt_review'):
        raise HTTPException(409, '制作建议须单独核对')
    target = scope.target
    art_place = (scope.art['place'] or {}).get('id', '') if scope.art else None
    actual = await requested_scope(db, project_id, plan, target, scope.redo, art_place, scope.suggestion,
                                   reveal_check='reveal' in (scope.camera or {}),
                                   profession=scope.profession())
    if request := (scope.storyboard or {}).get("structure"):
        await attach_structure(db, plan, actual, StructureRequest.model_validate(request))
    # 协调问题来自服务器核实的受阻任务，重新投影时只复用该问题。
    if scope.storyboard and (inspection := scope.storyboard.get('inspection')):
        await _inspection(db, project_id, plan, actual, ShotReview(
            retry=inspection.get('retry', False), focus=inspection['focus'],
            shot_id=inspection['shots'][0]['id'], correction=inspection['correction']))
        actual.storyboard['inspection']['attempts'] = inspection['attempts']
    if scope.storyboard and (previous := scope.storyboard.get('predecessor')):
        from app.services.chapters.plan_wait import predecessor
        actual.storyboard['predecessor'] = predecessor(plan, previous['scene'], target, actual.storyboard, recheck=True)
    if scope.storyboard and scope.storyboard.get('predecessors'):
        from app.services.chapters.plan_wait import require_boards
        require_boards(plan, actual, recheck=True)
    if 'neighbors' in (scope.storyboard or {}):
        review_neighbors(plan, actual)
    actual.problem = scope.problem
    actual.problem_excerpt = scope.problem_excerpt
    actual.excluded = scope.excluded
    return actual


async def matching_inputs(db, project_id, plan, scope, result):
    """逐项重算原授权用过的输入，不因别的专业已补齐就撤掉整批候选。"""
    matched = []
    for key, part in (scope.parts or {'single': scope}).items():
        try:
            if await _current_scope(db, project_id, plan, part) == part:
                matched.append(key)
        except HTTPException as exc:
            if exc.status_code not in (403, 404, 409, 422):
                raise
    # 拆分协作时摄影还参考同次通过校验的美术候选。
    if (scope.split and 'camera' in matched and 'art' not in matched
            and result.get('parts', {}).get('art', {}).get('status') == 'candidate'):
        matched.remove('camera')
    return matched


def _eligible_shots(scope, result):
    """仅回执内按序定位。遗漏条目没有候选，场级冲突则阻止全场采用。"""
    review = result.get('draft_review') or {}
    if not review.get('complete') or result.get('status') != 'candidate':
        return []
    blockers = [row for row in review['findings'] if row['severity'] not in ('risk', 'suggestion')]
    if any(row['target'] == scope.target for row in blockers):
        return []
    blocked = {row['position'] for row in blockers}
    return [i for i, shot in enumerate(result['shots'], 1)
            if i not in blocked and (len(shot['item_ids']) == 1 or shot.get('source_ranges'))]


def correction_key(task):
    """按实际依据和候选辨识同一建议。换任务号或改写提问不能绕过否决。"""
    scope = DirectionScope.model_validate(task.input_snapshot['agent_input']).model_dump(mode='json')
    inspection = scope['storyboard']['inspection']
    inspection.pop('retry', None)
    inspection.pop('attempts', None)
    inspection.pop('correction', None)
    evidence = [task.initiator_user_id, scope, (task.result or {}).get('shots')]
    return sha256(json.dumps(evidence, sort_keys=True).encode()).hexdigest()


def _choice(plan, task):
    records = (plan.design_data or {}).get('_correction_choices', {})
    record = records.get(task.id)
    if records and (not record or record['action'] == 'defer'):
        key = record['key'] if record else correction_key(task)
        record = next((row for row in records.values() if row['key'] == key and row['action'] == 'reject'), record)
    return {k: record[k] for k in ('action', 'reason')} if record else None


async def checked_draft(db, chapter, plan, task_id, *, batch=False):
    """仅采用原任务的内容，写入前重核本场专业依据。"""
    task = await owned_direction_task(db, chapter, plan, task_id)
    scope = DirectionScope.model_validate(task.input_snapshot['agent_input'])
    result = task.result or {}
    inspection = (scope.storyboard or {}).get('inspection')
    if inspection and not batch and task.input_snapshot['task_public_metadata'].get('package'):
        raise HTTPException(409, '请共同核对配套修改')
    if inspection and (not inspection.get('correction') or (_choice(plan, task) or {}).get('action') == 'reject'):
        raise HTTPException(409, '请核对尚未拒绝的局部修正')
    if not scope.storyboard or not await matching_inputs(db, chapter.project_id, plan, scope, result):
        raise HTTPException(409, '分镜依据已变化，请重新核对')
    eligible = _eligible_shots(scope, result)
    if not eligible:
        raise HTTPException(409, '没有通过核对的分镜')
    if inspection:
        field = 'sound' if inspection['focus'] == 'sound' else 'picture'
        return [{**inspection['shots'][0], field: result['shots'][0][field]}]
    return [shot if i in eligible else None for i, shot in enumerate(result['shots'], 1)]


async def review_direction(db, task_id, metadata):
    """仅在本人可读的回执上标明实际专业范围与仍可核对的部分。写入时再次重算。"""
    from app.services.studio.project_access import require_chapter
    chapter = await require_chapter(db, metadata['chapter_id'], 'read')
    plan = await read(db, chapter.id, metadata['plan_id'])
    task = await db.get(Task, task_id)
    if task.project_id != chapter.project_id or task.target_id != plan.id:
        raise HTTPException(404, '找不到协作任务')
    scope = DirectionScope.model_validate(task.input_snapshot['agent_input'])
    parts = scope.parts or {scope.profession(): scope}
    if structure := (scope.storyboard or {}).get("structure"):
        metadata["structure"] = structure
    metadata['split'] = scope.split
    metadata['design_targets'] = {key: part.target for key, part in parts.items()}
    if not _reviewable(task):
        if scope.storyboard and (checkpoint := ((task.execution_state or {}).get('analysis') or {}).get('draft_checkpoint')):
            metadata['draft_checkpoint'] = checkpoint
        return
    if metadata.get('prompt_correction'):
        return
    if inspection := (scope.storyboard or {}).get('inspection'):
        current = metadata['revision'] == plan.revision
        if inspection.get('correction'):
            metadata['choice'] = _choice(plan, task)
            current = bool(await matching_inputs(db, chapter.project_id, plan, scope, task.result or {}))
            if current and (metadata['choice'] or {}).get('action') != 'reject':
                metadata['eligible_shots'] = _eligible_shots(scope, task.result or {})
        metadata.update(review_revision=plan.revision, inspection=inspection['focus'],
                        inspected_shots=[row['id'] for row in inspection['shots']],
                        applicable_parts=['single'] if current else [])
        return
    matched = await matching_inputs(db, chapter.project_id, plan, scope, task.result or {})
    if scope.storyboard and matched:
        metadata['eligible_shots'] = _eligible_shots(scope, task.result or {})
    metadata.update(review_revision=plan.revision, applicable_parts=matched)


async def check_choice(db, chapter, plan, task_id, direction, exclude_story_change=False):
    """重投已由方案修订去重。新采用须来自本人的有效任务，只允许修改所选位置。"""
    task = await owned_direction_task(db, chapter, plan, task_id)
    snapshot = task.input_snapshot
    meta = snapshot['task_public_metadata']
    scope = DirectionScope.model_validate(snapshot['agent_input'])
    if scope.storyboard:
        raise HTTPException(409, '待审分镜不能作为导演决定采用')
    result = task.result or {}
    target = scope.target
    if scope.parts:
        matched = await matching_inputs(db, chapter.project_id, plan, scope, result)
        if meta['chapter_id'] != chapter.id or not matched or result.get('status') != 'candidate':
            raise HTTPException(409, '协作依据已变化，请重新核对')
        expected = dict(statement='', decisions={}) | (plan.direction or {})
        selected = set()
        for key, part in scope.parts.items():
            row = result['parts'][key]
            if key not in matched or row['status'] != 'candidate':
                continue
            if key == 'sound':
                value = row['sound']
            elif key == 'camera':
                value = dict(video_ratio=part.requirements.get('video_ratio', '').strip(), text=row['text'].strip())
            else:
                value = dict(place_id=(part.art['place'] or {}).get('id', ''), text=row['text'].strip())
            if direction.get(key, {}).get(part.target) == value:
                selected.add(key)
                expected[key] = {**expected.get(key, {}), part.target: value}
        if (scope.split and 'camera' in selected and 'art' not in selected
                and result['parts'].get('art', {}).get('status') == 'candidate'):
            raise HTTPException(409, '摄影依赖同批美术，请共同采用')
        if not selected or expected != direction or expected == plan.direction:
            raise HTTPException(409, '仅可采用获准的独立结果')
        return
    art_place = (scope.art['place'] or {}).get('id', '') if scope.art else None
    actual = await _current_scope(db, chapter.project_id, plan, scope)
    if (meta['chapter_id'] != chapter.id or result.get('status') != 'candidate'
            or result.get('target') != target or scope != actual):
        raise HTTPException(409, '决定依据已变化，仅可比较')
    current = plan.direction or {}
    if scope.editing:
        if result.get('story_change') and not exclude_story_change:
            raise HTTPException(409, '请先核对并排除剧情变化建议')
        editing = {**current.get('editing', {}), target: result['editing']}
        if direction != dict(current, statement=current.get('statement', ''), decisions=current.get('decisions', {}), editing=editing):
            raise HTTPException(409, '仅可采用所选场次的剪辑候选')
        return
    decisions = dict(current.get('decisions', {}))
    statement = current.get('statement', '')
    if scope.performance:
        performance = {**current.get('performance', {}), target: result['text'].strip()}
        if direction != dict(current, statement=statement, decisions=decisions, performance=performance):
            raise HTTPException(409, '仅可采用所选参与者的本场表演，不含备选动机')
        return
    if scope.blocking or scope.sound:
        key, label = ('blocking', '走位') if scope.blocking else ('sound', '声音')
        rows = {**current.get(key, {}), target: result[key]}
        if direction != dict(current, statement=statement, decisions=decisions, **{key: rows}):
            raise HTTPException(409, f'仅可采用所选条目的{label}候选')
        return
    if scope.camera:
        row = dict(video_ratio=scope.requirements.get('video_ratio', '').strip(), text=result['text'].strip())
        camera = {**current.get('camera', {}), target: row}
        if direction != dict(current, statement=statement, decisions=decisions, camera=camera):
            raise HTTPException(409, '仅可采用所选场次的摄影候选')
        return target if 'reveal' in scope.camera else None
    if scope.art:
        art = {**current.get('art', {}), target: dict(place_id=art_place, text=result['text'].strip())}
        if direction != dict(current, statement=statement, decisions=decisions, art=art):
            raise HTTPException(409, '仅可采用所选场次的美术候选')
        return
    if target:
        text = decisions[target] = direction['decisions'].get(target)
    else:
        text = statement = direction['statement']
    if (direction != dict(current, statement=statement, decisions=decisions)
            or text not in [value.strip() for value in [result['text'], *result.get('alternatives', [])]]):
        raise HTTPException(409, '仅可采用所选范围内的一份导演候选')
