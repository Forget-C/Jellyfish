"""逐场提取的候选与采用结果分离，不写入章节工作台。"""
from collections import defaultdict
from hashlib import sha256
from time import time_ns
from uuid import UUID, uuid4, uuid5

from fastapi import HTTPException
from pydantic import Field, PrivateAttr, model_validator
from sqlalchemy import and_, case, or_, select
from sqlalchemy.orm import aliased, load_only

from app.core.contracts.directing.common import Contract
from app.core.contracts.directing.scene_objects import ChapterClueInput, OrganizationInput, ProductionMapping, SceneObjectCandidate, SceneObjectExtractionInput
from app.core.contracts.directing.workspace import AssetSummary, SourceSpan
from app.models.directing import StoryboardDraft
from app.models.task import Task
from app.schemas.source_explanations import PRONOUNS
from app.services.chapters import storyboard_candidates
from app.services.chapters.explanations import camera_note, division_evidence, explanation_digest, identity_basis, object_explanations, object_notes, scene_narrative
from app.services.chapters.storyboard_appearances import choose_appearance, copy_appearance, validate_appearances
from app.services.directing.workspace import WorkspaceService
from app.services.one_shot_agents import CHAPTER_CLUES, OBJECT_ORGANIZATION, SCENE_OBJECT_EXTRACTION
from app.services.task_service import WAITING_EXTRACTIONS, TaskService
from app.services.one_shot_tasks import create_one_shot_task, find_one_shot_request, submit_one_shot_task


class AdoptedObject(SceneObjectCandidate):
    """经用户确认的项目主图身份。"""

    span: SourceSpan | None
    previous_story_id: str | None = Field(default=None, exclude_if=lambda value: value is None,
                                          description='另行制作前的分组，撤销映射时恢复。')
    production_mapping: ProductionMapping | None = Field(default=None, exclude_if=lambda value: value is None)
    manual_scene_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    image_file_id: str | None = None
    source_identity_id: str | None = Field(default=None, exclude_if=lambda value: value is None,
                                           description='确认时关联的原文故事身份，独立于本方案的制作分组。')
    story_id: str | None = None
    appearance_id: str = 'default'

    @model_validator(mode='after')
    def validate_source(self):
        """仅手动对象可同时省略选段和摘录。"""
        if self.span is None:
            if not self.manual_scene_id or self.excerpt:
                raise ValueError('无选段的对象必须标明手动添加的场次且不含摘录')
        elif not self.excerpt.strip():
            raise ValueError('有选段的对象必须保留原文摘录')
        return self


class ObjectBatch(Contract):
    """只处理明确勾选的场次，之前的任务身份用于核实重新提取意图。"""

    request_id: UUID = Field(strict=False)
    revision: int = Field(ge=0)
    targets: dict[str, str | None] = Field(min_length=1)
    suggestion_ids: dict[str, list[str]] = Field(default_factory=dict, description='按场次只准备所选建议。')
    discard_candidate_scenes: list[str] = Field(default_factory=list)


class ObjectOptions(Contract):
    """当前场次最后一次提取进度及可供核对的项目资产。"""

    task_id: str | None = None
    _organized: dict = PrivateAttr(default_factory=dict)
    candidate_task_id: str | None = None
    status: str | None = None
    error: str | None = None
    candidates: list[SceneObjectCandidate] = Field(default_factory=list)
    assets: list[AssetSummary] = Field(default_factory=list)


def resolve_scene(draft, scene_id):
    """对象任务只归本次划分和原文范围。"""
    scene = next((item for item in draft.scenes if item.id == scene_id), None)
    if not scene or draft.stage != 'configure':
        raise HTTPException(409, '请刷新后核对当前场次')
    return scene


def scene_key(draft, scene):
    """同章不同流程、不同范围不复用候选。"""
    context = draft.contexts.get(scene.id)
    if context and context.candidate_key:
        return context.candidate_key
    return sha256(f'{draft.id}:{scene.id}:{draft.source_version}:{scene.span.start}:{scene.span.end}'.encode()).hexdigest()


def clue_input(draft):
    """仅手动划分且需要理解跨场关系时补分析。"""
    selected = [scene for scene in draft.scenes if scene.selected]
    labels = sorted((draft.adopted_understanding or {}).get('classifications', []), key=lambda row: row['start'])

    def understood(scene):
        if (context := draft.contexts.get(scene.id)) and context.division_summary:
            return True
        if not draft.production_suggestions.get(scene.id):
            return False
        # 身份或事件只证明局部理解，正文还有未分类部分时仍需核对跨场遗漏。
        start = scene.span.start
        for item in labels:
            if item['start'] <= start < item['end']:
                start = item['end']
        return start >= scene.span.end

    missing = [scene for scene in selected if not understood(scene)]
    if len(selected) < 2 or not missing:
        return None
    return _clue_scope(draft, missing)


def _clue_scope(draft, scenes):
    return ChapterClueInput(
        chapter_scenes=[{'scene_id': item.id, 'start': item.span.start,
                         'text': scene_narrative(draft, item)} for item in scenes],
        source_notes=[{'scene_id': scene.id, 'text': text} for scene in scenes for text in object_notes(draft, scene)],
        source_explanations=[item for item in draft.current_explanations if not camera_note(item.text)
                             and (item.start is None or any(item.start < scene.span.end and scene.span.start < item.end
                                                            for scene in scenes))])


async def _missing_clues(db, project_id, draft, inputs):
    # 摘录或解释改变时，整条跨场证据共同复核，独立的已核实关系不再发给模型。
    previous = await db.scalar(select(Task).where(
        Task.project_id == project_id, Task.target_type == 'storyboard_clues', Task.target_id == draft.id,
        Task.status == 'succeeded').order_by(Task.created_at.desc(), Task.id.desc()).limit(1))
    scenes = {scene.id: scene for scene in draft.scenes}
    basis = {}
    for item in inputs.chapter_scenes:
        scene = scenes[item['scene_id']]
        basis[scene.id] = [item['start'], sha256(item['text'].encode()).hexdigest(),
                           identity_basis(object_explanations(draft, scene), object_notes(draft, scene))]
    old = previous.input_snapshot.get('scene_basis', {}) if previous else {}
    changed = {key for key in old.keys() | basis.keys() if old.get(key) != basis.get(key)}
    retained = []
    affected = set(changed)
    for clue in previous.result['clues'] if previous else []:
        scope = {item['scene_id'] for item in clue['evidence']}
        if scope & changed:
            affected.update(scope)
        else:
            retained.append(clue)
    targets = [scene for scene in draft.scenes if scene.id in affected and scene.id in basis]
    return (_clue_scope(draft, targets), basis, retained) if targets else (inputs, basis, [])


async def clue_basis_current(db, task):
    """发送前重核草稿实际选中的正文及解释，不因无关的对象编辑废弃线索。"""
    from app.services.chapters.storyboards import read_draft
    from app.services.studio.project_access import require_chapter

    row = await db.get(StoryboardDraft, task.target_id)
    if not row or row.stage != 'configure':
        return False
    chapter = await require_chapter(db, row.chapter_id, 'execute')
    if chapter.project_id != task.project_id:
        return False
    inputs = clue_input(read_draft(row))
    return inputs is not None and sha256(inputs.model_dump_json().encode()).hexdigest() == task.input_snapshot.get('clue_key')


async def current_clue_task(db, project_id, draft, key, lock=False):
    """同一份输入仅投影最新重试，不把历史失败带到新版划分。"""
    retry = aliased(Task)
    query = select(Task.id, Task.status).where(
        Task.project_id == project_id, Task.target_type == 'storyboard_clues', Task.target_id == draft.id,
        Task.input_snapshot['clue_key'].as_string() == key,
        ~select(retry.id).where(retry.retry_of_task_id == Task.id).exists())
    return (await db.execute(query.with_for_update() if lock else query)).first()


async def chapter_clue_task(db, project_id, draft):
    """锁定最新任务直至本批依赖写入，避免错过终态唤醒。"""
    if not (inputs := clue_input(draft)):
        return {}
    key = sha256(inputs.model_dump_json().encode()).hexdigest()
    current = await current_clue_task(db, project_id, draft, key, lock=True)
    if current:
        return {'clue_task': current.id, 'await_clues': current.status in ('queued', 'running')}
    inputs, basis, retained = await _missing_clues(db, project_id, draft, inputs)
    receipt = await submit_one_shot_task(
        db, operation=CHAPTER_CLUES, request_id=key, inputs=inputs, target_type='storyboard_clues',
        target_id=draft.id, project_id=project_id, reject_active=False, title='分析章节线索',
        metadata={'draft_id': draft.id}, snapshot_metadata={'clue_key': key, 'scene_basis': basis, 'retained_clues': retained})
    clues = {'clue_task': receipt.task_id, 'await_clues': True}
    if not receipt.reused:
        clues['operation_root'] = receipt.task_id
    return clues


async def extract_objects(db, project_id, draft, scene_id, request_id, *, assets=None, payload=None,
                          organization_task=None, clues=None, suggestions=None):
    """沿用对象提取 Worker，结果仅作为候选提供。"""
    scene = resolve_scene(draft, scene_id)
    key = scene_key(draft, scene)
    if assets is None:
        assets = await WorkspaceService(db, project_id).assets(main_only=True)
    assets = [asset for asset in assets if asset.kind != 'character']
    known = {obj.story_id or obj.id: obj for context in draft.contexts.values() for obj in context.objects}
    looks = {story: {key: profile.get('name', '') for key, profile in draft.appearances.get(story, {}).items()}
             for story in list(known)[:120]}
    # 默认形象可以没有共享描述，仍应参与已知身份内的消歧。
    for context in draft.contexts.values():
        for obj in context.objects:
            if (story := obj.story_id or obj.id) in looks:
                looks[story].setdefault(obj.appearance_id, '')
    explanations = object_explanations(draft, scene)
    if not (narrative := scene_narrative(draft, scene)).strip():
        raise HTTPException(422, '场次只有说明，请先核对正文范围')
    context = draft.contexts.get(scene.id)
    clues_for_scene = division_evidence(context, narrative, explanations, scene)
    inputs = SceneObjectExtractionInput(
        known_mentions=[] if suggestions else [item.model_dump() for item in draft.production_suggestions.get(scene.id, [])],
        chapter_clues=clues_for_scene, production_suggestions=suggestions or [],
        sequence_id=scene.id, script_text=narrative,
        source_start=scene.span.start, source_version=draft.source_version, source_digest=key,
        object_notes=object_notes(draft, scene),
        source_explanations=explanations, explanation_version=explanation_digest(explanations),
        preparation_revision=draft.revision,
        known_appearances=looks,
        confirmed_stories=[{'id': key, 'kind': obj.kind, 'name': obj.name, 'description': obj.description[:800]}
                           for key, obj in list(known.items())[:120]],
        existing_assets=[{'id': a.id, 'kind': a.kind, 'name': a.name, 'description': a.description[:800]}
                         for a in assets[:120]])
    # 先命中原提取请求，避免其他场次后来有了对象时重放创建无人唤醒的整理任务。
    replay = await find_one_shot_request(
        db, operation=SCENE_OBJECT_EXTRACTION, request_id=request_id.hex,
        target_type='storyboard_objects', target_id=key,
        request_payload=inputs.model_dump(mode='json') if payload is None else payload)
    if replay:
        return replay
    # 草稿锁内固定可回退的批次。失败和取消只沿用这个指针，不能越过放弃或跳过决定。
    previous = await last_extraction(db, project_id, draft, scene)
    # 原提交已在上方查回。新请求不能绕过未知回执核实，即使来自单场入口。
    if previous and (previous.error_code == 'chapter_request_unknown'
                     or (previous.execution_state or {}).get('request_state') == 'pending'):
        raise HTTPException(409, '对象提取请求结果未核实，请先核对原任务')
    fallback = candidate_task_id(previous, draft.contexts.get(scene_id))
    batch = draft.candidate_edits.get(scene_id)
    carried = {key: edit.model_dump(mode='json', exclude={'selected'}) for key, edit in batch.items.items()
               if edit.changed()} if batch else {}
    prior = {}
    context = draft.contexts.get(scene_id)
    members = {item.id: item for item in context.objects} if context else {}
    assignments = {}
    if fallback:
        source = previous if fallback == previous.id else await db.get(Task, fallback)
        assignments = source.result.get('assignments', {})
        for item in pending_candidates(source, context):
            prior.setdefault(f'{item.kind}:{item.name}', []).append(item.id)
            members.setdefault(item.id, item)
    origins = []
    for item in members.values():
        assignment = assignments.get(item.id, {})
        edit = carried.get(item.id, {})
        if isinstance(item, AdoptedObject):
            story, appearance = item.story_id or item.id, item.appearance_id
        else:
            story = edit.get('story_id') or assignment.get('story') or item.suggested_story_id or item.id
            appearance = edit.get('appearance_id') or assignment.get('appearance', 'default')
        profile = draft.appearances.get(story, {}).get(appearance, {})
        origins.append({'id': item.id, 'kind': item.kind, 'name': item.name, 'story': story,
                        'aliases': context.merged_aliases.get(item.id, []) if context else [],
                        'other_excerpts': context.merged_sources.get(item.id, []) if context else [],
                        'excerpt': item.excerpt, 'description': edit.get('description', item.description),
                        'appearance': appearance, 'label': profile.get('name', assignment.get('name')),
                        'span': item.span.model_dump() if item.span else None})
    if clues is None:
        clues = await chapter_clue_task(db, project_id, draft)
    if payload is None:
        organization = await queue_organization(db, project_id, draft, uuid5(request_id, key), [scene_id], None, clues)
        await bind_operation(db, draft, [scene_id], clues, organization)
        organization_task = organization.task_id if organization else None
    if clues.get('await_clues'):
        # 局部补查不影响范围外已保留的证据。仍引用同一线索任务和操作累计。
        source = await db.get(Task, clues['clue_task'])
        scope = source.input_snapshot['agent_input'].get('chapter_scenes')
        if scope and not any(item['scene_id'] == scene_id for item in scope):
            clues = {**clues, 'await_clues': False}
    return await create_one_shot_task(
        db, operation=SCENE_OBJECT_EXTRACTION, request_id=request_id.hex, inputs=inputs,
        target_type='storyboard_objects', target_id=key, project_id=project_id, reject_active=True,
        retry_of_task_id=previous.id if previous and (previous.error_code == 'chapter_model_changed'
            or previous.status in ('failed', 'cancelled') and clues.get('operation_root')
            and previous.input_snapshot.get('operation_root') == clues['operation_root']) else None,
        snapshot_metadata={**clues, 'organization_task': organization_task, 'object_order': str(time_ns()), 'fallback_object_task': fallback,
                           'prior_candidate_edits': carried, 'prior_object_names': prior, 'prior_members': origins,
                           'suggested_images': {a.id: a.main_image_file_id for a in assets[:120]}},
        title='提取场次对象', request_payload=payload, metadata={'draft_id': draft.id, 'scene_id': scene.id})


async def supplement_manual_sources(db, task, result):
    """在成功事务内保留整合出处并补齐手动成员，不改写提取期间编辑的归属或名称。"""
    from app.services.chapters.storyboard_context import SceneContext
    from app.services.chapters.storyboards import read_draft
    snapshot = task.input_snapshot
    prior = {item['id']: item for item in snapshot.get('prior_members', []) if not item['span']}
    matches = {item['id']: item for item in result['objects'] if item['id'] in prior}
    evidence = result.pop('merged_evidence', {})
    if not matches and not evidence:
        return
    scene = snapshot['agent_input']['sequence_id']
    row = await db.get(StoryboardDraft, snapshot['task_public_metadata']['draft_id'], with_for_update=True)
    if not row or row.stage != 'configure':
        return
    draft = read_draft(row)
    if not any(item.id == scene and scene_key(draft, item) == task.target_id for item in draft.scenes):
        return
    current = dict(draft.contexts).get(scene, SceneContext())
    for item in result['objects']:
        if item['id'] in current.rejected_objects:
            continue
        for alias, excerpt in evidence.get(item['id'], []):
            current.merge_evidence(item['id'], item['name'], None, alias, excerpt)
    context = current.model_dump(mode='json')
    objects = []
    for obj in context.get('objects', []):
        match = matches.get(obj['id'])
        if match and obj.get('manual_scene_id') == scene and not obj.get('span'):
            old = prior[obj['id']]
            if (obj['name'] == old['name'] and (obj.get('story_id') or obj['id']) == old['story']
                    and obj.get('appearance_id', 'default') == old['appearance']):
                obj = dict(obj, span=match['span'], excerpt=match['excerpt'])
        objects.append(obj)
    if evidence or objects != context.get('objects', []):
        row.contexts = {**(row.contexts or {}), scene: dict(context, objects=objects)}


async def submit_organization(db, project_id, draft, body):
    """已有成员按原始提取任务固定，不能将换批后的同名对象纳入范围。"""
    from app.services.chapters.storyboard_identity import overview
    from app.services.chapters.storyboard_organization import draft_scene_context, member_basis
    request = dict(operation=OBJECT_ORGANIZATION, request_id=body.request_id.hex, request_payload=body.model_dump(
                       mode='json', exclude={'request_limit'} if body.request_limit == 12 else set()),
                   target_type='storyboard_organization', target_id=draft.id)
    if await find_one_shot_request(db, **request):
        return
    # 原提交已在上面查回。换请求号不确认重复风险，只拦截重叠的成员或提取来源。
    unresolved = await db.execute(select(
        Task.input_snapshot['manual_targets'], Task.input_snapshot['organization_sources'], Task.result,
    ).where(Task.project_id == project_id, Task.target_id == draft.id, Task.target_type == 'storyboard_organization',
            or_(Task.error_code == 'chapter_request_unknown', Task.result['pending_request'].as_boolean().is_(True))))
    for targets, sources, result in unresolved:
        if targets:
            overlaps = targets.items() & body.members.items()
        else:
            sources = sources or (result or {}).get('sources') or result or {}
            overlaps = any(isinstance(key, str) and key in body.members.values() for key in sources.values())
        if overlaps:
            raise HTTPException(409, '整理请求结果尚未核实')
    review = await overview(db, project_id, draft)
    visible = {item.candidate.id: item.task_id for item in review.items if not item.read_only}
    baseline = body.members if body.scope == 'all' else body.visible
    if body.revision != draft.revision or baseline != visible or not body.members.items() <= visible.items():
        raise HTTPException(409, '对象范围已变化，请重新核对')
    scenes = list(dict.fromkeys(item.scene_id for item in review.items if item.candidate.id in body.members))
    clues = await chapter_clue_task(db, project_id, draft)
    await create_one_shot_task(db, **request, project_id=project_id, reject_active=True, title='重新整理对象',
                               inputs=OrganizationInput(scenes=scenes), metadata={'draft_id': draft.id},
                               snapshot_metadata={**clues, 'manual_targets': body.members, 'manual_scope': body.scope,
                                                  'manual_basis': {item.candidate.id: member_basis(item)
                                                                   for item in review.items if not item.read_only},
                                                  'scene_context': draft_scene_context(draft), 'object_order': str(time_ns())})


async def queue_organization(db, project_id, draft, request_id, scenes, payload, clues):
    """单场及重试仅在其他场已有对象来源时创建增量整理任务。"""
    from app.services.chapters.storyboard_organization import draft_scene_context
    if len(scenes) == 1:
        # 尚在提取的场次可能先交付，失败记录或空配置本身不提供跨场成员。
        sources = {key for key, context in draft.contexts.items() if context.objects}
        sources.update(key for key, state in draft.object_review_states.items() if state == 'pending')
        sources.update(key for key, status in draft.object_task_statuses.items() if status in ('queued', 'running'))
        if not sources.difference(scenes):
            return None
    return await submit_one_shot_task(
        db, operation=OBJECT_ORGANIZATION, request_id=request_id.hex, request_payload=payload,
        inputs=OrganizationInput(scenes=scenes), target_type='storyboard_organization',
        target_id=draft.id, project_id=project_id, reject_active=False, title='整理全场对象',
        metadata={'draft_id': draft.id}, snapshot_metadata={
            'await_extractions': True, 'clue_task': clues.get('clue_task'),
            'scene_context': draft_scene_context(draft), 'object_order': str(time_ns())})


async def bind_operation(db, draft, scenes, clues, organization):
    """补查、提取与整理在同一事务内绑定一次操作的累计额度。"""
    root = clues.get('operation_root')
    # 同一操作内仅重试未完成的场次，不重置累计消耗，也不改写原任务的冻结输入。
    if not root and all(draft.object_task_statuses.get(key) in ('failed', 'cancelled') for key in scenes):
        previous = await db.scalars(select(Task.input_snapshot['operation_root'].as_string()).where(
            Task.id.in_([draft.object_task_ids[key] for key in scenes])))
        roots = set(previous)
        if len(roots) == 1:
            root = roots.pop()
    if organization:
        root = root or organization.task_id
    if root:
        tasks = [clues.get('operation_root'), organization.task_id if organization else None]
        clues['operation_root'] = root
        for key in filter(None, tasks):
            task = await db.get(Task, key)
            TaskService(db).bind_object_operation(task, root)


async def submit_object_batch(db, project_id, draft, body: ObjectBatch):
    """锁定划分版本和目标，按场次派发独立任务，重复请求沿用同一批次。"""
    if draft.stage != 'configure' or body.revision != draft.revision:
        raise HTTPException(409, '划分已变化，请核对后重试')
    await load_object_statuses(db, project_id, draft)
    assets = await WorkspaceService(db, project_id).assets(main_only=True)
    payload = body.model_dump(mode='json', exclude_defaults=True)
    # 每场使用派生标识。先按原提交核对整批，避免改选完全不相交的场次绕过逐场防重。
    prior = await db.execute(select(
        Task.input_snapshot['agent_request'], Task.input_snapshot['task_public_metadata']['draft_id'].as_string()
    ).where(Task.project_id == project_id, Task.kind == SCENE_OBJECT_EXTRACTION.key,
            Task.target_type == 'storyboard_objects',
            Task.input_snapshot['agent_request']['request_id'].as_string() == str(body.request_id)))
    if any(request != payload or owner != draft.id for request, owner in prior):
        raise HTTPException(409, 'task_request_conflict')
    organization = None
    clues = None
    if body.suggestion_ids and body.suggestion_ids.keys() != body.targets.keys():
        raise HTTPException(422, '请核对建议所属场次')
    for scene_id, previous in body.targets.items():
        selected = body.suggestion_ids.get(scene_id, [])
        suggestions = [item.model_dump() for item in draft.production_suggestions.get(scene_id, [])
                       if item.id in selected]
        if body.suggestion_ids and (not suggestions or len(suggestions) != len(selected)):
            raise HTTPException(422, '请选择本场有效的制作对象建议')
        scene = resolve_scene(draft, scene_id)
        if not scene.selected:
            raise HTTPException(409, '请先勾选要提取的场次')
        request_id = uuid5(body.request_id, scene_id)
        if draft.object_task_ids.get(scene_id) != previous:
            repeated = await find_one_shot_request(
                db, operation=SCENE_OBJECT_EXTRACTION, request_id=request_id.hex,
                request_payload=payload, target_type='storyboard_objects', target_id=scene_key(draft, scene))
            if repeated:
                continue
            raise HTTPException(409, '提取状态已变化，请核对后重试')
        storyboard_candidates.confirm_loss(draft, {scene.id}, body.discard_candidate_scenes)
        if clues is None:
            clues = {} if body.suggestion_ids else await chapter_clue_task(db, project_id, draft)
            organization = await queue_organization(db, project_id, draft, body.request_id, list(body.targets), payload, clues)
            await bind_operation(db, draft, body.targets, clues, organization)
        await extract_objects(db, project_id, draft, scene.id, request_id, assets=assets, payload=payload, clues=clues,
                              suggestions=suggestions, organization_task=organization.task_id if organization else None)


def _candidate_sources(draft, keys):
    """分镜任务也能发布候选批次，只投影事务内核对过的同版场次。"""
    return or_(
        and_(Task.kind == SCENE_OBJECT_EXTRACTION.key, Task.target_type == 'storyboard_objects',
             Task.target_id.in_(keys)),
        and_(Task.target_type == 'storyboard_draft', Task.target_id == draft.id, Task.status == 'succeeded',
             Task.result['backfill_key'].as_string().in_(keys)))


def extraction_order():
    """MySQL 的秒级创建时间可能相同，用受理时刻区分同秒内的重提。"""
    return Task.created_at.desc(), Task.input_snapshot['object_order'].as_string().desc(), Task.id.desc()


async def load_object_statuses(db, project_id, draft) -> dict[str, str]:
    """投影各场提取进度与核对状态，返回未核对批次。仅为已有采用项的场次对比重提内容。"""
    scenes = {scene_key(draft, scene): scene.id for scene in draft.scenes}
    draft.organization_tasks = {}
    draft.object_task_ids = {}
    draft.object_task_statuses = {}
    draft.object_review_states = {}
    if not scenes:
        draft.candidate_edits = {}
        return {}
    rows = await db.execute(select(
        case((Task.target_type == 'storyboard_draft', Task.result['backfill_key'].as_string()),
             else_=Task.target_id), Task.id, Task.status, Task.result['objects'][0]['id'].as_string(),
        Task.input_snapshot['fallback_object_task'].as_string(), Task.result['assignments']).where(
        Task.project_id == project_id, _candidate_sources(draft, list(scenes)))
        .order_by(*extraction_order()))
    nonempty = set()
    sources = {}
    assignments = {}
    for target, task_id, status, first, fallback, assigned in rows:
        if assigned:
            assignments[task_id] = assigned
        if first:
            nonempty.add(task_id)
        key = scenes[target]
        if key not in draft.object_task_ids:
            draft.object_task_ids[key] = task_id
            draft.object_task_statuses[key] = status
            sources[key] = task_id if status == 'succeeded' else fallback
    draft.clue_tasks = {}
    draft.object_clue_scope = []
    if inputs := clue_input(draft):
        current = await current_clue_task(db, project_id, draft, sha256(inputs.model_dump_json().encode()).hexdigest())
        if not current:
            missing, _, _ = await _missing_clues(db, project_id, draft, inputs)
            draft.object_clue_scope = [item['scene_id'] for item in missing.chapter_scenes]
        elif current.status != 'succeeded':
            draft.clue_tasks[current.id] = 'running' if current.status in ('queued', 'running') else 'failed'
    compare = {}
    for key, source in sources.items():
        context = draft.contexts.get(key)
        if context and context.reviewed_task and context.reviewed_task in (draft.object_task_ids[key], source):
            draft.object_review_states[key] = 'reviewed'
        elif source:
            draft.object_review_states[key] = 'pending' if source in nonempty else 'empty'
            for entry in assignments.get(source, {}).values():
                if entry['appearance'] != 'default':
                    draft.appearances.setdefault(entry['story'], {}).setdefault(entry['appearance'], {'name': entry['name']})
            if source in nonempty and context and (context.objects or context.rejected_objects) and context.partial_object_task != source:
                compare[source] = key
    for key, batch in draft.candidate_edits.items():
        if (source := sources.get(key)) and source != batch.task_id and source in nonempty:
            compare[source] = key
    if compare:
        tasks = await db.scalars(select(Task).options(load_only(Task.id, Task.status, Task.result, Task.input_snapshot))
                                 .where(Task.id.in_(compare)))
        for task in tasks:
            key = compare[task.id]
            candidates = pending_candidates(task, draft.contexts.get(key))
            if not candidates:
                draft.object_review_states[key] = 'reviewed'
            elif draft.object_review_states.get(key) == 'pending':
                carry_candidate_edits(draft, key, task, candidates)
    pending = {key: source for key, source in sources.items() if draft.object_review_states.get(key) == 'pending'}
    storyboard_candidates.restore(draft, pending)
    if pending or draft.contexts:
        retry = aliased(Task)
        latest = select(retry.id).where(retry.target_type == 'storyboard_organization',
            retry.target_id == draft.id, retry.project_id == project_id).order_by(retry.created_at.desc(), retry.id.desc()).limit(1)
        rows = await db.execute(select(Task.id, Task.status, Task.input_snapshot['organization_sources'],
            Task.result, Task.input_snapshot['manual_targets']).where(Task.target_type == 'storyboard_organization', Task.target_id == draft.id,
            Task.project_id == project_id, Task.stage != WAITING_EXTRACTIONS,
            or_(Task.status != 'cancelled', Task.id == latest.scalar_subquery()),
            or_(Task.status != 'succeeded', Task.result['failed_batches'][0][0].as_string().is_not(None)),
            ~select(retry.id).where(retry.retry_of_task_id == Task.id).exists()))
        for key, status, retry_sources, completed, manual in rows:
            relevant = retry_sources or (completed or {}).get('sources') or completed or {}
            if manual or any(pending.get(scene) == task for scene, task in relevant.items()):
                draft.organization_tasks[key] = {'queued': 'running', 'running': 'running',
                                                 'cancelled': 'cancelled'}.get(status, 'failed')
    return pending


def object_blocker(draft, scene_id):
    """有已确认对象、主动跳过或核对完毕时，不受提取进度影响。"""
    status = draft.object_task_statuses.get(scene_id)
    review = draft.object_review_states.get(scene_id)
    context = draft.contexts.get(scene_id)
    if not status or review in ('empty', 'reviewed') or (context and (context.objects or context.skipped_objects)):
        return None
    if status in ('queued', 'running'):
        return '正在提取对象，请等待或跳过对象参考'
    if review == 'pending':
        return '请确认对象或跳过'
    if status == 'cancelled':
        return '对象提取已取消，请重试或跳过对象参考'
    return '对象提取失败，请重试或跳过对象参考'


async def last_extraction(db, project_id, draft, scene):
    """仅当前场次同版本范围的提取可采用。"""
    return await db.scalar(select(Task).where(
        Task.project_id == project_id, _candidate_sources(draft, [scene_key(draft, scene)]))
        .order_by(*extraction_order()).limit(1))


def candidate_task_id(task, context):
    """最新任务与最近成功候选可属于不同批次。"""
    if not task or (context and context.reviewed_task == task.id):
        return None
    source = task.id if task.status == 'succeeded' else task.input_snapshot.get('fallback_object_task')
    return None if context and context.reviewed_task == source else source


def pending_candidates(task, context):
    """仅返回本批未处理项。旧草稿分批采用时只记录过批次和已采用对象。"""
    if not task or task.status != 'succeeded' or (context and context.reviewed_task == task.id):
        return []
    candidates = [SceneObjectCandidate.model_validate(item) for item in task.result['objects']]
    if not context:
        return candidates
    # 稳定成员 ID 含场次、原文版本、出处、类型及形象，不按名称跨场排除。
    candidates = [item for item in candidates if item.id not in context.rejected_objects]
    if context.partial_object_task != task.id:
        content = {item.id: (item.name, item.description, item.appearance_id) for item in context.objects}
        assignments = task.result.get('assignments', {})
        return [item for item in candidates if content.get(item.id) != (
            item.name, item.description, assignments.get(item.id, {}).get('appearance', 'default'))]
    for item in candidates:
        item.id = context.matched_objects.get(item.id, item.id)
    candidates = [item for item in candidates if item.id not in context.rejected_objects]
    if context.pending_object_ids is None:
        saved = {item.id for item in context.objects}
        return [item for item in candidates if item.id not in saved]
    return [item for item in candidates if item.id in context.pending_object_ids]


def carry_candidate_edits(draft, scene_id, task, candidates):
    """只继承受理时已核对的修改。成员 ID 绑定草稿、场次、版本、选段、类型和形象。"""
    batch = draft.candidate_edits.get(scene_id)
    if not batch or batch.task_id == task.id:
        return
    changes = task.input_snapshot.get('prior_candidate_edits', {})
    context = draft.contexts.get(scene_id)
    adopted = {item.id for item in context.objects} if context else set()
    items = {item.id: storyboard_candidates.CandidateEdit.model_validate(changes[item.id])
             for item in candidates if item.id in changes and item.id not in adopted}
    if items:
        draft.candidate_edits[scene_id] = storyboard_candidates.CandidateBatch(task_id=task.id, items=items)


def record_adoption(context, task_id, candidates, choices):
    """只结清已确认的候选，重提时同一身份也可能仍待核对。"""
    remaining = [item.id for item in candidates if item.id not in choices]
    context.matched_objects = {key: value for key, value in context.matched_objects.items()
                               if context.partial_object_task == task_id and value in remaining}
    context.partial_object_task = task_id if remaining else None
    context.pending_object_ids = remaining or None
    if not remaining:
        context.reviewed_task = task_id


async def organized_items(db, tasks):
    """只投影当前来源任务，失败和取消沿用各自的上一批归属。"""
    parents = {task.input_snapshot.get('organization_task') for task in tasks} - {None}
    sources = {task.id for task in tasks}
    drafts = {task.input_snapshot.get('task_public_metadata', {}).get('draft_id') for task in tasks}
    excluded = {key: keys for state in await db.scalars(select(StoryboardDraft.organization_state).where(
        StoryboardDraft.id.in_(drafts))) for key, keys in (state or {}).get('excluded', {}).items()}
    results = await db.execute(select(Task.id, Task.result).where(
        Task.target_type == 'storyboard_organization', Task.target_id.in_(drafts), Task.status == 'succeeded',
        or_(Task.id.in_(parents), Task.input_snapshot['organization_root'].as_string().in_(parents),
            Task.input_snapshot['manual_scope'].as_string().is_not(None)))
        .order_by(Task.created_at, Task.input_snapshot['object_order'].as_string(), Task.id))
    return {key: assignment for operation, result in results for key, assignment in result.get('assignments', {}).items()
            if assignment['task'] in sources and key not in excluded.get(operation, [])}


async def object_options(db, project_id, draft, scene_id):
    """刷新时恢复本场提取任务，不覆盖已有选择。"""
    task = await last_extraction(db, project_id, draft, resolve_scene(draft, scene_id))
    options = ObjectOptions(assets=await WorkspaceService(db, project_id).assets(main_only=True))
    if task:
        options.task_id, options.status, options.error = task.id, task.status, task.error_message
        context = draft.contexts.get(scene_id)
        options.candidate_task_id = candidate_task_id(task, context)
        if options.candidate_task_id:
            source = await db.get(Task, options.candidate_task_id)
            options.candidates = pending_candidates(source, context)
            options._organized = await organized_items(db, [source])
            for candidate in options.candidates:
                if candidate.id in options._organized:
                    assignment = options._organized[candidate.id]
                    candidate.kind = assignment.get('kind', candidate.kind)
                    candidate.description = assignment['description']
            carry_candidate_edits(draft, scene_id, source, options.candidates)
            batch = draft.candidate_edits.get(scene_id)
            if batch and batch.task_id == options.candidate_task_id:
                for candidate in options.candidates:
                    storyboard_candidates.apply_text(candidate, batch.items.get(candidate.id))
    return options


def action_subjects(draft, scene, text):
    """沿已确定的动作指代回查全章身份，证据逐条核对，不向模型透露其他场次姓名。"""
    reading = draft.adopted_understanding or {}
    identities = reading.get('identities', [])
    mentions = [*identities, *reading.get('mentions', [])]
    refs = [(ref, None) for ref in reading.get('references', [])]
    refs.extend((ref, item['id']) for item in identities for ref in item.get('references', []))
    offset = scene.span.start
    owners = set()
    local_names = defaultdict(set)
    for mention in mentions:
        start, end = mention['start'], mention['end']
        if mention.get('needs_review') or draft.raw_text[start:end] != mention['excerpt']:
            continue
        target = mention.get('identity_id', mention.get('id'))
        owners.add(target)
        if offset <= start < end <= scene.span.end and text[start - offset:end - offset] == mention['excerpt']:
            local_names[mention['excerpt']].add(target)
    for ref, owner in refs:
        start, end = ref['start'] - offset, ref['end'] - offset
        if start < 0 or text[start:end] != ref['excerpt']:
            continue
        targets = ref.get('targets', [owner])
        valid = (len(targets) == 1 and targets[0] in owners and ref.get('certainty', '已确定') == '已确定'
                 and ref.get('scope', '成员') == '成员' and ref.get('role', '动作主体') == '动作主体'
                 and not ref.get('needs_review') and ref.get('evidence')
                 and all(not ev.get('needs_review') and draft.raw_text[ev['start']:ev['end']] == ev['excerpt']
                         for ev in ref['evidence']))
        subject = targets[0] if valid else None
        yield dict(start=start, end=end, subject=subject,
                   names=[name for name, keys in local_names.items() if subject and keys == {subject}])


def production_group(draft, scene, obj):
    """仅按方案采纳的唯一原文位置建立关联。分组标识按方案和对象类型隔离。"""
    reading = draft.adopted_understanding or {}
    if not reading or not obj.span:
        return None, None

    def matches(row):
        return (row['start'], row['end']) == (scene.span.start + obj.span.start, scene.span.start + obj.span.end)

    keys = {row['identity_id'] for row in reading.get('mentions', []) if matches(row)}
    for identity in reading.get('identities', []):
        if matches(identity) or any(map(matches, identity.get('aliases', []))):
            keys.add(identity['id'])
        for ref in identity.get('references', []):
            if matches(ref) and ref.get('certainty', '已确定') == '已确定' and ref.get('scope') != '部分成员未知':
                keys.update(ref.get('targets', [identity['id']]))
    for ref in reading.get('references', []):
        if matches(ref):
            keys.update(ref['targets'])
    if not keys and obj.kind == 'character' and obj.excerpt.startswith(tuple(PRONOUNS)):
        # 动作摘录往往比代词长，只采用起始处有独立证据且整段唯一的动作主体。
        subjects = [ref for ref in action_subjects(draft, scene, scene_narrative(draft, scene))
                    if obj.span.start <= ref['start'] < obj.span.end]
        if (len(subjects) == 1 and subjects[0]['start'] == obj.span.start
                and subjects[0]['end'] <= obj.span.end and subjects[0]['subject']):
            keys.add(subjects[0]['subject'])
    if len(keys) != 1:
        return None, None
    source = keys.pop()
    return source, uuid5(UUID(str(draft.id)), f'production:{obj.kind}:{source}').hex


def manual_object(draft, edit):
    """只从当前草稿的场次原文取摘录，保留用户选中的具体位置。"""
    if edit.scope != 'object' or not edit.object_kind or not edit.object_name:
        raise HTTPException(422, '请填写对象类型和名称')
    scene = resolve_scene(draft, edit.scene_id)
    raw = draft.raw_text[scene.span.start:scene.span.end]
    span = edit.object_span
    excerpt = raw[span.start:span.end] if span else ''
    if span and (span.end > len(raw) or not excerpt.strip() or len(excerpt) > 1500):
        raise HTTPException(422, '请核对本场对象的原文选段')
    return AdoptedObject(id=uuid4().hex, manual_scene_id=scene.id, kind=edit.object_kind,
                         name=edit.object_name.strip(), description=(edit.object_description or '').strip(),
                         excerpt=excerpt, span=span)


async def adopt_objects(db, project_id, draft, edit, context):
    """手动对象和已核对的候选共用身份、参考及同场唯一性校验。"""
    options = await object_options(db, project_id, draft, edit.scene_id)
    previous = draft.contexts.get(edit.scene_id)
    if edit.object_action == 'skip':
        context.reviewed_task = options.task_id
        context.skipped_objects = True
        return
    if previous:
        context.objects = previous.objects
        context.skipped_objects = previous.skipped_objects
        context.reviewed_task = previous.reviewed_task
        context.partial_object_task = previous.partial_object_task
        context.pending_object_ids = previous.pending_object_ids
        context.matched_objects = previous.matched_objects
        context.independent_pairs = previous.independent_pairs
        context.merged_sources = previous.merged_sources
        context.merged_aliases = previous.merged_aliases
        context.manual_memberships = previous.manual_memberships
    if edit.object_action == 'saved':
        validate_assets(options.assets, context.objects)
        return
    objects = {item.id: item for item in context.objects}
    assignments = {}
    if edit.object_action == 'add':
        if edit.object_id in objects:
            raise HTTPException(409, '本场已采用该对象')
        candidates = {edit.object_id: manual_object(draft, edit)}
    elif edit.object_action == 'refresh':
        if not objects:
            raise HTTPException(409, '请重新核对已采用对象')
        candidates = objects
        # 固定编辑前仍待核对的范围，避免已略过的相同结果因手改再次出现。
        if edit.scope == 'object' and options.candidate_task_id and edit.object_id in objects:
            old = objects[edit.object_id]
            if ((edit.object_name is not None and edit.object_name.strip() != old.name)
                    or (edit.object_description is not None and edit.object_description.strip() != old.description)):
                record_adoption(context, options.candidate_task_id, options.candidates, {})
    else:
        if (not options.candidate_task_id or edit.object_task != options.candidate_task_id
                or options.status in ('queued', 'running')):
            raise HTTPException(409, '请刷新并核对最新对象候选')
        if edit.object_action == 'discard':
            if edit.scope == 'object':
                if edit.object_id in objects or not any(item.id == edit.object_id for item in options.candidates):
                    raise HTTPException(409, '请刷新并核对最新对象候选')
                context.rejected_objects[edit.object_id] = next(item.name for item in options.candidates if item.id == edit.object_id)
                record_adoption(context, options.candidate_task_id, options.candidates, edit.choices)
            else:
                record_adoption(context, options.candidate_task_id, [], {})
            return
        source = await db.get(Task, options.candidate_task_id)
        assignments = {**source.result.get('assignments', {}), **options._organized}
        candidates = {item.id: item for item in options.candidates}
        record_adoption(context, options.candidate_task_id, options.candidates, edit.choices)
        if edit.object_action == 'keep':
            if edit.scope != 'object' or edit.object_id not in candidates or edit.object_id not in objects:
                raise HTTPException(409, '请重新核对已采用对象')
            return
    # 已核对的候选可先于其他成员采用，暂存关系仅对原提取批次生效。
    available = {(obj.story_id or obj.id, obj.kind) for other in draft.contexts.values()
                 for obj in other.objects if obj.id != edit.object_id}
    batch = draft.candidate_edits.get(edit.scene_id)
    staged = batch.items if batch and batch.task_id == options.candidate_task_id else {}
    for identity, asset_id in edit.choices.items():
        staged_item = staged.get(identity) if edit.object_action == 'adopt' else None
        staged_story = staged_item.story_id if staged_item else None
        if edit.object_action == 'adopt' and identity in candidates and not staged_story:
            if (assignments.get(identity, {}).get('match_required')
                    or identity not in assignments and storyboard_candidates.match_options(context, candidates[identity])):
                raise HTTPException(409, '请先匹配已有形象或新建形象')
        if edit.object_action == 'adopt' and identity in objects:
            raise HTTPException(409, '请在待采用对象详情中核对新旧描述')
        if identity not in candidates:
            raise HTTPException(422, '该对象不属于本场候选')
        item = AdoptedObject(**candidates[identity].model_dump(exclude={'asset_id', 'image_file_id', 'story_id'}))
        if edit.scope == 'object':
            if edit.object_name is not None:
                item.name = edit.object_name.strip()
            if edit.object_description is not None:
                item.description = edit.object_description.strip()
        assignment = assignments.get(identity, {}) if identity not in objects else {}
        story_id = edit.story_ids.get(identity) or staged_story or assignment.get('story')
        default_group = None
        if identity not in objects:
            item.source_identity_id, default_group = production_group(draft, resolve_scene(draft, edit.scene_id), item)
        if (edit.object_action == 'adopt' and not assignment and not staged_story
                and storyboard_candidates.ambiguous_appearance(draft, default_group)):
            raise HTTPException(409, '请先匹配已有形象或新建形象')
        if default_group and not staged_story and not assignment and story_id in (None, identity):
            item.story_id = default_group
        elif edit.scope == 'object' and identity in objects and not story_id:
            item.story_id = objects[identity].story_id
        elif (edit.scope == 'object' and story_id == identity and (identity, item.kind) in available
              and identity in objects and not objects[identity].story_id):
            # 本对象的 ID 仍被其他场次共用。只为本场另建身份，保留其他场次的引用。
            item.story_id = uuid4().hex
        elif story_id and story_id != identity:
            confirmed = staged_story == story_id
            if not confirmed and story_id != default_group and story_id != assignment.get('story') and (story_id, item.kind) not in available:
                raise HTTPException(422, '请重新核对本场对象的故事身份')
            item.story_id = story_id
        old = objects.get(identity)
        split = False
        if 'production_mapping' in edit.model_fields_set:
            mapping = edit.production_mapping
            if mapping:
                reading = draft.adopted_understanding or {}
                known = {row['id'] for row in reading.get('identities', [])}
                known.update(row['identity_id'] for row in reading.get('mentions', []))
                if not known.issuperset(mapping.identity_ids):
                    raise HTTPException(422, '请选择本方案已采纳的故事身份')
                if not item.production_mapping:
                    if old:
                        item.previous_story_id = old.story_id or old.id
                    item.story_id = uuid4().hex
                    split = True
            elif item.previous_story_id:
                item.story_id = item.previous_story_id
                item.previous_story_id = None
            item.production_mapping = mapping
        # 与全场确认一致，人工匹配在确认后继续受整理和重提保护。
        if (staged_story or item.production_mapping) and item.id not in context.manual_memberships:
            context.manual_memberships.append(item.id)
        assigned = assignment.get('appearance') if story_id == assignment.get('story') else None
        if assigned and assigned != 'default' and 'name' in assignment:
            draft.appearances.setdefault(story_id, {}).setdefault(assigned, {'name': assignment['name']})
        current = old.appearance_id if old else (staged_item and staged_item.appearance_id) or assigned or 'default'
        source_story = (old.story_id or old.id) if old else None
        target_story = item.story_id or item.id
        if old and (split or story_id == identity) and source_story != target_story:
            copy_appearance(draft, source_story, target_story, current)
            source_story = target_story
        if old and old.previous_story_id == target_story and current in draft.appearances.get(target_story, {}):
            source_story = target_story
        item.appearance_id = choose_appearance(draft, target_story, edit, current, source_story)
        if not item.name.strip():
            raise HTTPException(422, '请填写本场名称')
        if not old or (old.asset_id, old.image_file_id) != (asset_id, edit.expected_images.get(identity)):
            storyboard_candidates.check_new_reference(item.kind, asset_id)
        if asset_id and edit.scope == 'references' and edit.object_action == 'adopt':
            # 确认只沿用原批次的参考，主图变化后仍保留失效状态供生成前修复。
            change = staged.get(identity)
            if change and change.reference_changed:
                original = change.asset_id, change.image_file_id
            else:
                source = await db.get(Task, options.candidate_task_id)
                original = item.suggested_asset_id, source.input_snapshot.get('suggested_images', {}).get(asset_id)
            if original == (asset_id, edit.expected_images.get(identity)):
                item.asset_id, item.image_file_id = original
                objects[identity] = item
                continue
        if asset_id:
            asset = next((a for a in options.assets if a.id == asset_id and a.kind == item.kind), None)
            if not asset or not asset.main_image_file_id:
                raise HTTPException(409, '项目参考已失效，请更新对象参考')
            if edit.expected_images.get(identity) != asset.main_image_file_id:
                raise HTTPException(409, '项目参考已变化，请核对最新图片后重试')
            item.asset_id, item.image_file_id = asset.id, asset.main_image_file_id
        objects[identity] = item
    context.objects = list(objects.values())
    if context.objects:
        context.skipped_objects = False
    validate_appearances(context.objects)


async def expired_references(db, project_id, draft):
    """核实当前勾选的每场共享参考，一次读取项目主图。"""
    scoped = {scene.id: draft.contexts[scene.id].objects for scene in draft.scenes
              if scene.selected and scene.id in draft.contexts and draft.contexts[scene.id].objects}
    if not scoped:
        return []
    assets = await WorkspaceService(db, project_id).assets(main_only=True)
    return [key for key, objects in scoped.items() if has_expired_asset(assets, objects)]


def has_expired_asset(assets, objects):
    """按资源与文件身份判断替换或移除。"""
    valid = {(a.kind, a.id, a.main_image_file_id) for a in assets}
    return any(o.asset_id and (o.kind, o.asset_id, o.image_file_id) not in valid for o in objects)


def validate_assets(assets, objects):
    """模型输入必须对应确认时的项目主图。"""
    if has_expired_asset(assets, objects):
        raise HTTPException(409, '项目参考已失效，请更新对象参考')
