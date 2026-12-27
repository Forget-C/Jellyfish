"""章节分镜从草稿提交任务，继续使用现有分镜 Worker 和检查流程。"""
from hashlib import sha256
from json import dumps
from time import time_ns
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.chapters import draft_analysis, storyboard_context, storyboard_identity, storyboard_objects, storyboards
from app.services.chapters.explanations import explanation_digest, invalidate_division_evidence, scene_explanations, scene_narrative, storyboard_explanations
from app.core.contracts.directing.common import Contract, Identity, Text
from app.core.contracts.directing.storyboard_interaction import SceneContinuity, StoryboardAnswer
from app.models.directing import StoryboardDraft, revision_created_at
from app.services.directing.storyboard_dialogue import storyboard_snapshot
from app.models.generation_canvas import GenerationCanvas
from app.models.llm import ModelCategoryKey, Provider
from app.services.execution_limits import OPERATION_LIMITS
from app.services.studio.file_usages import upsert_file_usage
from app.models.studio import Chapter, Character, Prop, Scene
from app.core.tenant_access import request_initiator
from app.models.task import Task
from app.services.chapters.storyboard_objects import expired_references
from app.schemas.generation_canvas import CanvasDocument, CanvasFixedSource, CanvasRead, CreativeBasisCard
from app.services.chapters.storyboard_context import SceneContext, execution_inputs, invalidate_runs
from app.services.chapters import storyboard_candidates, storyboard_corrections
from app.services.chapters.storyboards import DraftRead, DraftScene, SceneRun, read_draft
from app.core.contracts.model_execution import ModelExecutionBasis
from app.core.contracts.directing.scene_storyboard import SceneStoryboard, StoryboardField
from app.services.directing.storyboard_production import StoryboardProductionPlanner
from app.services.directing.storyboard_replan import StoryboardChangeProposal
from app.services.directing.storyboard_assembly import STORYBOARD_KIND, storyboard_design_inputs, validate_storyboard
from app.services.generation_canvas.model_options import get_video_planning_option, list_canvas_model_options
from app.services.generation_canvas.store import CanvasStore, SceneCanvasSeed
from app.services.llm.model_capabilities import require_storyboard_tools
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.resolver import get_model_by_category
from app.services.llm.task_execution import ChapterModelChanged, freeze_model_execution, resolve_chapter_model
from app.services.task_service import TaskService, require_task_initiator
from app.core.tenant_access import request_initiator


class GenerationRequest(Contract):
    """核对划分修订，指定场次时仅发起该场，不改变生成范围。"""

    revision: int
    continuity: SceneContinuity | None = None
    confirm_continuity: bool = False
    scene_id: Identity | None = None
    retry_task_id: Identity | None = None
    request_id: UUID | None = Field(default=None, strict=False)
    scene_ids: list[Identity] | None = Field(default=None, min_length=1)


async def lock_draft(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                     *, opening: bool = False) -> StoryboardDraft:
    """针对一个流程串行核实重复提交及交付请求。"""
    scope = (StoryboardDraft.id == draft_id.hex, StoryboardDraft.chapter_id == chapter_id)
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(StoryboardDraft).where(*scope).values(updated_at=StoryboardDraft.updated_at))
    row = await db.scalar(select(StoryboardDraft).join(Chapter).where(
        *scope, Chapter.project_id == project_id).with_for_update().execution_options(populate_existing=True))
    if not row:
        raise HTTPException(404, '未找到该分镜草稿')
    if not opening:
        storyboards.check_editor(db, row)
    return row


async def editor_access(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                        window: UUID, command: storyboards.EditorCommand) -> storyboards.EditorAccess:
    """只允许基于观察到的编辑轮次接管，防止两个并发接管都生效。"""
    if command.action == 'check':
        row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
    else:
        row = await lock_draft(db, project_id, chapter_id, draft_id, opening=command.action == 'open')
    if row.stage not in ('delivered', *storyboards.DELIVERY_STAGES):
        if command.action == 'take' and command.epoch != row.editor_epoch:
            raise HTTPException(409, '编辑窗口已变化，请核对后重试')
        if command.action == 'release' and row.editor_window == window.hex and command.epoch == row.editor_epoch:
            row.editor_window = None
            row.editor_epoch += 1
        if command.action == 'take' or (command.action == 'open' and not row.editor_window):
            row.editor_window = window.hex
            row.editor_epoch += 1
    return storyboards.EditorAccess(editable=row.editor_window == window.hex and row.stage not in ('delivered', *storyboards.DELIVERY_STAGES),
                                    epoch=row.editor_epoch, revision=row.revision)


async def rename_draft(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                       name: str, expected_revision: int) -> None:
    """仅改变草稿显示名，保留已受理的分析和逐场结果。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage == 'delivered' or row.revision != expected_revision:
        raise HTTPException(409, '草稿已更新，请刷新后继续')
    row.name = name
    row.record_action()
    row.revision += 1


async def get_progress(db, project_id, chapter_id, draft_id):
    """返回当前草稿和任务状态。"""
    row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
    draft = await progress(db, row, project_id)
    if not draft.delivered and row.analysis_revision:
        draft.analysis_task_id = await db.scalar(select(Task.id).where(
            Task.project_id == project_id, Task.target_type == 'storyboard_division',
            Task.target_id == f'{row.id}:{row.analysis_revision}'))
    return draft


class ExplanationSync(Contract):
    """确认采用预览过的解释版本，成果范围须与核对时一致。"""

    revision: int = Field(ge=0)
    version: Identity
    expected_impact: dict[str, str | None]


def explanation_update(draft, chapter):
    """只比较本场有效的解释内容及定位，忽略顺序和条目 ID 的变化。"""
    if chapter.raw_text != draft.raw_text:
        return None
    latest = storyboard_explanations(chapter)
    if latest == [note.model_dump(mode='json') for note in draft.current_explanations]:
        return None
    preview = storyboards.ExplanationUpdate(version=explanation_digest(latest), notes=latest, scene_ids=[])
    proposed = draft.model_copy(update={'current_explanations': preview.notes})

    def basis(value, scene):
        return {(note.get('start'), note.get('end'), note['excerpt'], note['text'].strip())
                for note in scene_explanations(value, scene)}

    preview.scene_ids = [scene.id for scene in draft.scenes if basis(draft, scene) != basis(proposed, scene)]
    return preview


async def sync_explanations(db, project_id, chapter_id, draft_id, body: ExplanationSync):
    """仅替换草稿的同版解释快照，历史任务、原文划分及人工对象资料保持独立。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    chapter = await db.get(Chapter, chapter_id, with_for_update=True, populate_existing=True)
    draft = read_draft(row)
    preview = explanation_update(draft, chapter)
    if (row.stage not in ('division', 'configure') or row.revision != body.revision
            or not preview or preview.version != body.version):
        raise HTTPException(409, '原文、解释或草稿已变化，请刷新后重新核对')
    if preview.scene_ids:
        invalidate_runs(row, draft.scenes, set(preview.scene_ids), body.expected_impact)
    invalidate_division_evidence(row, draft, current_explanations=preview.notes)
    row.source_explanations = [note.model_dump(mode='json') for note in preview.notes]
    row.record_action()
    row.revision += 1
    await db.flush()
    return await progress(db, row, project_id)


async def save_division(db, project_id, chapter_id, draft_id, body):
    """确认范围后重新计算有效任务。"""
    analysis = None
    if body.confirmed_analysis_id:
        analysis = await draft_analysis.current_analysis(db, project_id, chapter_id, draft_id)
        if analysis and (analysis.task_id != body.confirmed_analysis_id or analysis.status != 'succeeded'):
            raise HTTPException(409, '请重新核对当前划分候选')
    saved = await storyboards.save_division(db, project_id, chapter_id, draft_id, body)
    if analysis and analysis.candidates:
        row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
        contexts = dict(row.contexts or {})
        spans = {item.id: item.span for item in saved.scenes}
        for item in analysis.candidates:
            if spans.get(item.id) != item.span:
                continue
            narrative = scene_narrative(saved, item)
            explanations = {note['id']: note['text'] for note in scene_explanations(saved, item)}
            clues = [clue.model_dump() for clue in analysis._clues[item.id]
                     if clue.excerpt in narrative
                     and (clue.kind != 'fact' or clue.summary in clue.excerpt)
                     and (clue.kind != 'explanation' or clue.summary in explanations.get(clue.explanation_id, ''))]
            contexts[item.id] = dict(contexts.get(item.id, {}), division_summary=analysis._summaries.get(item.id),
                                     division_clues=clues)
        row.contexts = contexts
        await db.flush()
    if analysis and analysis.shooting_notes:
        # 只接受服务端核实的同批提炼结果。手动增删范围后不能把旧要求扩大到其他场次。
        sources = {item.id: item.span for item in saved.source_notes}
        kept = {item.id for item in analysis.source_notes if sources.get(item.id) == item.span}
        scenes = {item.id: item.span for item in saved.scenes}
        retained = {item.id for item in analysis.candidates if scenes.get(item.id) == item.span}
        notes = list(saved.shooting_notes)
        for note in analysis.shooting_notes:
            if not set(note.source_note_ids) <= kept or any(
                    old.text == note.text and set(old.source_note_ids) == set(note.source_note_ids) for old in notes):
                continue
            if note.scene_ids and not set(note.scene_ids) <= retained:
                note.choice = 'review'
                note.scene_ids = [key for key in note.scene_ids if key in retained] or None
            notes.append(note)
        if len(notes) > 100:
            raise HTTPException(422, '拍摄解释过多，请核对已有解释')
        if len(notes) != len(saved.shooting_notes):
            row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
            storyboard_context.update_notes(row, saved, notes)
            saved.waiting_scene_ids = list(row.waiting_by_scene)
            await db.flush()
    if saved.stage == 'configure' and saved.waiting_scene_ids:
        # 前场可能在划分编辑期间完成，此时没有新的任务完成事件触发调度。
        await start_waiting(db, project_id, await storyboards.load_draft(db, project_id, chapter_id, draft_id))
    return await get_progress(db, project_id, chapter_id, draft_id)


class StoryNameEdit(Contract):
    appearance_id: Identity | None = None
    revision: int = Field(ge=0)
    name: Text = Field(max_length=255)


async def rename_identity(db, project_id, chapter_id, draft_id, story_id, body: StoryNameEdit):
    """仅允许改名当前草稿中的已确认身份，不触碰各场输入、任务与授权。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage != 'configure' or row.revision != body.revision:
        raise HTTPException(409, '草稿已更新，请刷新后继续')
    draft = read_draft(row)
    await storyboard_objects.load_object_statuses(db, project_id, draft)
    if body.appearance_id:
        appearance = draft.appearances.get(story_id, {}).get(body.appearance_id)
        if not appearance or body.appearance_id == 'default':
            raise HTTPException(409, '请重新核对所属分组和形象')
        if len(body.name.strip()) > 64:
            raise HTTPException(422, '形象名称不能超过 64 字')
        if appearance['name'] != body.name.strip():
            appearance['name'] = body.name.strip()
            row.appearances = draft.appearances
            row.revision += 1
            row.record_action()
            await db.flush()
        return await progress(db, row, project_id)
    adopted = any((obj.story_id or obj.id) == story_id for scene in draft.contexts for obj in draft.contexts[scene].objects)
    staged = any(edit.story_id == story_id for scene in draft.candidate_edits
                 for edit in draft.candidate_edits[scene].items.values())
    if not adopted and not staged:
        raise HTTPException(409, '请先确认故事身份')
    name = body.name.strip()
    if (row.story_names or {}).get(story_id) != name:
        row.story_names = {**draft.story_names, story_id: name}
        row.revision += 1
        row.record_action()
        await db.flush()
    return await progress(db, row, project_id)


async def save_candidates(db, project_id, chapter_id, draft_id, body):
    """暂存不撤销运行和授权，不修改已采用的依据。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage != 'configure' or row.revision != body.revision:
        raise HTTPException(409, '草稿已更新，请刷新后继续')
    draft = read_draft(row)
    review = await storyboard_identity.overview(db, project_id, draft)
    storyboard_candidates.save(row, draft, review, body)
    await db.flush()
    return await progress(db, row, project_id)


def verify_receipt(db, row, key):
    """摘要只核实内容，操作人须单独匹配原回执。"""
    if (row.receipt_initiators or {}).get(key) != request_initiator(db):
        raise HTTPException(409, '该操作回执不属于当前用户')


def record_initiator(db, row, key):
    """与回执一并提交，保持既有摘要和撤销时间不变。"""
    row.receipt_initiators = {**(row.receipt_initiators or {}), key: request_initiator(db)}


def _context_receipt(body):
    return sha256(dumps(body.model_dump(mode='json'), sort_keys=True).encode()).hexdigest()


def _undoable_receipt(row, receipt):
    """可撤销回执只对本次删除、该窗口轮次和原操作时间有效，不能靠重复请求续期。"""
    return sha256(f'{receipt}:{row.editor_epoch}:{row.last_action_at}'.encode()).hexdigest()


async def save_context(db, project_id, chapter_id, draft_id, body):
    """在同一草稿锁内保存依据并读取受影响的场次。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    discarding = body.scope == 'object' and body.object_action == 'discard'
    undoing = body.object_action == 'undo_discard'
    if (body.scope == 'remove_object' or discarding or undoing
            or body.scope in ('references', 'object') and body.object_action == 'adopt'):
        receipt = _context_receipt(body)
        if row.revision == body.revision + 1 and row.adoption_receipt in (receipt, _undoable_receipt(row, receipt)):
            verify_receipt(db, row, "adoption")
            return await progress(db, row, project_id)
        if undoing:
            verify_receipt(db, row, "adoption")
            original = body.model_copy(update={'revision': body.revision - 1, 'object_action': 'discard'})
            if (body.scope != 'object' or row.stage != 'configure' or row.revision != body.revision
                    or (revision_created_at() - row.last_action_at).total_seconds() > 5
                    or row.adoption_receipt != _undoable_receipt(row, _context_receipt(original))):
                raise HTTPException(409, '本次删除已无法撤销，请刷新后继续')
        record_initiator(db, row, "adoption")
        row.adoption_receipt = receipt
    row.record_action()
    draft = read_draft(row)
    if discarding:
        await storyboard_objects.load_object_statuses(db, project_id, draft)
        batch = draft.candidate_edits.get(body.scene_id)
        if not batch or body.object_id not in batch.items or not batch.items[body.object_id].changed():
            row.adoption_receipt = _undoable_receipt(row, receipt)
    if body.scope in ('context', 'references') and body.object_action == 'adopt':
        review = await storyboard_identity.overview(db, project_id, draft)
        for item in review.items:
            key = item.candidate.id
            if key in body.choices and item.reason and key not in body.story_ids:
                raise HTTPException(409, '请逐项核对存在冲突的对象')
    await storyboard_context.prepare_context(db, project_id, row, draft, body)
    return await progress(db, row, project_id)


async def apply_video_model(db, project_id, chapter_id, draft_id, body):
    """单场或批量选模与失效范围计算共用一次草稿修订。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    row.record_action()
    await storyboard_context.apply_video_model(db, row, read_draft(row), body)
    return await progress(db, row, project_id)


async def object_options(db, project_id, chapter_id, draft_id, scene_id):
    """按当前场次范围定位候选。"""
    draft = read_draft(await storyboards.load_draft(db, project_id, chapter_id, draft_id))
    return await storyboard_objects.object_options(db, project_id, draft, scene_id)


async def extract_objects(db, project_id, chapter_id, draft_id, scene_id, request_id, discard_candidate_revision=None):
    """提交时锁定本次划分，避免混用不同版本的范围。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    row.record_action()
    draft = read_draft(row)
    await storyboard_objects.load_object_statuses(db, project_id, draft)
    if scene_id in draft.candidate_edits:
        confirmed = {scene_id} if discard_candidate_revision == row.revision else set()
        storyboard_candidates.confirm_loss(draft, {scene_id}, confirmed)
    return await storyboard_objects.extract_objects(db, project_id, draft, scene_id, request_id)


async def cross_scene_objects(db, project_id, chapter_id, draft_id):
    """按当前草稿获取跨场候选。"""
    row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
    from app.services.chapters.storyboard_organization import latest_report
    review = await storyboard_identity.overview(db, project_id, read_draft(row))
    from app.services.chapters.storyboard_undo import preview
    review.undo = preview(row, review)
    review.report = await latest_report(db, row, review.items)
    return review


async def adopt_cross_scene_objects(db, project_id, chapter_id, draft_id, body):
    """锁内核对所有候选，统一采用用户确认的跨场对象。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    # 原修订与全部决定共同标识请求，后续业务修订使回执过期。
    receipt = sha256(dumps(body.model_dump(mode='json'), sort_keys=True).encode()).hexdigest()
    if row.revision == body.revision + 1 and row.adoption_receipt == receipt:
        verify_receipt(db, row, "adoption")
        return await progress(db, row, project_id)
    # 与主图替换和资源删除共用实体行锁，在读取参考快照前按固定顺序获取。
    references = {choice.asset_id for choice in body.decisions.values() if choice.asset_id}
    references.update(change.asset_id for change in body.group_changes.values() if change.asset_id)
    if references:
        for model in (Character, Scene, Prop):
            await db.execute(select(model.id).where(model.project_id == project_id, model.id.in_(references))
                             .order_by(model.id).with_for_update())
    draft = read_draft(row)
    review = await storyboard_identity.overview(db, project_id, draft)
    from app.services.chapters import storyboard_undo
    if body.keep_separate and not body.report_id:
        raise HTTPException(422, '请核对整理建议')
    if body.report_id:
        from app.services.chapters.storyboard_organization import check_suggestions
        await check_suggestions(db, row, draft, review, body)
        if body.keep_separate:
            record_initiator(db, row, "adoption")
            row.adoption_receipt = receipt
            await db.flush()
            return await progress(db, row, project_id)
        before = storyboard_undo.capture(row)
        members = {item.candidate.id: dict(scene=item.scene_id, name=item.candidate.name, task=item.task_id, source=item.story_id,
                                           story=body.group_changes[item.candidate.id].story_id)
                   for item in review.items if item.candidate.id in body.group_changes}
    storyboard_identity.adopt(row, draft, review, body)
    if body.report_id:
        storyboard_undo.remember(row, before, receipt, members, mode='suggestions')
    record_initiator(db, row, "adoption")
    row.adoption_receipt = receipt
    await db.flush()
    return await progress(db, row, project_id)


class OrganizationRequest(Contract):
    request_limit: int = Field(default=12, ge=1, le=12, strict=True)
    request_id: UUID = Field(strict=False)
    revision: int
    members: dict[str, str | None] = Field(min_length=1)
    visible: dict[str, str | None] | None = None
    scope: Literal['all', 'filtered', 'custom'] = 'all'


async def organize(db, project_id, chapter_id, draft_id, body: OrganizationRequest):
    """锁内复核所见来源，重放同一请求时不再提交。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    draft = read_draft(row)
    if row.stage != 'configure':
        raise HTTPException(409, '请先确认场次划分')
    await storyboard_objects.submit_organization(db, project_id, draft, body)
    return await progress(db, row, project_id)


async def retry_organization(db, project_id, chapter_id, draft_id, task_id, additional_requests=0, accepted_task_id=None):
    """按失败回执重放一次整理，不能由客户端指定成员或提取任务。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    draft = read_draft(row)
    await storyboard_objects.load_object_statuses(db, project_id, draft)
    if draft.organization_tasks.get(task_id) == 'failed' or dict(draft.clue_tasks).get(task_id) == 'failed':
        await TaskService(db).retry(task_id, request_id=task_id, reject_active=False,
                                    organization_increment=additional_requests, accepted_task_id=accepted_task_id)
    else:
        child = await db.scalar(select(Task).where(
            Task.project_id == project_id, Task.target_type.in_(('storyboard_organization', 'storyboard_clues')),
            Task.target_id == draft.id, Task.retry_of_task_id == task_id))
        if (not child or child.input_snapshot.get('organization_increment', 0) != additional_requests
                or child.input_snapshot.get('accept_duplicate_for_task_id') != accepted_task_id):
            raise HTTPException(409, '请刷新并核对最新对象候选')
        require_task_initiator(db, child)
    return await progress(db, row, project_id)


async def extract_batch(db, project_id, chapter_id, draft_id, body):
    """只创建对象提取任务，沿用已确认的依据和现有分镜。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    await storyboard_objects.submit_object_batch(db, project_id, read_draft(row), body)
    row.record_action()
    return await progress(db, row, project_id)


async def check_scene_inputs(db, project_id, draft: DraftRead, admitted: dict[str, str]):
    """配置、进度和实际受理都重新核对当前范围；不自动采用提取结果。"""
    draft.expired_reference_ids = await expired_references(db, project_id, draft)
    if draft.stage != 'configure':
        return
    await storyboard_objects.load_object_statuses(db, project_id, draft)
    selected = {scene.id for scene in draft.scenes if scene.selected}
    options = {}
    for scene in draft.scenes:
        context = draft.contexts.get(scene.id, SceneContext())
        if model_id := context.model_id:
            if model_id not in options:
                options[model_id] = await get_video_planning_option(db, model_id)
            option = options[model_id]
            if option.category != 'video':
                draft.video_model_issues[scene.id] = 'missing'
            elif not option.capability:
                draft.video_model_issues[scene.id] = 'unavailable'
        if scene.id not in selected:
            continue
        reasons = {}
        if storyboard_context.scene_questions(draft, scene).keys() - context.decisions.keys():
            reasons['ambiguity'] = '请先确定本场指代'
        if scene.id in draft.expired_reference_ids:
            reasons['references'] = '请更新失效的对象参考'
        elif reason := storyboard_objects.object_blocker(draft, scene.id):
            reasons['references'] = reason
        if scene.predecessor_id in draft.blocked_scenes:
            reasons['predecessor'] = '请先核对前场生成依据'
        elif scene.predecessor_id and scene.predecessor_id not in selected and not scene.continuity_text:
            reasons['continuity'] = ('待核对承接，请补选前场或修改承接依据' if scene.id in admitted
                                     else '请补充承接说明或补选前场')
        # 受理后的停用不使既有成果或其承接失效。重试时已从 admitted 移除原任务。
        if scene.id in draft.video_model_issues and (
                scene.id not in admitted or draft.video_model_issues[scene.id] == 'missing'):
            problem = '缺少视频时长配置' if draft.video_model_issues[scene.id] == 'unavailable' else '视频模型不可用'
            reasons['model'] = f'{problem}，请重选或仅生成分镜设计'
        if reasons:
            draft.scene_blockers[scene.id] = reasons
            draft.blocked_scenes[scene.id] = next(iter(reasons.values()))


def _task_evidence(task_id, snapshot):
    args = snapshot['run_args']
    return dict(task_id=task_id, scene_id=snapshot['scene_id'], context=snapshot.get('scene_context'),
                source_text=args.get('script_text', ''), text_model=snapshot.get('model_name', ''), continuity=args.get('continuity'),
                predecessor_title=snapshot.get('predecessor_title'), source_explanations=args.get('source_explanations'),
                shooting_notes=args.get('shooting_notes'), description_ids=snapshot.get('description_ids'),
                prepared_reference_ids=snapshot.get('prepared_reference_ids'))


def _shot_changes(task, candidate):
    """按本次候选逐镜核对补充与已采用的手写描述，未提交的临时输入不计入。"""
    if not candidate or not task.input_snapshot['run_args'].get('original_shots'):
        return {}
    manual = task.input_snapshot.get('chapter_descriptions', {})
    edits = {}
    extras = []
    for index, shot in enumerate(candidate['review_draft']['shots']):
        values = [shot.get(key) for key in ('beat', 'estimated_duration', 'narrative_role')]
        visible = shot.get('visible_result')
        if visible and visible.get('text') and manual.get(shot['id']) == visible['text']:
            edits[str(index)] = visible['text']
        else:
            values.append(visible)
        for design in shot.get('designs', []):
            values.extend(design.get('fields', {}).values())
        extras.append([v['text'] for v in values if v and v['state'] == 'proposal' and v.get('text')])
    return {'shot_supplements': extras, 'manual_descriptions': edits}


def _shot_participation(task, overrides):
    """组装器按审查稿顺序生成镜头，逐个模型卡读取实际参考，不从摘录反推。"""
    candidate = task.result
    index = (candidate.get('document') or {}).get('storyboard') or {}
    if overrides and index:
        document = CanvasDocument.model_validate(candidate['document'])
        storyboard_corrections.apply(document, task, overrides)
        index = document.storyboard.model_dump()
    shots = index.get('shots', [])
    result = []
    for position, design in enumerate(candidate['review_draft']['shots']):
        shot = shots[position] if position < len(shots) else design
        segments = []
        for segment in shot.get('segments', []):
            references = [use['object_id'] for use in shot.get('reference_uses', [])
                          if use['model_card_id'] == segment['model_card_id'] and use.get('active')]
            segments.append(storyboards.StoryboardSegmentParticipation(
                occurrence_id=segment['occurrence_id'], object_ids=segment['object_ids'], reference_object_ids=references))
        result.append(storyboards.StoryboardShotParticipation(
            shot_id=design['id'], object_ids=shot.get('object_ids', []), segments=segments))
    return result


async def progress(db: AsyncSession, row: StoryboardDraft, project_id: str) -> DraftRead:
    """任务记录是运行状态与待办的唯一来源。"""
    draft = read_draft(row)
    if draft.delivered:
        return draft
    chapter = await db.get(Chapter, row.chapter_id)
    draft.understanding_updated = (chapter.raw_text != row.raw_text or
                                   row.adopted_understanding != storyboards.adopted_understanding(chapter))
    draft.explanation_update = explanation_update(draft, chapter)
    draft.explanations_updated = draft.explanation_update is not None
    await check_scene_inputs(db, project_id, draft, row.task_ids or {})
    runs = []
    suspended = storyboards.missing_continuity(row.scenes)
    # 暂停承接的任务仍持有临时输入，须在核对后再从当前进度中排除。
    task_ids = row.task_ids or {}
    selected = {scene.id for scene in draft.scenes if scene.selected} - suspended
    for key in suspended:
        if key in (row.task_ids or {}):
            draft.blocked_scenes[key] = '待核对承接，请补选前场或修改承接依据'
    tasks = {task.id: task for task in (await db.scalars(select(Task).where(
        Task.id.in_(task_ids.values())))).all()} if task_ids else {}
    inputs = (row.temporary_edits or {}).get('inputs', {})
    edited = set(inputs.get('descriptions', {})) | set(inputs.get('opinions', {}))
    for scene in draft.scenes:
        if scene.id not in task_ids or (scene.id not in selected and task_ids[scene.id] not in edited):
            continue
        scene_id, task_id = scene.id, task_ids[scene.id]
        task = tasks[task_id]
        _, history = storyboard_snapshot(task)
        previous_shots = []
        if storyboards.review_status(task) != 'passed' and (fallback := task.input_snapshot.get('chapter_fallback')):
            prior = await db.get(Task, fallback['task_id'])
            if prior and (task.input_snapshot.get('chapter_backfill') or storyboards.review_status(prior) == 'passed'):
                previous_shots = [(shot.get('visible_result') or {}).get('text') or shot['excerpt']
                                  for shot in prior.result['review_draft']['shots']]
        candidate = task.result if task.status == 'succeeded' else None
        production = {plan['id']: [segment.get('seconds') for segment in plan['segments']]
                      for plan in candidate.get('review_production', [])} if candidate else {}
        retime = {item['shot_id']: item['retime_seconds'] for item in (candidate or {}).get('production_conflicts', [])
                  if item.get('retime_seconds')}
        runs.append(SceneRun(
            retime_options={i: retime[shot['id']] for i, shot in enumerate(candidate['review_draft']['shots'], 1)
                            if shot['id'] in retime} if retime else {},
            **_task_evidence(task_id, task.input_snapshot), status=task.status, error=task.error_message,
            stage=task.stage if task.status == 'running' else None,
            cancel_requested=task.status == 'running' and task.cancel_requested_at is not None,
            previous_shots=previous_shots, history=history, question=history.pending_question, review_status=storyboards.review_status(task),
            production_alternatives=(candidate or {}).get('production_alternatives', {}),
            production_blocked=bool((candidate or {}).get('production_conflicts')),
            repair_impact=(candidate or {}).get('repair_impact'),
            backfill=(candidate or {}).get('backfill_decisions', []),
            candidate_revision=storyboards.candidate_revision(task) if candidate else None,
            issues=(candidate.get('review') or {}).get('issues', []) if candidate else [],
            descriptions=[(item.get('visible_result') or {}).get('text') or item['excerpt']
                          for item in candidate['review_draft']['shots']] if candidate else [],
            **_shot_changes(task, candidate),
            shot_participation=_shot_participation(task, (row.shot_corrections or {}).get(task.id)) if candidate else [],
            shot_timings=[storyboards.StoryboardShotTiming(
                estimated_seconds=item.get('estimated_seconds'), segment_seconds=production.get(item['id'], []),
            ) for item in candidate['review_draft']['shots']] if candidate else [],
            shots=[item['excerpt'] for item in candidate['review_draft']['shots']] if candidate else [],
        ))
    failure = row.delivery_request or {}
    if failure.get('blocked_task') and set(failure['task_ids']) == {task_ids.get(s.id) for s in draft.scenes if s.selected}:
        for run in runs:
            if run.task_id == failure['blocked_task']:
                run.review_status = 'blocked'
                run.error = failure['message']
    missing = {scene.id for scene in draft.scenes if scene.selected and (scene.id in suspended or scene.id not in task_ids)}
    if missing and draft.canvas_id:
        # 每场取最近一次成功候选供对照，不把迟到的旧结果恢复为可交付任务。
        identity = Task.input_snapshot['scene_id'].as_string()
        prior = await db.execute(select(identity, Task.id, Task.status, Task.result['review_draft']['shots']).where(
            Task.target_type == 'storyboard_draft', Task.target_id == draft.id, Task.status != 'cancelled', identity.in_(missing))
            .order_by(Task.created_at.desc(), Task.id.desc()))
        stale = {}
        for scene_id, task_id, status, shots in prior:
            stale.setdefault(scene_id, task_id)
            if status == 'succeeded' and shots and scene_id not in draft.comparison_shots:
                stale[scene_id] = task_id
                draft.comparison_shots[scene_id] = [(shot.get('visible_result') or {}).get('text') or shot['excerpt']
                                                     for shot in shots]
        draft.stale_scene_ids = list(stale)
        if stale:
            for task_id, snapshot in await db.execute(select(Task.id, Task.input_snapshot).where(Task.id.in_(stale.values()))):
                evidence = storyboards.SceneTaskEvidence(**_task_evidence(task_id, snapshot))
                draft.comparison_evidence[evidence.scene_id] = evidence
    draft.runs = runs
    if row.temporary_edits:
        saved = storyboards.TemporaryInputs.model_validate(storyboards.without_legacy_choices(row.temporary_edits['inputs']))
        draft.temporary_edits = storyboards.applicable_inputs(draft, saved, row.temporary_edits['tasks'])
        # 未勾选的场次仍保留原任务，暂存内容也应随任务保留，但不计入当前进度。
        draft.unselected_edits = {key: shots for key, shots in draft.unapplied_edits().items() if key not in selected}
        draft.runs = [run for run in runs if run.scene_id in selected]
        for scene in draft.scenes:
            if scene.id not in selected and scene.id in task_ids:
                task_id = task_ids[scene.id]
                for source in (draft.temporary_edits, saved):
                    source.descriptions.pop(task_id, None)
                    source.opinions.pop(task_id, None)
        draft.outdated_edits = draft.temporary_edits != saved
    return draft


async def save_temporary_edits(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                               body: storyboards.TemporarySave) -> storyboards.TemporaryInputs:
    """独立校验临时编辑版本，保存不改变业务修订或启动任务。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage != 'configure' or row.revision != body.revision:
        raise HTTPException(409, '草稿已变化，请核对后再保存临时编辑')
    draft = await progress(db, row, project_id)
    version = draft.temporary_edits.version if draft.temporary_edits else 0
    saved = body.inputs.model_copy(update={'version': body.inputs.version + 1})
    if saved == draft.temporary_edits:
        return saved
    if body.inputs.version != version or storyboards.applicable_inputs(draft, body.inputs, row.task_ids or {}) != body.inputs:
        raise HTTPException(409, '临时编辑或候选已变化，请核对后再保存')
    stored = saved.model_dump(mode='json')
    for scene_id in draft.unselected_edits:
        task_id = row.task_ids[scene_id]
        for kind in ('opinions', 'descriptions'):
            previous = row.temporary_edits['inputs'][kind]
            if task_id in previous:
                stored[kind][task_id] = previous[task_id]
    row.temporary_edits = {'inputs': stored, 'tasks': dict(row.task_ids or {})}
    row.record_action()
    return saved


async def _grouping_sources(db, draft, context):
    """仅固定本次受理的归属与可核实的同一组证据，人工决定优先。"""
    if not context.objects:
        return []
    report = await db.scalar(select(Task.result).where(
        Task.target_type == 'storyboard_organization', Task.target_id == draft.id,
        Task.status == 'succeeded').order_by(Task.finished_at.desc(), Task.id.desc()).limit(1))
    entries = {entry['id']: entry for entry in (report or {}).get('report', {}).get('entries', [])}
    sources = []
    for item in context.objects:
        story = item.story_id or item.id
        manual = bool(item.manual_scene_id or item.id in context.manual_memberships)
        entry = entries.get(item.id, {})
        evidence = ''
        if not manual and entry.get('story') == story and entry.get('appearance') == item.appearance_id:
            evidence = entry.get('evidence', '')
        sources.append(dict(id=item.id, name=item.name, story_id=story, appearance_id=item.appearance_id,
                            story_name=draft.story_names.get(story), manual=manual, evidence=evidence,
                            excerpt=item.excerpt, span=item.span.model_dump() if item.span else None))
    return sources


async def _generation_model(db):
    """同次批量授权的立即和等待场次共用一个固定模型。"""
    model = await get_model_by_category(db, ModelCategoryKey.text)
    provider = await db.get(Provider, model.provider_id)
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    return freeze_model_execution(model, provider, config)


async def _planning_clues(db, project_id, draft):
    """仅复用当前草稿同版已成功的补分析，不为规划额外调用模型。"""
    if inputs := storyboard_objects.clue_input(draft):
        key = sha256(inputs.model_dump_json().encode()).hexdigest()
        current = await storyboard_objects.current_clue_task(db, project_id, draft, key)
        if current and current.status == 'succeeded':
            return (await db.get(Task, current.id)).result['clues']
    return []


async def submit_scene(db: AsyncSession, draft: DraftRead, scene: DraftScene, canvas: CanvasRead,
                       continuity: SceneContinuity | None = None, *, revision: dict | None = None,
                       authorization: dict | None = None, model_basis: ModelExecutionBasis | None = None, clues=None) -> Task:
    """以当前场次为出镜范围，相关前场仅作连续性依据。"""
    model_basis = model_basis or await _generation_model(db)
    context = draft.contexts.get(scene.id, SceneContext())
    explanations = scene_explanations(draft, scene)
    args = {
        'scene_number': draft.scenes.index(scene) + 1 if len(draft.scenes) > 1 else None,
        'mode': 'complete', 'script_text': draft.raw_text[scene.span.start:scene.span.end],
        'source_version': draft.source_version, 'source_start': scene.span.start, 'source_explanations': explanations,
        'model_aware_production': True, **await execution_inputs(db, canvas.project_id, draft, scene, context),
    }
    if scene.shooting_strategy == 'original':
        args['original_shots'] = draft.original_shots[scene.id]
        if not args['original_shots']:
            raise HTTPException(422, '原稿镜号已变化，请重新选择拍摄策略')
    if authorization:
        args['shooting_notes'] = authorization['shooting_notes']
        args['source_explanations'] = authorization['source_explanations']
        args.update(authorization['planning'])
    else:
        if clues is None:
            clues = await _planning_clues(db, canvas.project_id, draft)
        args.update(storyboard_context.scene_planning(draft, scene, context, clues))
    if revision and revision.get('chapter_reordered'):
        args['allow_shot_reorder'] = True
    if continuity:
        args['continuity'] = continuity.model_dump(mode='json')
    design = storyboard_design_inputs(args)
    previous = next((item.title for item in draft.scenes if continuity and item.id == continuity.scene_id), None)
    files = sorted({obj['image_file_id'] for obj in args['objects'] if obj.get('image_file_id')})
    for file_id in files:
        await upsert_file_usage(db, file_id=file_id, project_id=canvas.project_id,
            chapter_id=canvas.document.fixed_source.chapter_id, usage_kind='canvas_storyboard_source',
            source_ref=f'{canvas.id}:{file_id}')
    # 草稿锁内按同一发起人和预建画布找回操作，延迟启动或替换场次也不重置累计。
    root = await db.scalar(select(Task.input_snapshot['operation_root'].as_string()).where(
        Task.kind == STORYBOARD_KIND, Task.target_type == 'storyboard_draft', Task.target_id == draft.id,
        Task.project_id == canvas.project_id, Task.initiator_user_id == request_initiator(db),
        Task.input_snapshot['canvas_id'].as_string() == canvas.id,
        Task.input_snapshot['operation_root'].as_string().is_not(None)).limit(1))
    if authorization and root:
        # 前场可能刚好用完额度。锁内读取已结算与在途占用，实际请求仍由共享执行层预占。
        operation = await db.get(Task, root, with_for_update=True, populate_existing=True)
        if not operation:
            raise HTTPException(409, '分镜操作已失效')
        state = operation.execution_state or {}
        usage = dict(state.get('operation_usage', {}), seconds=sum(state.get('operation_seconds', {}).values()))
        if any(usage.get(key, 0) >= OPERATION_LIMITS[key] for key in ('requests', 'seconds', 'input', 'output')):
            raise HTTPException(409, '分镜操作额度已用尽')
    return await TaskService(db).submit(
        inputs=[('prepared-reference', index, file_id) for index, file_id in enumerate(files)],
        kind=STORYBOARD_KIND, title=f'生成分镜 · {scene.title}', target_type='storyboard_draft',
        target_id=draft.id, project_id=canvas.project_id, provider_id=model_basis.provider_id,
        snapshot={**(revision or {}), 'operation_root': root, 'canvas_id': canvas.id, 'chapter_id': canvas.document.fixed_source.chapter_id,
                  'scene_id': scene.id, 'scene_context': context.model_dump(mode='json'),
                  'object_order': str(time_ns()), 'task_public_metadata': {'draft_id': draft.id},
                  'grouping_sources': await _grouping_sources(db, draft, context),
                  'description_ids': [item['id'] for item in design['objects'] if 'description' in item],
                  'prepared_reference_ids': design.get('prepared_reference_ids'), 'predecessor_title': previous,
                  'storyboard_request': {'interactive': True},
                  'interactive_initial_revision': canvas.revision, 'run_args': args,
                  'model_id': model_basis.model_id, 'model_name': model_basis.model_name, 'provider_key': model_basis.provider_key,
                  'model_execution_basis': model_basis.model_dump(mode='json')})


class StopGeneration(Contract):
    """单场取消携带任务身份，停止后续只收回本人的等待授权。"""

    revision: int
    task_id: Identity | None


async def stop(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID, body: StopGeneration) -> DraftRead:
    """按草稿、任务顺序加锁。已有任务即使仍在排队也必须单独取消。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.revision != body.revision or row.stage != 'configure':
        raise HTTPException(409, '请核对当前场次划分')
    tasks = row.task_ids or {}
    service = TaskService(db)
    if body.task_id:
        if body.task_id not in tasks.values():
            raise HTTPException(409, '请核对当前场次任务')
        await service.request_cancel(body.task_id)
    else:
        owners = row.receipt_initiators or {}
        user = request_initiator(db)
        waiting = row.waiting_by_scene
        if not waiting:
            return await progress(db, row, project_id)
        remaining = {
            scene_id: snapshot for scene_id, snapshot in waiting.items()
            if not user or owners.get(f"waiting:{scene_id}") != user
        }
        if len(remaining) == len(waiting):
            raise HTTPException(409, '当前等待授权不属于该用户')
        row.waiting_authorizations = remaining
        # 同一前场重新授权后，撤回前的承接确认仍须失效。
        row.revision += 1
    row.record_action()
    await db.flush()
    return await progress(db, row, project_id)


async def generate(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                   body: GenerationRequest) -> DraftRead:
    """任务受理和预建目标共用一次事务，重复提交只返回已有进度。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if body.request_id:
        fingerprint = sha256(body.model_dump_json().encode()).hexdigest()
        # 等待前场可以只有授权而没有任务，同一提交也不能在别的方案再次受理。
        other = await db.scalar(select(StoryboardDraft.id).join(Chapter).where(
            Chapter.project_id == project_id, StoryboardDraft.id != row.id,
            StoryboardDraft.authorization_receipts[body.request_id.hex].as_string().is_not(None)).limit(1))
        if other:
            raise HTTPException(409, '该请求已用于另一份分镜草稿')
        receipt = (row.authorization_receipts or {}).get(body.request_id.hex)
        if receipt:
            verify_receipt(db, row, body.request_id.hex)
            if receipt != fingerprint:
                raise HTTPException(409, '该请求已用于另一组生成参数')
            return await progress(db, row, project_id)
        # 受理回执与任务同事务落库。迟到的原请求不能启动之后才补齐的场次。
        prior = await db.scalar(select(Task).where(
            Task.project_id == project_id, Task.target_type == 'storyboard_draft',
            Task.input_snapshot['chapter_request']['request_id'].as_string() == str(body.request_id)).limit(1))
        if prior:
            require_task_initiator(db, prior)
            if prior.target_id != row.id or prior.input_snapshot['chapter_request'] != body.model_dump(mode='json'):
                raise HTTPException(409, '该请求已用于另一组生成参数')
            return await progress(db, row, project_id)
    if row.revision != body.revision or row.stage != 'configure':
        raise HTTPException(409, '请核对当前场次划分')
    draft = read_draft(row)
    selected = [scene for scene in draft.scenes if scene.selected and (not body.scene_id or body.scene_id == scene.id)]
    if body.scene_ids:
        if body.scene_id or not set(body.scene_ids).issubset(scene.id for scene in selected):
            raise HTTPException(422, '本次生成范围不属于当前勾选场次')
        selected = [scene for scene in selected if scene.id in body.scene_ids]
    if not selected:
        raise HTTPException(422, '请至少选择一个场次')
    # 无任务的等待也属于个人授权。换窗口或换请求号都不能接管原决定。
    for scene in selected:
        if scene.id in row.waiting_by_scene:
            verify_receipt(db, row, f"waiting:{scene.id}")
    tasks = dict(row.task_ids or {})
    link = body.continuity
    if link and (not body.scene_id or body.retry_task_id or selected[0].predecessor_id != link.scene_id):
        raise HTTPException(409, '承接场次已变化')
    if body.confirm_continuity and (not link or not link.task_id or body.scene_id not in row.waiting_by_scene):
        raise HTTPException(409, '等待授权已变化，请重新核对')
    retry_revision = None
    if body.retry_task_id:
        # 以失败任务身份区分本次重试与重放，迟到的请求不得重试下一次失败。
        if not body.scene_id or body.scene_id not in tasks:
            raise HTTPException(409, '请指定需要重试的场次任务')
        if tasks[body.scene_id] != body.retry_task_id:
            return await progress(db, row, project_id)
        previous = await db.get(Task, body.retry_task_id)
        if not previous or previous.status not in ('failed', 'cancelled'):
            raise HTTPException(409, '只能重试失败或已取消的场次')
        previous_link = previous.input_snapshot['run_args'].get('continuity')
        if previous_link and previous_link.get('task_id'):
            link = SceneContinuity.model_validate(previous_link)
        del tasks[body.scene_id]
    pending = [scene for scene in selected if scene.id not in tasks]
    selected_ids = {scene.id for scene in draft.scenes if scene.selected}
    if link and link.scene_id in selected_ids:
        prior_id = tasks.get(link.scene_id)
        upstream = await db.get(Task, prior_id) if prior_id else None
        if not link.task_id or (prior_id != link.task_id and not (
                body.retry_task_id and upstream and link.task_id in (upstream.result or {}).get('equivalent_endings', []))):
            raise HTTPException(409, '前场任务已变化')
        if not upstream or storyboards.review_status(upstream) != 'passed':
            raise HTTPException(409, '请先完成前场分镜')
        if body.confirm_continuity:
            shots = upstream.result['review_draft']['shots']
            ending = (shots[-1].get('visible_result') or {}).get('text') or shots[-1]['excerpt']
            if selected[0].continuity_text or link.text != ending:
                raise HTTPException(409, '前场状态已变化，请重新核对')
            if body.request_id:
                record_initiator(db, row, body.request_id.hex)
                row.authorization_receipts = {**(row.authorization_receipts or {}), body.request_id.hex: fingerprint}
            await start_waiting(db, project_id, row, confirmed_scene=body.scene_id, confirmed_text=ending)
            return await progress(db, row, project_id)
    elif link and link.task_id:
        raise HTTPException(409, '前场已不在生成范围')
    if pending:
        if body.continuity and pending[0].continuity_text != link.text:
            # 手动改写只为本场重新授权，依赖后场不能沿用原等待。
            scene = pending[0]
            scene.continuity_text = link.text
            invalidate_runs(row, draft.scenes, {scene.id})
            tasks = dict(row.task_ids)
            row.scenes = [{**item, 'continuity_text': link.text} if item['id'] == scene.id else item for item in row.scenes]
            row.revision += 1
        await check_scene_inputs(db, project_id, draft, tasks)
        ready = [scene for scene in pending if scene.id not in draft.blocked_scenes]
        if not ready:
            scene = pending[0]
            raise HTTPException(422, f'「{scene.title}」{draft.blocked_scenes[scene.id]}')
        waiting = set(row.waiting_by_scene)
        if not link:
            if not body.scene_id:
                waiting.update(scene.id for scene in ready if scene.predecessor_id in selected_ids)
            ready = [scene for scene in ready if scene.predecessor_id not in selected_ids]
        model_basis = await _generation_model(db) if waiting != set(row.waiting_by_scene) else None
        # 仅授权等待前场时不会立即入队，也需在保存授权前核对工具能力。
        if not ready and model_basis:
            await require_storyboard_tools(db, model_basis.model_id)
        if waiting != set(row.waiting_by_scene) and body.request_id:
            record_initiator(db, row, body.request_id.hex)
            row.authorization_receipts = {**(row.authorization_receipts or {}), body.request_id.hex: fingerprint}
        target = await generation_target(db, project_id, chapter_id, row, draft) if ready else None
        if body.request_id:
            retry_revision = {**(retry_revision or {}), 'chapter_request': body.model_dump(mode='json')}
        clues = [] if body.retry_task_id else await _planning_clues(db, project_id, draft)
        for scene in ready:
            basis = link
            if scene.predecessor_id and not basis:
                basis = SceneContinuity(scene_id=scene.predecessor_id, text=scene.continuity_text)
            if body.retry_task_id:
                # 当前草稿仍指向该任务，沿用已授权快照及检查点，保留已答复的取舍。
                task, _ = await TaskService(db).retry(previous.id, request_id=previous.id, reject_active=False)
                checkpoint = {key: value for key, value in (previous.result or {}).items()
                               if key not in ('stop_reason', 'request_limit', 'seconds_limit', 'pending_request')}
                if not (checkpoint.get('storyboard_structure') or {}).get('draft'):
                    checkpoint.pop('storyboard_structure', None)
                state = previous.storyboard_interaction or {}
                if (checkpoint.get('repair_details') or {}).get('status') == 'attempted':
                    # 局部动作未核验前保存的是原稿，明确追加后只重开这次未完成的处理。
                    checkpoint['review'] = checkpoint.pop('review_repair')['report']
                    checkpoint.pop('repair_details')
                    if task.input_snapshot['budget_extension'] and (repair := state.get('repair')):
                        # 进入局部修正即登记范围。额度耗尽时只释放这次尚未完成的范围。
                        attempted = [scope for scope in repair.get('attempted_scopes', []) if scope != repair['scope']]
                        state = {**state, 'repair': {**repair, 'attempted_scopes': attempted}}
                if document := checkpoint.get('document'):
                    checkpoint['document'] = {**document, 'storyboard': {**document['storyboard'], 'task_id': task.id}}
                TaskService.restore_storyboard_retry(task, body.model_dump(mode='json'), checkpoint, state)
            else:
                task = await submit_scene(db, draft, scene, target, basis, revision=retry_revision,
                                          model_basis=model_basis, clues=clues)
            storyboard_corrections.carry(row, task, task.input_snapshot)
            tasks[scene.id] = task.id
            waiting.discard(scene.id)
        previous = row.waiting_by_scene
        for scene_id in waiting.difference(previous):
            record_initiator(db, row, f"waiting:{scene_id}")
        row.waiting_authorizations = {scene.id: previous.get(scene.id) or _authorization(draft, scene, model_basis, clues)
                                      for scene in draft.scenes if scene.id in waiting}
        row.record_action()
        row.task_ids = tasks
        await db.flush()
        if row.waiting_authorizations:
            await start_waiting(db, project_id, row)
    return await progress(db, row, project_id)


def _ending(scene, prior):
    """只承接已核实的手工说明或末镜有原文出处的唯一事实，创作取舍留给用户。"""
    result = prior.result or {}
    if storyboards.review_status(prior) != 'passed':
        return None
    if scene.continuity_text:
        return scene.continuity_text
    shots = (result.get('review_draft') or {}).get('shots') or []
    if not shots:
        return None
    final = shots[-1]
    visible = final.get('visible_result') or {}
    if final.get('condition_ids') or visible.get('state') in ('proposal', 'undecided'):
        return None
    segments = [plan['segments'][-1] for plan in result.get('review_production', [])
                if plan['id'] == final['id'] and plan['segments']]
    if len(segments) == 1 and (state := segments[0].get('end_state')):
        description = '，'.join(state[key] for key in ('position', 'facing', 'held_objects', 'motion', 'sound'))
        return description if len(description) <= 2000 else None
    text = visible.get('text', '').strip()
    source = prior.input_snapshot['run_args']['script_text']
    fact = visible.get('state') == 'fact' and text == visible.get('excerpt')
    return text if fact and 0 < len(text) <= 2000 and text in final['excerpt'] and source.count(text) == 1 else None


def _authorization(draft, scene, model_basis, clues):
    """固定实际解释快照，启动时只允许不改变有效输入的出处或范围修订。"""
    context = draft.contexts.get(scene.id, SceneContext())
    return {'basis': _dependent_basis(draft, scene), 'model_execution_basis': model_basis.model_dump(mode='json'),
            'shooting_notes': storyboard_context.execution_notes(draft, scene, context),
            'source_explanations': scene_explanations(draft, scene),
            'planning': storyboard_context.scene_planning(draft, scene, context, clues)}


async def start_waiting(db, project_id, row, *, confirmed_scene=None, confirmed_text=None):
    """调用者已锁定草稿。只处理尚获授权且前场仍为当前结果的依赖。"""
    if row.stage != 'configure' or not row.waiting_authorizations:
        return
    draft = read_draft(row)
    tasks = dict(row.task_ids or {})
    await check_scene_inputs(db, project_id, draft, tasks)
    selected = {scene.id for scene in draft.scenes if scene.selected}
    authorized = row.waiting_by_scene
    waiting = {}
    admitted_models = {}
    suspended = storyboards.missing_continuity(row.scenes)
    for scene in draft.scenes:
        if scene.id not in authorized or scene.id in tasks or not scene.selected:
            continue
        if scene.id in suspended or scene.predecessor_id not in selected or scene.id in draft.blocked_scenes:
            continue
        snapshot = authorized[scene.id]
        if snapshot['basis'] != _dependent_basis(draft, scene) or not snapshot.get('model_execution_basis'):
            continue
        # 其他人的前场交付或编辑只能保留等待，不得借其会话受理。
        owner = (row.receipt_initiators or {}).get(f"waiting:{scene.id}")
        if not owner:
            continue
        if owner != request_initiator(db):
            waiting[scene.id] = snapshot
            continue
        # 同一次检查按完整执行依据复核，已失效的接入也不能留给更远的后场。
        basis = ModelExecutionBasis.model_validate(snapshot['model_execution_basis'])
        key = basis.model_dump_json()
        if key not in admitted_models:
            try:
                await resolve_chapter_model(db, basis)
                admitted_models[key] = True
            except ChapterModelChanged:
                admitted_models[key] = False
        if not admitted_models[key]:
            continue
        previous = tasks.get(scene.predecessor_id)
        prior = await db.get(Task, previous) if previous else None
        text = confirmed_text if scene.id == confirmed_scene else _ending(scene, prior) if prior else None
        if not text:
            waiting[scene.id] = snapshot
            continue
        link = SceneContinuity(scene_id=scene.predecessor_id, task_id=previous, text=text)
        try:
            async with db.begin_nested():
                target = await generation_target(db, project_id, row.chapter_id, row, draft)
                task = await submit_scene(db, draft, scene, target, link, authorization=snapshot, model_basis=basis)
        except HTTPException:
            # 执行期间依据失效不得把上游的成功结果回滚，也不得自动重试。
            continue
        tasks[scene.id] = task.id
    row.task_ids = tasks
    row.waiting_authorizations = waiting
    await db.flush()


async def _production_alternatives(db, task, result):
    """只列出能够按原镜头直接制作的其他模型。实际生成视频另行授权。"""
    args = task.input_snapshot['run_args']
    prior = SceneStoryboard.model_validate(result['review_draft'])
    options = await list_canvas_model_options(db, category=ModelCategoryKey.video, purpose=None,
                                               q='', cursor=None, page_size=12, video_planning=True)
    models = {}
    for option in options.items:
        if option.id != args.get('production_model_id') and not option.disabled:
            detail = await get_video_planning_option(db, option.id, selecting=True)
            if detail.capability and StoryboardProductionPlanner.supports_original_shots(detail.capability, prior, args):
                models[option.id] = option.name
    return models


def _ending_basis(task, overrides):
    """仅比较末镜承接内容及其实际使用的成员，不比较中段和生成的卡片 ID。"""
    shots = (task.result.get('review_draft') or {}).get('shots')
    if not shots or not task.result.get('document'):
        return None
    final = shots[-1]
    segments = next((plan['segments'] for plan in task.result.get('review_production', [])
                     if plan['id'] == final['id']), [])
    end = segments[-1].get('end_state') if segments else None
    participation = _shot_participation(task, overrides)[-1]
    members = {obj['id']: obj for obj in task.input_snapshot['scene_context']['objects']}
    for missed in task.result['review_draft'].get('missed_objects', []):
        members.setdefault(missed['id'], missed)
    # 未确认补漏成员在每份画布中会生成新的卡片标识，按审查稿语义标识比较。
    choices = (overrides or {}).get(final['id'], {})
    used = {choices.get(key, key) for key in final['object_ids']}
    references = set()
    if participation.segments:
        last = participation.segments[-1]
        used.update(key for key in last.object_ids if key in members)
        references.update(last.reference_object_ids)
    if not (used | references).issubset(members):
        return None
    return (final['excerpt'], final.get('visible_result'), final.get('condition_ids'), end,
            references, {key: members[key] for key in used | references})


def _record_impact(row, task, unchanged):
    """草稿锁内先核实承接，再让仍有效的等待授权进入调度。"""
    scene_id = task.input_snapshot['scene_id']
    draft = read_draft(row)
    affected = {scene_id}
    for scene in draft.scenes:
        if scene.predecessor_id in affected:
            affected.add(scene.id)
    affected.remove(scene_id)
    dependent = [scene.title for scene in draft.scenes if scene.id in affected
                 and (scene.id in row.task_ids or scene.id in row.waiting_by_scene)]
    if not dependent:
        return
    if not unchanged:
        invalidate_runs(row, draft.scenes, affected)
    task.result = {**task.result, 'repair_impact': {'unchanged': unchanged, 'scenes': dependent}}


async def _check_repair(db, row, task):
    source = task.input_snapshot.get('chapter_revision_from')
    if not source or not task.input_snapshot.get('chapter_candidate'):
        return
    previous = await db.get(Task, source)
    overrides = row.shot_corrections or {}
    before = _ending_basis(previous, overrides.get(source)) if previous else None
    unchanged = before is not None and before == _ending_basis(task, overrides.get(task.id))
    if unchanged:
        task.result = {**task.result, 'equivalent_endings': [source, *previous.result.get('equivalent_endings', [])]}
    _record_impact(row, task, unchanged)


async def lock_analysis_basis(db: AsyncSession, task: Task) -> StoryboardDraft:
    """每次外发与交付均先锁草稿，依据仅跟随显式换版，不随正式章编辑漂移。"""
    from app.services.llm.task_dispatch import DispatchDenied

    meta = task.input_snapshot['task_public_metadata']
    draft = await lock_draft(db, task.project_id, meta['chapter_id'], UUID(meta['draft_id']))

    # 仅重命名不会改变分析修订。同步理解或退回重划后旧结果不能覆盖人工选择。
    inputs = task.input_snapshot['agent_input']
    explanations = [item.model_dump(mode='json') for item in read_draft(draft).current_explanations]
    basis = (draft.raw_text, draft.adopted_understanding or {}, explanations)
    if (draft.stage not in ('division', 'configure') or draft.analysis_revision != meta['revision']
            or task.target_id != f'{draft.id}:{draft.analysis_revision}'
            or basis != (inputs['script_text'], inputs['understanding'], inputs['source_explanations'])):
        raise DispatchDenied('task_basis_changed', '划分依据已变化，请重新核对')
    return draft


async def finish_analysis(db: AsyncSession, task: Task, result: dict) -> None:
    """沿用草稿、任务锁顺序，补分析只随本修订成功交付，不随取消或失败清算写入。"""
    draft = await lock_analysis_basis(db, task)

    async def publish(_session, current):
        analysis = (current.execution_state or {}).get('analysis') or {}
        if 'completed' in analysis:
            draft.adopted_understanding = analysis['completed']

    await TaskService(db).finish(task.id, result=result, deliver=publish)


async def finish_draft_task(db, task, result):
    """完成与撤权都按草稿、任务的顺序加锁，取消或旧任务不触发后场。"""
    if result.get('production_conflicts'):
        result['production_alternatives'] = await _production_alternatives(db, task, result)
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(StoryboardDraft).where(StoryboardDraft.id == task.target_id)
                         .values(updated_at=StoryboardDraft.updated_at))
    row = await db.get(StoryboardDraft, task.target_id, with_for_update=True)

    published = False

    async def publish(session, current):
        nonlocal published
        if not row or row.stage != 'configure' or current.id != (row.task_ids or {}).get(current.input_snapshot['scene_id']):
            return
        published = True
        if decisions := current.input_snapshot.get('chapter_backfill'):
            result['backfill_decisions'] = decisions
        elif (result.get('review_draft') or {}).get('missed_objects'):
            from app.services.chapters.storyboard_backfill import backfill
            await backfill(session, row, current, result)

    finished = await TaskService(db).finish(task.id, result=result, deliver=publish)
    if published:
        await _check_repair(db, row, finished)
        await start_waiting(db, task.project_id, row)


async def generation_target(db: AsyncSession, project_id: str, chapter_id: str, row: StoryboardDraft,
                            draft: DraftRead) -> CanvasRead:
    """前一场已经受理时必须沿用同一张未交付画布。"""
    if row.canvas_id:
        canvas = await db.get(GenerationCanvas, row.canvas_id)
        if not canvas or canvas.kind != 'creating' or canvas.project_id != project_id:
            raise HTTPException(409, '目标画布已变化')
        target = CanvasRead(id=canvas.id, project_id=project_id, revision=canvas.revision, document=canvas.document)
        source = target.document.fixed_source
        if source.chapter_version != draft.source_version:
            # 仅对尚未交付的预建目标更新固定卡，保持目标与卡片身份不变。
            basis = CreativeBasisCard(id=source.card_id, text=row.raw_text, selection_start=0,
                                      selection_end=len(row.raw_text), source_locator=f'{row.name} · {draft.source_version[:8]}')
            target.document.cards = [basis]
            source.chapter_version = draft.source_version
            canvas.document = target.document.model_dump(mode='json')
        return target
    basis = CreativeBasisCard(id=uuid4().hex, text=row.raw_text, selection_start=0,
                              selection_end=len(row.raw_text), source_locator=f'{row.name} · {draft.source_version[:8]}')
    fixed = CanvasFixedSource(card_id=basis.id, chapter_id=chapter_id,
                              chapter_version=draft.source_version, whole_chapter=True)
    canvas = await CanvasStore(db, project_id).create(row.name, scene=SceneCanvasSeed(None, basis, fixed))
    canvas.kind = 'creating'
    row.canvas_id = canvas.id
    return CanvasRead(id=canvas.id, project_id=project_id, revision=canvas.revision, document=canvas.document)


def _consume_input(row: StoryboardDraft, task_id: str, shot: int | None = None) -> None:
    """主动答复或采用描述后只移除已处理的输入，其他旧候选仍提示核对。"""
    if not row.temporary_edits:
        return
    inputs = storyboards.TemporaryInputs.model_validate(storyboards.without_legacy_choices(row.temporary_edits['inputs']))
    if shot is None:
        if inputs.opinions.pop(task_id, None) is None:
            return
    else:
        edits = inputs.descriptions.get(task_id)
        if not edits or edits.pop(str(shot), None) is None:
            return
        if not edits:
            del inputs.descriptions[task_id]
    inputs.version += 1
    row.temporary_edits = {**row.temporary_edits, 'inputs': inputs.model_dump(mode='json')}


def active_candidate(row, task_id):
    """暂时移出范围或缺少承接的候选不接受新决定。"""
    missing = storyboards.missing_continuity(row.scenes)
    return any(scene.get('selected', True) and scene['id'] not in missing
               and (row.task_ids or {}).get(scene['id']) == task_id for scene in row.scenes)


async def answer(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                 task_id: str, body: StoryboardAnswer) -> DraftRead:
    """只有当前草稿正在采用的任务可以继续处理答复。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage != 'configure' or not active_candidate(row, task_id):
        raise HTTPException(409, '问题已变化，请刷新后继续')
    _, accepted = await TaskService(db).answer_storyboard_question(task_id, body, current_scene=True)
    if accepted:
        row.record_action()
        _consume_input(row, task_id)
    return await progress(db, row, project_id)


async def confirm_review(db, project_id, chapter_id, draft_id, task_id, candidate):
    """在草稿锁内一次确认本场本修订，其他候选保持不变。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage != 'configure' or not active_candidate(row, task_id):
        raise HTTPException(409, '请刷新后核对当前候选')
    task = await db.get(Task, task_id, with_for_update=True)
    if (not task or task.target_id != row.id or storyboards.candidate_revision(task) != candidate
            or storyboards.review_status(task) not in ('passed', 'pending')):
        raise HTTPException(409, '核对依据已变化或仍有结构错误')
    if storyboards.review_status(task) == 'pending':
        task.result = {**task.result, 'confirmed_candidate': candidate}
        row.record_action()
        await db.flush()
        await start_waiting(db, project_id, row)
    return await progress(db, row, project_id)


class CandidateRevision(Contract):
    """修改指定候选，镜头序号按核对时所见的顺序从 1 开始。"""

    revision: int
    task_id: Identity
    number: int = Field(default=1, ge=1, le=30)
    action: Literal['describe', 'split', 'merge', 'reorder', 'scene', 'restore', 'appearance', 'backfill',
                    'design_only', 'retime', 'change_model']
    video_model_id: Identity | None = None
    missed_id: Identity | None = None
    backfill_choice: Literal['confirm', 'reject', 'repair'] | None = None
    shot_id: Identity | None = None
    source_object_id: Identity | None = None
    target_object_id: Identity | None = None
    description: Text | None = Field(default=None, max_length=4000)
    split_at: int | None = Field(default=None, ge=1, lt=4000)


def _revision_inputs(task: Task, body: CandidateRevision) -> dict:
    """只从服务端已核对的镜头生成变更指令，客户端不能替换引用或原文。"""
    if body.action == 'scene':
        if body.description or body.split_at:
            raise HTTPException(422, '整场重做不能附带镜头修订')
        return {'chapter_revision_from': task.id}
    args = task.input_snapshot['run_args']
    if args.get('original_shots') and body.action in ('split', 'merge', 'reorder'):
        raise HTTPException(422, '改变原稿镜头结构前，请将本场切换为重新设计')
    prior = SceneStoryboard.model_validate(task.result['review_draft'])
    index = body.number - 1
    if index >= len(prior.shots):
        raise HTTPException(422, '镜头序号超出当前候选')
    shot = prior.shots[index]
    revision = {'chapter_revision_from': task.id, 'review_exact_plan': True}
    if (body.action == 'describe') != bool(body.description) or (body.action == 'split') != bool(body.split_at):
        raise HTTPException(422, '请核对修改范围及输入')
    descriptions = dict(task.input_snapshot.get('chapter_descriptions', {}))
    try:
        if body.action in ('design_only', 'change_model'):
            if not task.result.get('production_conflicts'):
                raise HTTPException(409, '请重新核对制作条件')
        elif body.action == 'retime':
            seconds = next((row.get('retime_seconds') for row in task.result.get('production_conflicts', [])
                            if row['shot_id'] == shot.id), None)
            if not seconds:
                raise HTTPException(409, '当前镜头没有可用的时长调整方案')
            shot.estimated_seconds = seconds
            shot.estimated_duration.text = f'{seconds} 秒'
            shot.estimated_duration.reason = '用户确认按自然接点调整时长'
        elif body.action == 'describe':
            shot.visible_result = StoryboardField(state='proposal', text=body.description, excerpt=shot.excerpt)
            descriptions[shot.id] = body.description
            if len(prior.shots) > 1:
                neighbors = prior.shots[max(0, index - 1):index + 2]
                revision['chapter_recheck'] = {'report': task.result['review'], 'changed_shot_ids': [shot.id],
                                               'recheck_shot_ids': [item.id for item in neighbors]}
            validate_storyboard(prior, args)
        else:
            ids = [shot.id]
            parts = []
            if body.action == 'split':
                parts = [shot.excerpt[:body.split_at], shot.excerpt[body.split_at:]]
            else:
                if index + 1 >= len(prior.shots):
                    raise ValueError('请选择相邻镜头')
                following = prior.shots[index + 1]
                ids.append(following.id)
                if body.action == 'reorder':
                    ids.reverse()
                else:
                    start = args['script_text'].index(shot.excerpt)
                    end = args['script_text'].index(following.excerpt) + len(following.excerpt)
                    if start >= end or any(item.excerpt in args['script_text'][start:end]
                                           for item in prior.shots if item.id not in ids):
                        raise ValueError('请先恢复原文顺序再合镜')
                    parts = [args['script_text'][start:end]]
            proposal = StoryboardChangeProposal(kind=body.action, shot_ids=ids, excerpts=parts)
            proposal.describe(task.result['review_draft']['shots'], args)
            revision['chapter_change'] = proposal.model_dump(mode='json')
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {**revision, 'chapter_candidate': prior.model_dump(mode='json'),
            'chapter_descriptions': descriptions, 'chapter_reordered': bool(
                args.get('allow_shot_reorder') or body.action == 'reorder')}


def _dependent_basis(draft, scene):
    """只核对影响后场候选的输入，排除改名、序号及未采用的提取结果。"""
    context = draft.contexts.get(scene.id, SceneContext())
    basis = [draft.source_version, scene.model_dump(exclude={'title', 'selected', 'continuity_source', 'continuity_reason'}),
             context.model_dump(include={'model_id', 'note', 'objects'}, mode='json'),
             storyboard_context.note_basis(draft.shooting_notes, scene, context.objects),
             sorted({(note['excerpt'], note['text'].strip()) for note in scene_explanations(draft, scene)})]
    appearances = {item.id: description for item in context.objects
                   if (description := draft.appearances.get(item.story_id or item.id, {}).get(
                       item.appearance_id, {}).get('description'))}
    if appearances:
        basis.append(appearances)
    return sha256(dumps(basis, sort_keys=True).encode()).hexdigest()


async def restore_candidate(db, row, task, project_id):
    """只允许恢复当前重做任务原先采用的候选，改稿已撤下的任务无法抵达这里。"""
    fallback = task.input_snapshot.get('chapter_fallback')
    if not fallback or task.status not in ('failed', 'cancelled'):
        raise HTTPException(409, '本次重做不能沿用原候选')
    original = await db.get(Task, fallback['task_id'])
    if (not original or original.target_id != row.id or
            not task.input_snapshot.get('chapter_backfill') and storyboards.review_status(original) != 'passed'):
        raise HTTPException(409, '原候选已失效')
    scene_id = task.input_snapshot['scene_id']
    tasks = dict(row.task_ids)
    tasks[scene_id] = original.id
    draft = read_draft(row)
    restored = {scene_id}
    for scene in draft.scenes:
        prior = fallback['dependents'].get(scene.id)
        if not prior or scene.predecessor_id not in restored or scene.id in tasks:
            continue
        if fallback['basis'][scene.id] == _dependent_basis(draft, scene):
            tasks[scene.id] = prior
            restored.add(scene.id)
    row.task_ids = tasks
    row.revision += 1
    row.record_action()
    await db.flush()
    return await progress(db, row, project_id)


async def revise(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                 body: CandidateRevision) -> DraftRead:
    """任务和草稿双重核对，保留原任务，仅更新候选和依赖它的后场。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    draft = read_draft(row)
    scene = next((item for item in draft.scenes if item.selected
                  and (row.task_ids or {}).get(item.id) == body.task_id), None)
    if row.stage != 'configure' or draft.revision != body.revision or not scene or not active_candidate(row, body.task_id):
        raise HTTPException(409, '请刷新后核对当前候选')
    task = await db.get(Task, body.task_id)
    if task and task.target_id == row.id and body.action == 'restore':
        return await restore_candidate(db, row, task, project_id)
    if not task or task.target_id != draft.id or not (
            task.status == 'succeeded' or body.action == 'scene' and task.status in ('failed', 'cancelled')):
        raise HTTPException(409, '该场候选尚未就绪')
    await storyboard_objects.load_object_statuses(db, project_id, draft)
    if reason := storyboard_objects.object_blocker(draft, scene.id):
        raise HTTPException(409, reason)
    args = task.input_snapshot['run_args']
    if body.action == 'backfill':
        from app.services.chapters import storyboard_backfill
        await storyboard_backfill.decide(db, row, draft, scene, task, body)
        await db.flush()
        return await progress(db, row, project_id)
    if body.action == 'appearance':
        if body.description or body.split_at or storyboards.review_status(task) != 'passed':
            raise HTTPException(422, '请先核对镜头结果和修改范围')
        storyboard_corrections.change(row, task, body)
        if body.number == len(task.result['review_draft']['shots']):
            _record_impact(row, task, False)
        row.revision += 1
        row.record_action()
        await db.flush()
        return await progress(db, row, project_id)
    if body.shot_id or body.source_object_id or body.target_object_id:
        raise HTTPException(422, '请单独提交镜头形象修正')
    revision = _revision_inputs(task, body)
    if body.action == 'describe':
        _consume_input(row, task.id, body.number - 1)
    continuity = SceneContinuity.model_validate(args['continuity']) if args.get('continuity') else None
    canvas = await generation_target(db, project_id, chapter_id, row, draft)
    previous = row.task_ids
    if body.action == 'retime' and args['production_capability'] != (
            await execution_inputs(db, project_id, draft, scene, draft.contexts[scene.id]))['production_capability']:
        raise HTTPException(409, '制作条件已变化，请重新核对')
    if body.action in ('design_only', 'change_model'):
        # 仅变更本场制作条件，保留原镜头和等待这些镜头的后场授权。
        context = draft.contexts[scene.id]
        if body.action == 'change_model':
            if body.video_model_id not in task.result.get('production_alternatives', {}):
                raise HTTPException(409, '请重新核对可用视频模型')
            option = await storyboard_context.video_option(db, body.video_model_id)
            prior = SceneStoryboard.model_validate(revision['chapter_candidate'])
            if (option.name != task.result['production_alternatives'][option.id]
                    or not StoryboardProductionPlanner.supports_original_shots(option.capability, prior, args)):
                raise HTTPException(409, '制作条件已变化，请重新核对')
            context.model_id, context.model_name = option.id, option.name
        else:
            context.model_id = context.model_name = None
        context.individual_model = True
        context.batch_model = False
        row.contexts = {**row.contexts, scene.id: context.model_dump(mode='json')}
    elif body.action == 'scene':
        invalidate_runs(row, draft.scenes, {scene.id})
    if storyboards.review_status(task) == 'passed':
        dependents = {key: value for key, value in previous.items() if key != scene.id and key not in row.task_ids}
        basis = {item.id: _dependent_basis(draft, item) for item in draft.scenes if item.id in dependents}
        revision['chapter_fallback'] = {'task_id': task.id, 'basis': basis, 'dependents': dependents}
    elif fallback := task.input_snapshot.get('chapter_fallback'):
        revision['chapter_fallback'] = fallback
    updated = await submit_scene(db, draft, scene, canvas, continuity, revision=revision)
    storyboard_corrections.carry(row, updated, revision)
    row.task_ids = {**row.task_ids, scene.id: updated.id}
    row.revision += 1
    row.record_action()
    await db.flush()
    return await progress(db, row, project_id)
