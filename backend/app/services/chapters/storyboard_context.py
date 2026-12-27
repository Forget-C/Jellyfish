"""场次依据只适用于当前流程确认的原文版本和范围。"""
from typing import Literal

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select

from app.core.contracts.directing.scene_objects import ProductionMapping
from app.core.contracts.directing.common import Contract, Identity, Text
from app.core.contracts.directing.shooting_preparation import (
    ShootingCheckInput, ShootingCheckReport, ShootingNote, ShootingPreparation,
)
from app.core.contracts.directing.workspace import DivisionClue, SourceSpan
from app.services.chapters.explanations import (
    division_evidence, invalidate_division_evidence, object_explanations, object_notes, scene_narrative, selected_notes,
)
from app.services.chapters.storyboard_appearances import AppearanceChoice, set_description
from app.services.chapters.storyboard_objects import (
    AdoptedObject, adopt_objects, candidate_task_id, last_extraction, object_options, record_adoption, validate_assets,
)
from app.services.directing.workspace import WorkspaceService
from app.models.task import Task
from app.services.one_shot_agents import CHAPTER_SHOOTING_CHECK
from app.services.one_shot_tasks import submit_one_shot_task
from app.services.generation_canvas.model_options import get_video_planning_option


class NoteTarget(Contract):
    """方案制作对象及其可选形象，不使用场号、镜号或可改名的称呼。"""

    story_id: Identity
    appearance_id: Identity | None = Field(default=None, exclude_if=lambda value: value is None)

    def matches(self, obj):
        return (obj.story_id or obj.id) == self.story_id and (
            self.appearance_id is None or obj.appearance_id == self.appearance_id)


class ScopedNote(ShootingNote):
    """草稿的指定场次范围，受理后仅记录当前命中的场次。"""

    source_note_ids: list[Identity] = Field(default_factory=list, description='本版原文的说明出处，独立于解释适用范围。')
    explicit: bool = Field(default=False, description='可追溯的原文明示要求。')
    target: NoteTarget | None = Field(default=None, exclude_if=lambda value: value is None)
    implementation: str = Field(default='', max_length=2000, exclude_if=lambda value: not value,
                                description='方案中的具体实现，独立于原文要求和解释。')
    scene_ids: list[Identity] | None = Field(default=None, min_length=1, exclude_if=lambda value: value is None)


class SceneShootingNote(ScopedNote):
    """受理时固定的用途标记，不接受草稿直接传入。"""

    target_member_ids: list[Identity] = Field(default_factory=list, exclude_if=lambda value: not value)
    continuity_fact: bool = Field(default=False, exclude_if=lambda value: not value)
    last_shot_only: bool = Field(default=False, exclude_if=lambda value: not value)


class DraftShootingNote(ScopedNote):
    """全章、选段或指定场次共享的解释，逐场排除优先。"""

    removed_scenes: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    removed_exclusions: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    excluded: list[Identity] = Field(default_factory=list)
    extracted_text: str | None = Field(default=None, max_length=10000, exclude_if=lambda value: value is None,
                                       description='初次提炼内容，用于识别经人工改写后的同源条目。')
    conflict_span: SourceSpan | None = Field(default=None, exclude_if=lambda value: value is None,
                                             description='与说明冲突的本章正文位置。')


class DraftAnalysis(Contract):
    """分析候选只读，不自动采用。"""

    status: str
    report: ShootingCheckReport | None = None
    error: str | None = None


def scene_questions(draft, scene):
    """只需决定本场正在拍摄的动作，引用场次的背景不要求重新决定。"""
    return {key: ref for key, ref in (draft.adopted_understanding or {}).get('questions', {}).items()
            if ref['start'] < scene.span.end and ref['end'] > scene.span.start}


class PlanDecision(Contract):
    """明确选用原文候选、保留未知，或确认本场改编。"""

    target: Text | None = None
    blank: bool = False
    adapted: bool = False
    adaptation: Text | None = Field(default=None, max_length=1000)


class SceneContextEdit(AppearanceChoice):
    """references 只处理对象参考，note 只保存本场补充，shared_notes 只保存共享解释，object 和 remove_object 只更新指定对象。"""

    revision: int
    scene_id: Identity
    scope: Literal['context', 'references', 'note', 'allow_rediscovery', 'remove_object', 'shared_notes', 'object', 'decision'] = 'context'
    question_id: Identity | None = None
    decision: PlanDecision | None = None
    object_id: Identity | None = None
    object_kind: Literal['character', 'scene', 'prop'] | None = None
    object_span: SourceSpan | None = None
    object_name: Text | None = Field(default=None, max_length=255)
    appearance_description: str | None = Field(default=None, max_length=2000)
    object_description: str | None = Field(default=None, max_length=2000)
    shooting_note_id: Identity | None = Field(default=None, description='单条增改仅提交对应解释，移除时提交空列表。')
    shooting_notes: list[DraftShootingNote] | None = Field(default=None, max_length=100)
    note: str = Field(default='', max_length=10000)
    model_id: Identity | None = None
    model_changed: bool = False
    object_task: str | None = None
    object_action: Literal['saved', 'skip', 'adopt', 'refresh', 'discard', 'undo_discard', 'keep', 'add'] = 'saved'
    choices: dict[str, str | None] = Field(default_factory=dict, description="角色相册仅供原位置核验，新增或改选时请清空旧关联并在画布选择固定图片。")
    expected_impact: dict[str, str | None] | None = Field(
        default=None, description='核对时各场保留的任务 ID，等待授权记为 null。空字典仅允许无影响的修改。')
    expected_images: dict[str, Identity] = Field(default_factory=dict)
    production_mapping: ProductionMapping | None = None
    story_ids: dict[str, Identity] = Field(default_factory=dict)


class SceneContext(Contract):
    """按场次保存用户已确认的选择。"""

    decisions: dict[str, PlanDecision] = Field(default_factory=dict, exclude_if=lambda value: not value)
    note: str = ''
    model_id: str | None = None
    model_name: str | None = None
    individual_model: bool = False
    batch_model: bool = False
    objects: list[AdoptedObject] = Field(default_factory=list)
    skipped_objects: bool = False
    manual_memberships: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    candidate_key: str | None = Field(default=None, exclude_if=lambda value: value is None,
                                       description='改稿后可靠对应的场次继续使用原候选批次。')
    reviewed_task: str | None = None
    partial_object_task: str | None = None
    rejected_objects: dict[Identity, str] = Field(default_factory=dict, exclude_if=lambda value: not value)
    independent_pairs: list[list[str]] = Field(default_factory=list, exclude_if=lambda value: not value)
    merged_aliases: dict[Identity, list[str]] = Field(default_factory=dict, exclude_if=lambda value: not value)
    merged_sources: dict[Identity, list[str]] = Field(default_factory=dict, exclude_if=lambda value: not value)
    division_clues: list[DivisionClue] = Field(default_factory=list, exclude_if=lambda value: not value)
    division_summary: str | None = Field(default=None, exclude_if=lambda value: value is None)
    matched_objects: dict[Identity, Identity] = Field(default_factory=dict, exclude_if=lambda value: not value)
    pending_object_ids: list[Identity] | None = None

    def merge_evidence(self, primary, name, removed, alias, excerpt):
        """整合多个重复项时，先前已核实的出处和称谓随保留成员转移。"""
        def merge(records, value):
            for item in (value, *records.pop(removed, [])):
                if item and item not in records.setdefault(primary, []):
                    records[primary].append(item)

        merge(self.merged_sources, excerpt)
        merge(self.merged_aliases, alias if name != alias else None)


async def video_option(db, model_id):
    """改选时再次核对规划能力和供应商启停状态。"""
    option = await get_video_planning_option(db, model_id, selecting=True)
    if option.category != 'video' or not option.capability:
        raise HTTPException(409, '请选择可用的视频模型或仅生成分镜设计')
    return option


def include_dependents(scenes, affected):
    """按原文顺序扩展直接影响，预览和撤下共用承接边界。"""
    selected = {scene.id for scene in scenes if scene.selected}
    for scene in scenes:
        if scene.predecessor_id in affected and (scene.predecessor_id in selected or not scene.continuity_text):
            affected.add(scene.id)
    return selected


def invalidate_runs(row, scenes, affected, expected_impact=None):
    """按原文顺序传递依赖变化。仅移除草稿指针，历史任务仍可追溯。"""
    selected = include_dependents(scenes, affected)
    # 生成与等待启动不递增草稿修订，锁内只复核本次变更实际波及的场次。
    if expected_impact is not None:
        current = dict.fromkeys(row.waiting_by_scene) | (row.task_ids or {})
        if any(current.get(key) != expected_impact.get(key) or (key in current) != (key in expected_impact)
               for key in affected):
            raise HTTPException(409, '分镜成果或等待授权已变化，请重新核对修改影响')
    if row.waiting_authorizations:
        waiting = row.waiting_by_scene
        row.waiting_authorizations = {scene.id: waiting[scene.id] for scene in scenes if scene.id in waiting
                                      and scene.selected and scene.predecessor_id in selected and scene.id not in affected}
    row.task_ids = {key: task for key, task in (row.task_ids or {}).items() if key not in affected}


async def prepare_context(db, project_id, row, draft, edit: SceneContextEdit):
    """仅更新当前场次，使用已确认划分修订防止并发覆盖。"""
    scene = next((item for item in draft.scenes if item.id == edit.scene_id), None)
    if not scene or row.stage != 'configure' or row.revision != edit.revision:
        raise HTTPException(409, '请刷新后核对当前场次')
    if 'production_mapping' in edit.model_fields_set and (
            edit.scope != 'object' or edit.object_action not in ('refresh', 'add')):
        raise HTTPException(422, '请通过本场对象设置制作关系')
    if edit.scope == 'shared_notes':
        if edit.shooting_notes is None:
            raise HTTPException(422, '请提交共享解释')
        notes = edit.shooting_notes
        if key := edit.shooting_note_id:
            if len(notes) > 1 or (notes and notes[0].id != key):
                raise HTTPException(422, '请仅提交当前解释')
            original = draft.shooting_notes
            if any(note.id == key for note in original):
                notes = [item for note in original for item in (notes if note.id == key else [note])]
            elif notes and len(original) < 100:
                notes = [*original, *notes]
            else:
                raise HTTPException(422, '请核对解释身份与数量')
        update_notes(row, draft, notes, edit.expected_impact)
        invalidate_division_evidence(row, draft, shooting_notes=notes)
        row.revision += 1
        await db.flush()
        return
    previous = draft.contexts.get(scene.id, SceneContext())
    affected = set()
    if edit.scope == 'decision':
        question = scene_questions(draft, scene).get(edit.question_id)
        choice = edit.decision
        if not question or not choice or not scene.selected:
            raise HTTPException(422, '请核对本场待决定的指代')
        if (choice.adapted != bool(choice.adaptation)
                or sum((bool(choice.target), choice.blank, choice.adapted)) != 1
                or choice.target and choice.target not in question['options']):
            raise HTTPException(422, '请选择原文候选、保留留白或明确确认改编')
        context = previous.model_copy(deep=True)
        context.decisions[edit.question_id] = choice
        if previous.decisions != context.decisions:
            affected.add(scene.id)
    elif edit.scope == 'allow_rediscovery':
        options = await object_options(db, project_id, draft, scene.id)
        if not previous.rejected_objects or options.status in ('queued', 'running'):
            raise HTTPException(409, '请刷新后核对已删除对象')
        context = previous.model_copy(update={'rejected_objects': {}})
        if options.candidate_task_id:
            record_adoption(context, options.candidate_task_id, options.candidates, {})
    elif edit.scope == 'note':
        context = previous.model_copy(update={'note': edit.note.strip()})
    elif edit.scope == 'references':
        context = SceneContext(**previous.model_dump(include={'note', 'model_id', 'model_name', 'individual_model', 'batch_model'}))
        await adopt_objects(db, project_id, draft, edit, context)
    elif edit.scope == 'object' and edit.object_action == 'undo_discard':
        # 只恢复原提取结果中的成员；归属、形象和内容仍由原批次及整理结果投影。
        latest = await last_extraction(db, project_id, draft, scene)
        if (not latest or latest.status in ('queued', 'running')
                or candidate_task_id(latest, None) != edit.object_task):
            raise HTTPException(409, '请刷新并核对最新对象候选')
        context = previous.model_copy(update={
            'reviewed_task': None, 'partial_object_task': edit.object_task,
            'pending_object_ids': [*(previous.pending_object_ids or []), edit.object_id],
        })
    elif edit.scope == 'object':
        if edit.object_action not in ('adopt', 'refresh', 'keep', 'add', 'discard') or set(edit.choices) != {edit.object_id}:
            raise HTTPException(422, '请只提交当前对象的参考选择')
        context = previous.model_copy(deep=True)
        await adopt_objects(db, project_id, draft, edit, context)
    elif edit.scope == 'remove_object':
        objects = [item for item in previous.objects if item.id != edit.object_id]
        if len(objects) == len(previous.objects):
            raise HTTPException(409, '请重新核对已采用对象')
        context = previous.model_copy(update={'objects': objects})
        options = await object_options(db, project_id, draft, scene.id)
        if edit.object_task and edit.object_task != (options.candidate_task_id or options.task_id or previous.reviewed_task):
            raise HTTPException(409, '请刷新并核对最新对象候选')
        # 先按移除前的正式对象固定剩余候选，避免刷新后把相同提取结果重新视为新增。
        if options.candidate_task_id:
            record_adoption(context, options.candidate_task_id, options.candidates, {edit.object_id})
    else:
        option = await video_option(db, edit.model_id) if edit.model_id else None
        context = SceneContext(note=edit.note.strip(), model_id=edit.model_id, model_name=option.name if option else None)
        await adopt_objects(db, project_id, draft, edit, context)
        context.individual_model = previous.individual_model or edit.model_changed or previous.model_id != context.model_id
        context.batch_model = previous.batch_model and not context.individual_model
        if edit.shooting_notes is not None:
            affected.update(_stage_notes(row, draft, edit.shooting_notes))
    if edit.scope != 'allow_rediscovery':
        context.rejected_objects = {**previous.rejected_objects, **context.rejected_objects}
    if edit.object_action == 'undo_discard':
        context.rejected_objects.pop(edit.object_id, None)
    if edit.scope != 'decision':
        context.decisions = previous.decisions
    context.candidate_key = previous.candidate_key
    context.division_summary = previous.division_summary
    context.division_clues = previous.division_clues
    if (previous.note, previous.model_id, previous.objects) != (context.note, context.model_id, context.objects):
        affected.add(scene.id)
    if edit.appearance_description is not None:
        if edit.scope != 'object' or edit.object_action not in ('refresh', 'add') or edit.expected_impact is None:
            raise HTTPException(422, '请通过正式对象保存共享描述')
        obj = context.objects[-1] if edit.object_action == 'add' else next(o for o in context.objects if o.id == edit.object_id)
        affected.update(set_description(draft, obj.story_id or obj.id, obj.appearance_id, edit.appearance_description))
    if affected:
        invalidate_runs(row, draft.scenes, affected, edit.expected_impact)
    if edit.scope == 'remove_object' or (edit.scope == 'object' and edit.object_action == 'discard'):
        removed = next((item for item in previous.objects if item.id == edit.object_id), None)
        if removed and not removed.manual_scene_id:
            context.rejected_objects[removed.id] = removed.name
        context.skipped_objects = False
        batch = draft.candidate_edits.get(scene.id)
        if batch and edit.object_id in batch.items:
            del batch.items[edit.object_id]
            if not batch.items:
                del draft.candidate_edits[scene.id]
            row.candidate_edits = {key: value.model_dump(mode='json') for key, value in draft.candidate_edits.items()}
    if edit.object_action in ('add', 'adopt', 'refresh'):
        names = {obj.story_id or obj.id: obj.name for obj in context.objects}
        row.story_names = names | draft.story_names
        row.appearances = draft.appearances
    row.contexts = {**(row.contexts or {}), scene.id: context.model_dump(mode='json')}
    if edit.scope == 'context' and edit.shooting_notes is not None:
        invalidate_division_evidence(row, draft, shooting_notes=edit.shooting_notes)
    row.revision += 1
    await db.flush()


class BatchVideoModel(Contract):
    """单独设置指定场次，未指定场次时仅批量更新勾选范围。"""

    revision: int
    model_id: Identity | None
    scene_id: Identity | None = None
    overwrite: bool = False


async def apply_video_model(db, row, draft, edit: BatchVideoModel):
    """单场改选与勾选范围无关，均只更新模型与来源，不改动对象和解释。"""
    if row.stage != 'configure' or row.revision != edit.revision:
        raise HTTPException(409, '请刷新后核对生成范围')
    option = await video_option(db, edit.model_id) if edit.model_id else None
    contexts = dict(row.contexts or {})
    changed = set()
    count = 0
    for scene in draft.scenes:
        context = draft.contexts.get(scene.id, SceneContext())
        if edit.scene_id:
            if scene.id != edit.scene_id:
                continue
        elif not scene.selected or (context.individual_model and not edit.overwrite):
            continue
        count += 1
        if context.model_id != edit.model_id:
            changed.add(scene.id)
        context.model_id = edit.model_id
        context.model_name = option.name if option else None
        context.individual_model = edit.scene_id is not None
        context.batch_model = not context.individual_model
        contexts[scene.id] = context.model_dump(mode='json')
    if not count:
        raise HTTPException(422, '没有可应用的场次')
    invalidate_runs(row, draft.scenes, changed)
    row.contexts = contexts
    row.revision += 1
    await db.flush()


def note_basis(notes, scene, objects=None):
    """只比较本场实际采用的拍摄要求、镜头范围与实现。"""
    return [(note.choice, note.text.strip(), note.implementation, note.target.model_dump() if note.target else None,
             note.scope.model_dump() if note.scope else None, note.source_note_ids, note.explicit)
            for note in selected_notes(notes, scene, objects)]


def update_notes(row, draft, notes, expected_impact=None):
    """只有真实参与生成的解释变化才使对应场次失效。"""
    if affected := _stage_notes(row, draft, notes):
        invalidate_runs(row, draft.scenes, affected, expected_impact)


def _stage_notes(row, draft, notes):
    scene_ids = {scene.id for scene in draft.scenes}
    if len({note.id for note in notes}) != len(notes):
        raise HTTPException(422, '解释身份重复')
    source_ids = {item.id for item in draft.source_notes}
    for note in notes:
        if note.choice != 'review':
            note.removed_scenes = []
            note.removed_exclusions = []
        if note.target and not any(note.target.matches(obj) for ctx in draft.contexts.values() for obj in ctx.objects):
            if not any(old.id == note.id and old.target == note.target for old in draft.shooting_notes):
                raise HTTPException(422, '请核对解释适用的对象或形象')
        links = set(note.source_note_ids)
        if not links <= source_ids or len(links) != len(note.source_note_ids) or (note.explicit and not links):
            raise HTTPException(422, '请核对解释的说明出处')
        if note.id in scene_ids or not set(note.excluded) <= scene_ids:
            raise HTTPException(422, '请核对解释与场次身份')
        if note.scene_ids is not None and (note.scope or not set(note.scene_ids) <= scene_ids
                                           or len(note.scene_ids) != len(set(note.scene_ids))):
            raise HTTPException(422, '请核对指定场次')
        if span := note.scope:
            excerpt = draft.raw_text[span.start:span.end]
            if span.end > len(draft.raw_text) or not excerpt.strip():
                raise HTTPException(422, '请核对解释原文范围')
        if note.source == 'check':
            if note.excerpt and note.excerpt not in draft.raw_text:
                raise HTTPException(422, '请核对建议引用的原文')
        else:
            note.excerpt = draft.raw_text[span.start:span.end] if span else ''
    affected = {scene.id for scene in draft.scenes
                for objects in [draft.contexts.get(scene.id, SceneContext()).objects]
                if note_basis(draft.shooting_notes, scene, objects) != note_basis(notes, scene, objects)}
    row.shooting_notes = [note.model_dump(mode='json') for note in notes]
    return affected


async def analyze_notes(db, project_id, draft, request_id):
    """全章检查使用本份草稿的固定原文和已确认解释。"""
    preparation = ShootingPreparation(notes=[ShootingNote.model_validate(note.model_dump(include=set(ShootingNote.model_fields)))
                                            for note in draft.shooting_notes if note.choice in ('adopt', 'delegate')])
    return await submit_one_shot_task(db, operation=CHAPTER_SHOOTING_CHECK, request_id=request_id.hex,
        inputs=ShootingCheckInput(script_text=draft.raw_text, shooting_preparation=preparation),
        target_type='storyboard_notes', target_id=draft.id, project_id=project_id, reject_active=True,
        metadata={'source_version': draft.source_version}, snapshot_metadata={'note_revision': draft.revision},
        title='草稿拍摄解释分析')


async def latest_analysis(db, project_id, draft):
    """旧版分析不跨原文恢复。"""
    task = await db.scalar(select(Task).where(Task.project_id == project_id,
        Task.target_type == 'storyboard_notes', Task.target_id == draft.id,
        Task.input_snapshot['task_public_metadata']['source_version'].as_string() == draft.source_version)
        .order_by(Task.created_at.desc(), Task.id.desc()).limit(1))
    return DraftAnalysis(status=task.status, report=task.result if task.status == 'succeeded' else None,
                         error=task.error_message) if task else DraftAnalysis(status='idle')


def _reveal_limits(draft, scene):
    """原文留白独立于制作对象。后文姓名仅留在本地，模型只收到本场可见范围。"""
    reading = draft.adopted_understanding or {}
    identities = reading.get('identities', [])
    names = {m['identity_id']: m['name'] for m in reading.get('mentions', [])}
    names.update({item['id']: item['name'] for item in identities})
    refs = {(ref['start'], ref['end']): ref for ref in reading.get('references', []) + reading.get('blanks', [])}
    refs.update({(ref['start'], ref['end']): {'targets': [item['id']], **ref}
                 for item in identities for ref in item.get('references', [])})
    hidden, limits, protected = {}, [], set()
    narrative = scene_narrative(draft, scene)
    for (start, end), ref in refs.items():
        if not (scene.span.start <= start < end <= scene.span.end and ref['excerpt'] in narrative):
            continue
        if ref.get('concealed') or ref.get('certainty') == '有意留白':
            limits.append(f"「{ref['excerpt']}」保留留白，不得揭示身份、面貌或在称呼、对白和提示词中暗示真名。")
            protected.update(ref.get('targets', []))
            for target in ref.get('targets', []):
                if (name := names.get(target)) and name not in narrative:
                    hidden[target] = [name]
    for event in reading.get('events', []):
        if (event.get('restriction') and scene.span.start <= event['start'] < event['end'] <= scene.span.end
                and event['excerpt'] in narrative):
            limit = f"「{event['excerpt']}」观众可知：{event['audience']}。不得揭示：{event['restriction']}"
            for key, name in names.items():
                if name and name not in narrative and name in limit:
                    hidden[key] = [name]
                    limit = limit.replace(name, '隐藏身份')
            limits.append(limit)
    return hidden, limits, protected.union(hidden)


def execution_notes(draft, scene, context):
    """固定授权时命中的解释与本场补充。"""
    notes = [ShootingNote(id=scene.id, text=context.note, scope=scene.span.model_dump()).model_dump(mode='json')
             ] if context.note else []
    questions = scene_questions(draft, scene)
    for key, choice in context.decisions.items():
        ref = questions.get(key)
        if not ref and choice.adapted:
            start, end = map(int, key.split('-'))
            ref = dict(start=start, excerpt=draft.raw_text[start:end])
        if ref:
            label = '保留留白' if choice.blank else (f'明确改编为{choice.adaptation}' if choice.adapted
                                                else f"指向{ref['options'][choice.target]}（{choice.target}）")
            notes.append(ShootingNote(id=f'decision-{key}', text=f"本方案第{ref['start'] + 1}字「{ref['excerpt']}」{label}",
                                      scope=scene.span.model_dump()).model_dump(mode='json'))
    for index, text in enumerate(_reveal_limits(draft, scene)[1]):
        notes.append(ShootingNote(id=f'reveal-{index}', text=text, source='check',
                                  scope=scene.span.model_dump()).model_dump(mode='json'))
    categories = {item.id: item.category for item in draft.source_notes}
    for note in selected_notes(draft.shooting_notes, scene, context.objects):
        kinds = {categories.get(key) for key in note.source_note_ids}
        row = SceneShootingNote(**note.model_dump(include=set(ScopedNote.model_fields) - {'scene_ids'}),
                                target_member_ids=[obj.id for obj in context.objects if note.target and note.target.matches(obj)],
                                scene_ids=[scene.id] if note.scene_ids else None,
                                continuity_fact=note.explicit and note.choice == 'adopt' and 'continuity' in kinds,
                                last_shot_only='cross_episode' in kinds)
        notes.append(row.model_dump(mode='json'))
    return notes


def _unrevealed_names(draft, scene, context):
    """同一身份在后场才有的称呼仅用于本地校验，不交给前场模型。"""
    known = [scene_narrative(draft, item) for item in draft.scenes if item.span.end <= scene.span.end]
    names = {obj.name for obj in context.objects}
    stories = {obj.story_id or obj.id for obj in context.objects}
    hidden, _, _ = _reveal_limits(draft, scene)
    for later in draft.scenes:
        if later.span.start < scene.span.end or later.id not in draft.contexts:
            continue
        for obj in draft.contexts[later.id].objects:
            story = obj.story_id or obj.id
            if story in stories and obj.name not in names and not any(obj.name in text for text in known):
                hidden.setdefault(story, []).append(obj.name)
    return hidden


def scene_planning(draft, scene, context, clues):
    """冻结本场及有关的过去事实。每个身份仅追到最近一次出场，不读取后场方案或未通过的设计。"""
    hidden = _unrevealed_names(draft, scene, context)
    related = []
    remaining = {obj.story_id or obj.id for obj in context.objects}
    for prior in reversed(draft.scenes[:draft.scenes.index(scene)]):
        objects = [dict(name=obj.name, description=obj.description, story_id=obj.story_id or obj.id)
                   for obj in draft.contexts.get(prior.id, SceneContext()).objects
                   if (obj.story_id or obj.id) in remaining]
        if prior.id != scene.predecessor_id and not objects:
            continue
        remaining.difference_update(item['story_id'] for item in objects)
        related.append(dict(scene_id=prior.id, text=scene_narrative(draft, prior), objects=objects,
                            explanations=object_explanations(draft, prior), notes=object_notes(draft, prior)))
    visible = {item.id for item in draft.scenes if item.span.end <= scene.span.end}
    evidence = division_evidence(context, scene_narrative(draft, scene), object_explanations(draft, scene), scene)
    for clue in clues:
        scope = {item['scene_id'] for item in clue['evidence']}
        if scene.id in scope and scope <= visible:
            evidence.append(clue)
    # 划分摘要可能依据全章推断了身份；这种判断只服务归组。
    evidence = [row for row in evidence if not any(
        name in row['summary'] for values in hidden.values() for name in values)]
    return dict(unrevealed_names=hidden, related_scenes=related[::-1], chapter_clues=evidence)


async def execution_inputs(db, project_id, draft, scene, context):
    """将实际执行依据固定在任务输入中。"""
    option = await get_video_planning_option(db, context.model_id) if context.model_id else None
    if option and not option.capability:
        raise HTTPException(409, '视频模型不可用，请重选或仅生成分镜设计')
    if context.objects:
        validate_assets(await WorkspaceService(db, project_id).assets(main_only=True), context.objects)
    raw = draft.raw_text[scene.span.start:scene.span.end]
    for item in context.objects:
        if item.manual_scene_id and item.manual_scene_id != scene.id:
            raise HTTPException(422, '请核对手动对象所属场次')
        if item.span and (item.span.end > len(raw) or raw[item.span.start:item.span.end] != item.excerpt):
            raise HTTPException(422, '请核对本场对象的原文选段')
    fields = {'id', 'kind', 'name', 'excerpt', 'description', 'asset_id', 'image_file_id', 'manual_scene_id'}
    objects = []
    _, _, protected = _reveal_limits(draft, scene)
    for item in context.objects:
        story = item.story_id or item.id
        profile = draft.appearances.get(story, {}).get(item.appearance_id, {})
        # 留白适用于本场的独立投影和群体，保留准备中的人工选图，只裁剪执行副本。
        identities = {story, item.source_identity_id}
        if item.production_mapping:
            identities.update(item.production_mapping.identity_ids)
        member = item.model_dump(include=fields | {'span'} if item.manual_scene_id else fields)
        if protected.intersection(identities):
            member.update(asset_id=None, image_file_id=None)
            profile = {}
        objects.append({**member,
                        'story_id': story, 'appearance_id': item.appearance_id,
                        'appearance_name': profile.get('name', ''),
                        'appearance_description': profile.get('description', '')})
    return {'shooting_notes': execution_notes(draft, scene, context), 'objects': objects, 'production_model_id': context.model_id,
            'pending_modality': 'video' if option else 'image', 'production_model_name': option.name if option else None,
            'production_capability': option.capability.model_dump(mode='json') if option else None}
