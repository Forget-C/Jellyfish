"""独立分镜草稿。用户确认前的划分不写入章节的历史场次。"""
import re
from hashlib import sha256
from json import dumps
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.directing.common import Contract, Identity, Text
from app.core.contracts.directing.workspace import SourceNoteCategory, SourceSpan
from app.core.contracts.directing.storyboard_interaction import SceneContinuity, StoryboardQuestion
from app.core.contracts.directing.scene_storyboard import StoryboardReviewIssue
from app.models.directing import StoryboardAbandonment, StoryboardDraft
from app.services.chapters.analysis import basis, effective_understanding
from app.services.chapters.explanations import storyboard_explanations
from app.services.chapters.storyboard_candidates import CandidateBatch, confirm_loss
from app.services.chapters.storyboard_context import DraftShootingNote, SceneContext, SceneShootingNote, invalidate_runs, note_basis
from app.services.chapters.production_suggestions import ProductionSuggestion, scene_suggestions
from app.services.chapters.storyboard_objects import has_expired_asset, load_object_statuses
from app.services.directing.workspace import WorkspaceService
from app.models.task import Task
from app.schemas.source_explanations import SourceExplanation
from app.schemas.storyboard_interaction import StoryboardHistory
from app.services.task_service import AWAITING_STORYBOARD_ANSWER
from app.models.studio import Chapter
from app.services.generation_canvas.model_options import default_video_option


DELIVERY_STAGES = ('delivering', 'verifying')


class EditorCommand(Contract):
    """打开及接管可改变编辑者，刷新只做核对。"""

    action: Literal['open', 'check', 'take', 'release']
    epoch: int | None = Field(default=None, ge=0)


class EditorAccess(Contract):
    """不向旁观窗口泄露当前写入凭据。"""

    editable: bool
    epoch: int
    revision: int


def check_editor(db: AsyncSession, row: StoryboardDraft) -> None:
    """在业务写入所持的同一行锁内核实窗口，未启用窗口的接口草稿仍按修订校验。"""
    if row.stage in DELIVERY_STAGES:
        raise HTTPException(409, '正在创建画布，草稿只读')
    check_window(db, row)


def check_window(db: AsyncSession, row: StoryboardDraft) -> None:
    """已受理交付的核验仍属于发起窗口，交付后仅重放首次回执。"""
    if ('storyboard_window' in db.info and row.editor_epoch and row.stage != 'delivered'
            and row.editor_window != db.info['storyboard_window']):
        raise HTTPException(409, '当前窗口只读，请先接管编辑')


class DraftScene(Contract):
    """稳定场次身份和按 Unicode 字符定位的原文范围。"""

    id: Identity
    title: Text = Field(max_length=255)
    span: SourceSpan
    references: list[SourceSpan] = Field(default_factory=list, description="仅作引用的原文范围，不计入主要拍摄覆盖。")
    selected: bool = True
    shooting_strategy: Literal["redesign", "original"] = "redesign"
    predecessor_id: Identity | None = None
    continuity_source: Literal['smart', 'manual'] | None = None
    continuity_reason: Text | None = Field(default=None, max_length=255)
    continuity_text: Text | None = Field(default=None, max_length=2000)


def original_shots(raw, understanding, span):
    """按采用的原稿标记定位切点。没有分类时仅识别明确分隔的编号。"""
    start, end = span['start'], span['end']
    labels = (understanding or {}).get('classifications', [])
    if labels:
        cuts = sorted({item['start'] for item in labels if item.get('marker') == '镜号'
                       and not item.get('needs_review') and '场次划分' not in (item.get('exclude') or [])
                       and start <= item['start'] < item['end'] <= end
                       and raw[item['start']:item['end']] == item['excerpt']})
    else:
        cuts = [start + match.start(1) for match in re.finditer(
            r'(?:^|[\s。！？，｜|：:])((?:镜(?:头)?[ \t]*\d+(?:-\d+)*[A-Za-z]?|第\d+镜))(?=[\s｜|：:、.。]|$)',
            raw[start:end])]
    return [raw[a:b].strip() for a, b in zip(cuts, [*cuts[1:], end])]


class SourceNote(Contract):
    """本版原文中的说明或主动排除的剧情，不参与场次编号和承接。"""

    id: Identity
    span: SourceSpan
    category: Literal[SourceNoteCategory, 'excluded'] = 'other'
    manual: bool = True
    needs_review: bool = False


class DivisionFields(Contract):
    """仅提交用户可编辑的字段，正文由服务端按版本确定。"""

    revision: int = Field(ge=0)
    source_version: str
    name: Text | None = Field(default=None, max_length=255)
    scenes: list[DraftScene]
    source_notes: list[SourceNote] = Field(default_factory=list)
    stage: Literal['division', 'configure']


class DivisionEdit(DivisionFields):
    """合并时按新场次指定沿用哪个原场次的目标视频模型，服务端核对原范围和选择。"""

    confirmed_analysis_id: Identity | None = Field(default=None, description='明确确认的本次智能划分任务，放弃时不传。')
    merge_model_sources: dict[str, Identity] = Field(default_factory=dict)
    discard_candidate_scenes: list[Identity] = Field(default_factory=list)


def candidate_revision(task):
    """警告决定只属于当前任务中的这一版镜头和核对意见。"""
    result = task.result or {}
    basis = [task.id, result.get('review_draft'), result.get('review'), result.get('review_state')]
    return sha256(dumps(basis, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def review_status(task):
    """任务完成并不意味着已通过结构检查和必要的创作确认。"""
    if task.status != 'succeeded':
        return None
    result = task.result or {}
    if any(item['required'] and item.get('choice') != 'repair' for item in result.get('backfill_decisions', [])):
        return 'blocked'
    if (result.get('review_state') not in ('passed', 'warning', 'conflict') or result.get('unresolved_replan')
            or result.get('structure_issues') or result.get('production_conflicts') or not result.get('document')):
        return 'blocked'
    if result['review_state'] == 'passed' or result.get('confirmed_candidate') == candidate_revision(task):
        return 'passed'
    return 'pending'


class StoryboardShotTiming(Contract):
    """按镜头顺序保留预计时长和实际规划的各制作片段时长。"""

    estimated_seconds: int | None
    segment_seconds: list[int | None]


class SceneTaskEvidence(Contract):
    """仅使用受理快照，缺失的历史字段不能用当前配置补全。"""

    scene_id: str
    task_id: str
    source_text: str
    text_model: str
    context: SceneContext | None = None
    continuity: SceneContinuity | None = None
    predecessor_title: str | None = None
    source_explanations: list[SourceExplanation] | None = None
    shooting_notes: list[SceneShootingNote] | None = None
    description_ids: list[str] | None = None
    prepared_reference_ids: list[str] | None = None


class StoryboardSegmentParticipation(Contract):
    """按制作片段记录本场参与对象和实际启用的参考。"""

    occurrence_id: str
    object_ids: list[str]
    reference_object_ids: list[str]


class StoryboardShotParticipation(Contract):
    """镜头使用审查稿标识，参与对象对应冻结的本场成员。"""

    shot_id: str
    object_ids: list[str]
    segments: list[StoryboardSegmentParticipation]


class BackfillDecision(Contract):
    """补漏的临时引用、对应成员和用户决定，保留未解决的必要依赖。"""

    missed_id: str
    appearance: str | None = None
    member_id: str | None
    name: str
    excerpt: str
    shot_ids: list[str]
    required: bool
    choice: Literal['confirm', 'reject', 'repair'] | None = None
    source_task_id: str


class RepairImpact(Contract):
    """修复完成时实际保留或撤下的依赖成果与授权。"""

    unchanged: bool
    scenes: list[str]


class SceneRun(SceneTaskEvidence):
    """草稿当前采用的场次任务。"""

    production_blocked: bool = False
    production_alternatives: dict[str, str] = Field(default_factory=dict)
    retime_options: dict[int, int] = Field(default_factory=dict)
    repair_impact: RepairImpact | None = None
    backfill: list[BackfillDecision] = Field(default_factory=list)

    review_status: Literal["passed", "pending", "blocked"] | None = None
    candidate_revision: str | None = None
    history: StoryboardHistory
    stage: str | None = None
    status: str
    cancel_requested: bool = False
    error: str | None = None
    question: StoryboardQuestion | None = None
    issues: list[StoryboardReviewIssue] = Field(default_factory=list)
    shots: list[str] = Field(default_factory=list)
    shot_participation: list[StoryboardShotParticipation] = Field(default_factory=list)
    shot_supplements: list[list[str]] = Field(default_factory=list)
    manual_descriptions: dict[str, str] = Field(default_factory=dict)
    shot_timings: list[StoryboardShotTiming] = Field(default_factory=list)
    previous_shots: list[str] = Field(default_factory=list)
    descriptions: list[str] = Field(default_factory=list)


class TemporaryChoice(Contract):
    """填写中的独立答复允许保留尚未写完的意见。"""

    action: Literal['agree', 'reject', 'opinion']
    opinion: str | None = Field(default=None, max_length=16000)


class TemporaryOpinion(Contract):
    """意见同时绑定任务、问题和提问时的修订。"""

    question_id: str
    draft_revision: str
    text: str = Field(max_length=16000)
    decisions: dict[str, TemporaryChoice] = Field(default_factory=dict, max_length=8)


def without_legacy_choices(payload: dict) -> dict:
    """旧稿及已排队的交付请求仍可能带有整合选择，恢复时只忽略这个废弃字段。"""
    return {key: value for key, value in payload.items() if key != 'choices'}


class TemporaryInputs(Contract):
    """任务 ID 定位意见与镜头。"""

    version: int = Field(ge=0)
    opinions: dict[str, TemporaryOpinion]
    descriptions: dict[str, dict[str, Annotated[str, Field(max_length=4000)]]]


class TemporarySave(Contract):
    revision: int = Field(ge=0)
    inputs: TemporaryInputs


class ExplanationUpdate(Contract):
    """同版正文的待同步解释和会改变实际生成依据的场次。"""

    version: str
    notes: list[SourceExplanation]
    scene_ids: list[str]


class DraftRead(DivisionFields):
    """本次流程采用的整章正文与场次范围。"""

    id: str
    name: Text = Field(max_length=255)
    raw_text: str
    production_suggestions: dict[str, list[ProductionSuggestion]] = Field(default_factory=dict)
    original_shots: dict[str, list[str]] = Field(default_factory=dict)
    canvas_id: str | None = None
    delivering: bool = False
    verifying_delivery: bool = False
    delivery_failed: bool = False
    delivered: bool = False
    delivered_tasks: dict[str, str] = Field(default_factory=dict)
    shooting_notes: list[DraftShootingNote] = Field(default_factory=list)
    appearances: dict[str, dict[str, dict[str, str]]] = Field(
        default_factory=dict, description='按故事身份 ID 和形象 ID 索引共享形象资料，未命名形象使用 default。')
    story_names: dict[str, str] = Field(default_factory=dict, description='草稿内独立维护的故事身份名称，按故事身份 ID 索引。')
    candidate_edits: dict[str, CandidateBatch] = Field(default_factory=dict)
    contexts: dict[str, SceneContext] = Field(default_factory=dict)
    expired_reference_ids: list[str] = Field(default_factory=list)
    stale_scene_ids: list[str] = Field(default_factory=list)
    adopted_understanding: dict | None = Field(default=None, description='本方案采用的有效原文分类、身份及人工决定。')
    understanding_updated: bool = Field(default=False, description='章节正式依据已变化，本方案仍沿用原理解。')
    current_explanations: list[SourceExplanation] = Field(default_factory=list, description='本草稿已采用的同版原文补充解释。')
    explanation_update: ExplanationUpdate | None = None
    explanations_updated: bool = Field(default=False, description='同版正文的有效解释与草稿已采用的版本不同。')
    comparison_evidence: dict[str, SceneTaskEvidence] = Field(default_factory=dict)
    comparison_shots: dict[str, list[str]] = Field(default_factory=dict)
    analysis_task_id: str | None = None
    organization_tasks: dict[str, Literal['running', 'failed', 'cancelled']] = Field(
        default_factory=dict, description='仍有候选的整理任务，按任务 ID 提供进度或单独重试入口。')
    object_task_ids: dict[str, str] = Field(default_factory=dict)
    object_review_states: dict[str, Literal['empty', 'pending', 'reviewed']] = Field(default_factory=dict)
    object_clue_scope: list[str] = Field(default_factory=list, description='准备对象时需要补分析跨场线索的场次。')
    clue_tasks: dict[str, Literal['failed', 'running']] = Field(default_factory=dict)
    object_task_statuses: dict[str, str] = Field(default_factory=dict)
    waiting_scene_ids: list[str] = Field(default_factory=list)
    video_model_issues: dict[str, Literal['unavailable', 'missing']] = Field(default_factory=dict)
    scene_blockers: dict[str, dict[Literal['references', 'predecessor', 'continuity', 'model', 'ambiguity'], str]] = Field(default_factory=dict)
    blocked_scenes: dict[str, str] = Field(default_factory=dict)
    object_impact: dict[str, str | None] = Field(
        default_factory=dict, description='对象修改前的成果及等待授权快照，包括未选场次。')
    retained_scene_ids: list[str] = Field(default_factory=list)
    runs: list[SceneRun] = Field(default_factory=list)
    temporary_edits: TemporaryInputs | None = None
    outdated_edits: bool = False
    unselected_edits: dict[str, list[int]] = Field(default_factory=dict)

    def unapplied_edits(self) -> dict[str, list[int]]:
        """按场次列出与当前候选不同的镜头序号，待发送意见没有镜头序号。"""
        if not self.temporary_edits:
            return {}
        result = {}
        for run in self.runs:
            edits = self.temporary_edits.descriptions.get(run.task_id, {})
            changed = [i + 1 for i, text in enumerate(run.descriptions)
                       if str(i) in edits and edits[str(i)] != text]
            opinion = self.temporary_edits.opinions.get(run.task_id)
            if changed or (opinion and (opinion.text.strip() or opinion.decisions)):
                result[run.scene_id] = changed
        return result


def applicable_inputs(draft: DraftRead, inputs: TemporaryInputs, tasks: dict[str, str]) -> TemporaryInputs:
    """只恢复有效场次的原任务。"""
    runs = {item.task_id: item for item in draft.runs if tasks.get(item.scene_id) == item.task_id}
    result = TemporaryInputs(version=inputs.version, opinions={}, descriptions={})
    for task_id, opinion in inputs.opinions.items():
        run = runs.get(task_id)
        question = run.question if run else None
        if not question or (question.id, question.draft_revision) != (opinion.question_id, opinion.draft_revision):
            continue
        if opinion.decisions and (not question.independent or
                                  opinion.decisions.keys() - {question.id, *(item.id for item in question.independent)}):
            continue
        result.opinions[task_id] = opinion
    for task_id, edits in inputs.descriptions.items():
        run = runs.get(task_id)
        if run and run.status == 'succeeded':
            values = {str(i): edits[str(i)] for i in range(len(run.shots)) if str(i) in edits}
            if values:
                result.descriptions[task_id] = values
    return result


def delivery_failed(row) -> bool:
    """仅在交付范围及候选仍然相同时恢复重试入口。"""
    request = row.delivery_request or {}
    if row.stage != 'configure' or not request.get('failed'):
        return False
    selected = [(row.task_ids or {}).get(scene['id']) for scene in row.scenes if scene.get('selected', True)]
    return set(selected) == set(request['task_ids'])


def read_draft(row: StoryboardDraft) -> DraftRead:
    """版本只取决于本份草稿采用的正文。"""
    if row.stage == 'delivered':
        return DraftRead(id=row.id, canvas_id=row.canvas_id, delivered=True, revision=row.revision,
                         delivered_tasks=row.task_ids or {},
                         name=row.name, raw_text='', source_version='', scenes=[], stage='configure')
    draft = DraftRead(id=row.id, canvas_id=row.canvas_id, raw_text=row.raw_text, shooting_notes=row.shooting_notes or [],
                     original_shots={s["id"]: original_shots(row.raw_text, row.adopted_understanding, s["span"])
                                     for s in row.scenes or []},
                     adopted_understanding=row.adopted_understanding, current_explanations=row.source_explanations or [],
                     source_notes=row.source_notes or [],
                     appearances={key: dict(values) for key, values in (row.appearances or {}).items()},
                     candidate_edits=row.candidate_edits or {}, story_names=row.story_names or {},
                     contexts=row.contexts or {}, source_version=sha256(row.raw_text.encode()).hexdigest(),
                     object_impact=dict.fromkeys(row.waiting_by_scene) | (row.task_ids or {}),
                     waiting_scene_ids=list(row.waiting_by_scene), retained_scene_ids=list(row.task_ids or {}),
                     revision=row.revision, name=row.name, scenes=row.scenes, delivering=row.stage in DELIVERY_STAGES,
                     verifying_delivery=row.stage == 'verifying', delivery_failed=delivery_failed(row),
                     stage='configure' if row.stage in DELIVERY_STAGES else row.stage)
    if draft.adopted_understanding and draft.stage == 'configure':
        draft.production_suggestions = {scene.id: scene_suggestions(draft, scene)
                                        for scene in draft.scenes if scene.selected}
    return draft


async def load_draft(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID) -> StoryboardDraft:
    """始终从章节核对项目归属。"""
    row = await db.scalar(select(StoryboardDraft).join(Chapter).where(
        Chapter.project_id == project_id, Chapter.id == chapter_id, StoryboardDraft.id == draft_id.hex))
    if not row:
        raise HTTPException(404, '未找到该分镜草稿')
    return row


def _division_contexts(row, scenes, previous, choices):
    """同范围保留完整依据。范围变化只继承目标模型，不能复制原场的对象和拍摄解释。"""
    contexts = {}
    saved = row.contexts or {}
    for scene in scenes:
        if previous.get(scene.id) == scene.span.model_dump():
            if scene.id in saved:
                contexts[scene.id] = saved[scene.id]
            continue
        if row.initial_video_model is None and row.stage != 'configure':
            continue
        sources = {key: saved.get(key, {}) for key, span in previous.items()
                   if span['start'] < scene.span.end and scene.span.start < span['end']}
        if not sources:
            if row.initial_video_model:
                contexts[scene.id] = dict(row.initial_video_model)
            continue
        conflict = len({item.get('model_id') for item in sources.values()}) > 1
        if conflict:
            selected = choices.pop(scene.id, None)
            if selected not in sources:
                raise HTTPException(422, '请为合并场次选择目标视频模型')
            model = sources[selected]
        else:
            model = next(iter(sources.values()))
        individual = conflict or any(item.get('individual_model') for item in sources.values())
        contexts[scene.id] = {'model_id': model.get('model_id'), 'model_name': model.get('model_name'),
                              'individual_model': individual,
                              'batch_model': not individual and any(item.get('batch_model') for item in sources.values())}
    if choices:
        raise HTTPException(422, '目标视频模型选择与合并范围不符')
    return contexts


def _restore_notes(row, retained, notes):
    """保留核对前的人工范围信息，丢失排除决定时暂停采用，不能自动扩大范围。"""
    titles = {scene['id']: scene['title'] for scene in row.scenes}
    sources = {item['id']: item['span'] for item in row.source_notes or []}
    kept = {item['id'] for item in notes if sources.get(item['id']) == item['span']}
    restored = []
    for original in row.shooting_notes:
        note = DraftShootingNote.model_validate(original)
        if not set(note.source_note_ids) <= kept:
            note.source_note_ids = [key for key in note.source_note_ids if key in kept]
            note.explicit = False
            note.choice = 'review'
        if note.scene_ids and not set(note.scene_ids) <= retained:
            note.removed_scenes.extend(titles[key] for key in note.scene_ids if key not in retained and key in titles)
            note.scene_ids = [key for key in note.scene_ids if key in retained] or None
            note.choice = 'review'
        if not set(note.excluded) <= retained:
            note.removed_exclusions.extend(titles[key] for key in note.excluded if key not in retained and key in titles)
            note.excluded = [key for key in note.excluded if key in retained]
            note.choice = 'review'
        restored.append(note.model_dump(mode='json'))
    row.shooting_notes = restored


def adopted_understanding(chapter):
    """保留当前正式原文可复用的判断，不带分析暂存标记。"""
    reading = chapter.understanding or {}
    result = effective_understanding(basis(chapter), reading.get('events', []))
    # 手动指代优先。未决候选只用于方案提问，不参与已确定身份的自动匹配。
    manual = {(r['start'], r['end']): r for item in result['identities'] for r in item.get('references', [])}
    automatic = {(r['start'], r['end']): r for r in reading.get('references', []) if not r.get('needs_review')}
    refs = [ref for key, ref in automatic.items() if key not in manual
            and ref['certainty'] == '已确定' and ref['scope'] != '部分成员未知']
    mentions = [m for m in reading.get('mentions', []) if not m.get('needs_review')
                and chapter.raw_text[m['start']:m['end']] == m['excerpt']]
    names = {m['identity_id']: m['name'] for m in mentions}
    names.update({item['id']: item['name'] for item in result['identities']})
    for (start, end), ref in (automatic | manual).items():
        if ref.get('certainty') not in ('多候选', '未知') or ref.get('excluded') and not ref.get('targets'):
            continue
        if ref.get('concealed') or any(term in ref.get('role', '') for term in ('提及', '被谈及', '背景')):
            continue
        if any(c['start'] <= start and end <= c['end'] and c['category'] in ('文档信息', '背景设定', '待定事项')
               for c in result['classifications']):
            continue
        options = {key: names[key] for key in ref.get('targets', []) if key in names}
        result.setdefault('questions', {})[f'{start}-{end}'] = dict(ref, options=options)
    blanks = [ref for key, ref in automatic.items() if key not in manual and ref['certainty'] == '有意留白']
    if blanks:
        result['blanks'] = blanks
    if refs:
        result['references'] = refs
    if mentions or refs:
        result['mentions'] = mentions
    return result


async def save_division(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                        edit: DivisionEdit, *, analyzing: bool = False) -> DraftRead:
    """首次保存锁章防止源版本漂移，继续编辑使用既有草稿原文。"""
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(Chapter).where(Chapter.id == chapter_id, Chapter.project_id == project_id)
                         .values(updated_at=Chapter.updated_at))
    chapter = await db.scalar(select(Chapter).where(Chapter.id == chapter_id,
                                                    Chapter.project_id == project_id).with_for_update())
    if not chapter:
        raise HTTPException(404, '未找到该章节')
    row = await db.get(StoryboardDraft, draft_id.hex, with_for_update=True)
    if row and row.chapter_id != chapter.id:
        raise HTTPException(404, '未找到该分镜草稿')
    if not row:
        if await db.get(StoryboardAbandonment, draft_id.hex, with_for_update=True):
            raise HTTPException(409, '此草稿已放弃创建')
        row = StoryboardDraft(id=draft_id.hex, chapter_id=chapter.id, revision=0, raw_text=chapter.raw_text,
                              source_explanations=storyboard_explanations(chapter),
                              adopted_understanding=adopted_understanding(chapter))
        if window := db.info.get('storyboard_window'):
            row.editor_window = window
            row.editor_epoch = 1
    check_editor(db, row)
    if row.stage == 'delivered':
        raise HTTPException(409, '画布已经交付')
    before = read_draft(row) if row.candidate_edits and not analyzing else None
    # 唯一允许换版的请求是显式退回空划分。旧范围不得直接套用新版。
    reset = not analyzing and edit.stage == 'division' and not edit.scenes
    if (reset and row.revision == edit.revision
            and edit.source_version != sha256(row.raw_text.encode()).hexdigest()
            and edit.source_version == sha256(chapter.raw_text.encode()).hexdigest()):
        row.raw_text = chapter.raw_text
        row.source_explanations = storyboard_explanations(chapter)
        row.adopted_understanding = adopted_understanding(chapter)
        row.shooting_notes = None
        row.source_notes = None
    raw = row.raw_text
    if not raw.strip() or sha256(raw.encode()).hexdigest() != edit.source_version:
        raise HTTPException(409, '章节原文已变化，请刷新后重新划分')
    if edit.stage == 'configure' and not edit.scenes:
        raise HTTPException(422, '请至少划分一个场次')
    if len({item.id for item in edit.scenes}) != len(edit.scenes):
        raise HTTPException(422, '场次身份重复')
    scenes = sorted(edit.scenes, key=lambda item: item.span.start)
    end = 0
    earlier = set()
    for item in scenes:
        if item.predecessor_id and item.predecessor_id not in earlier:
            raise HTTPException(422, '承接场次必须在当前场次之前')
        if not item.predecessor_id:
            item.continuity_text = None
            if item.continuity_source == 'smart':
                item.continuity_source = None
        if item.continuity_source != 'smart':
            item.continuity_reason = None
        earlier.add(item.id)
        span = item.span
        if span.start < end or span.end > len(raw) or not raw[span.start:span.end].strip():
            raise HTTPException(422, '场次范围重叠、越界或缺少正文')
        if item.shooting_strategy == "original" and not original_shots(raw, row.adopted_understanding, span.model_dump()):
            raise HTTPException(422, "本场没有可沿用的原稿镜号")
        if any(ref.end > len(raw) or not raw[ref.start:ref.end].strip() for ref in item.references):
            raise HTTPException(422, '引用范围越界或缺少正文')
        end = span.end
    # 同版同范围重新划分时沿用原身份，确保任务、引用和后场承接仍指向同一场。
    by_span = {(item['span']['start'], item['span']['end']): item['id'] for item in row.scenes or []}
    identities = {item.id: by_span.get((item.span.start, item.span.end), item.id) for item in scenes}
    if len(set(identities.values())) != len(scenes):
        raise HTTPException(422, '场次身份重复')
    for item in scenes:
        item.id = identities[item.id]
        if item.predecessor_id:
            item.predecessor_id = identities[item.predecessor_id]
    content = [item.model_dump(mode='json') for item in scenes]
    notes = row.source_notes or []
    if 'source_notes' in edit.model_fields_set:
        used_ids = set(identities.values())
        notes = []
        for note in sorted(edit.source_notes, key=lambda value: value.span.start):
            if note.id in used_ids or note.span.end > len(raw) or not raw[note.span.start:note.span.end].strip():
                raise HTTPException(422, '说明身份重复、越界或缺少正文')
            used_ids.add(note.id)
            notes.append(note.model_dump(mode='json'))
    stage = edit.stage
    if analyzing and row.stage == 'configure':
        # 重划只提交分析，不通过分析请求改变已确认的划分和任务。
        if [DraftScene.model_validate(scene) for scene in row.scenes] != scenes or notes != (row.source_notes or []):
            raise HTTPException(409, '场次已变更，请先保存本次划分')
        stage = row.stage
    if row.revision != edit.revision:
        same_name = edit.name is None or row.name == edit.name
        same_analysis = not analyzing or row.analysis_revision == row.revision
        same_division = row.scenes == content and notes == (row.source_notes or [])
        if (row.revision == edit.revision + 1 and same_division
                and same_name and row.stage == stage and same_analysis):
            return read_draft(row)
        raise HTTPException(409, '草稿已更新，请刷新后继续')
    accepting_notes = stage == 'division' and not scenes and bool(notes)
    # 重命名会递增草稿修订，但不替换当前分析。范围写入或放弃候选会清除分析身份。
    if edit.confirmed_analysis_id and (analyzing or not row.analysis_revision
                                       or (stage != 'configure' and not accepting_notes)):
        raise HTTPException(409, '请重新核对当前划分候选')
    if stage == 'configure' and notes:
        body = list(raw)
        for note in notes:
            start, end = note['span']['start'], note['span']['end']
            body[start:end] = [' '] * (end - start)
        if any(not ''.join(body[scene.span.start:scene.span.end]).strip() for scene in scenes):
            raise HTTPException(422, '场次只有说明，请先核对正文范围')
    previous = {scene['id']: scene['span'] for scene in row.scenes or []}
    retained = {item.id for item in scenes if previous.get(item.id) == item.span.model_dump()}
    if before and (lost := before.candidate_edits.keys() - retained):
        await load_object_statuses(db, project_id, before)
        confirm_loss(before, lost, edit.discard_candidate_scenes)
        row.candidate_edits = {key: batch for key, batch in row.candidate_edits.items() if key in retained}
    prior_notes = [DraftShootingNote.model_validate(item) for item in row.shooting_notes or []]
    if prior_notes:
        _restore_notes(row, retained, notes)
    contexts = _division_contexts(row, scenes, previous, edit.merge_model_sources.copy())
    if stage == 'configure' and not analyzing and row.initial_video_model is None:
        # 空字典固定纯设计，只有未确认的草稿才读取系统默认。旧版已确认草稿沿用纯设计。
        option = await default_video_option(db, planning=True) if row.stage != 'configure' else None
        row.initial_video_model = {'model_id': option.id, 'model_name': option.name} if option else {}
        if row.initial_video_model:
            for scene in scenes:
                contexts.setdefault(scene.id, dict(row.initial_video_model))
    row.contexts = contexts
    if row.task_ids or row.waiting_authorizations:
        old = {item['id']: DraftScene.model_validate(item) for item in row.scenes}
        chosen = {item.id for item in scenes if item.selected}
        affected = {item.id for item in scenes if item.id not in old or item.span != old[item.id].span
                    or item.shooting_strategy != old[item.id].shooting_strategy
                    or item.predecessor_id != old[item.id].predecessor_id
                    or (item.predecessor_id and item.continuity_text and
                        old[item.predecessor_id].selected != (item.predecessor_id in chosen))}
        row.task_ids = {item.id: row.task_ids[item.id] for item in scenes if item.id in (row.task_ids or {})}
        affected.update(item.id for item in scenes if item.id in old and item.continuity_text != old[item.id].continuity_text)
        restored = [DraftShootingNote.model_validate(item) for item in row.shooting_notes or []]
        affected.update(scene.id for scene in scenes if scene.id in retained
                        and note_basis(prior_notes, scene) != note_basis(restored, scene))
        invalidate_runs(row, scenes, affected)
        suspended = missing_continuity(content)
        row.waiting_authorizations = {key: value for key, value in row.waiting_by_scene.items() if key not in suspended}
    if not row.revision:
        row.name = chapter.allocate_canvas_name()
    row.revision += 1
    row.analysis_revision = row.revision if analyzing else None
    row.source_notes = notes
    row.name, row.scenes, row.stage = edit.name or row.name, content, stage
    row.record_action()
    db.add(row)
    await db.flush()
    return read_draft(row)


def missing_continuity(scenes):
    """暂时缺少承接时保留候选身份，补选后仍按实际依赖校验。"""
    selected = {item['id'] for item in scenes if item.get('selected', True)}
    missing = set()
    for item in scenes:
        prior = item.get('predecessor_id')
        if prior and (prior in missing or (prior not in selected and not item.get('continuity_text'))):
            missing.add(item['id'])
    return missing


class StoryboardDraftSummary(Contract):
    """未交付流程的恢复入口，不在列表中返回整章正文。"""

    id: str
    name: str
    revision: int
    stage: Literal['division', 'configure']
    delivering: bool = False
    verifying_delivery: bool = False
    delivery_failed: bool = False
    progress: str | None = None

    analysis_status: str | None = None


async def list_drafts(db: AsyncSession, project_id: str, chapter_id: str) -> list[StoryboardDraftSummary]:
    """只列本章的可恢复流程，独立于正式画布分页。"""
    rows = await db.execute(select(StoryboardDraft.id, StoryboardDraft.name, StoryboardDraft.stage,
                                   StoryboardDraft.revision, StoryboardDraft.analysis_revision,
                                   StoryboardDraft.scenes, StoryboardDraft.task_ids, StoryboardDraft.delivery_request).join(Chapter)
                            .where(Chapter.id == chapter_id, Chapter.project_id == project_id,
                                   StoryboardDraft.stage != 'delivered')
                            .order_by(StoryboardDraft.last_action_at.desc(), StoryboardDraft.id))
    drafts = rows.all()
    targets = [f'{row.id}:{row.analysis_revision}' for row in drafts if row.analysis_revision]
    statuses = dict((await db.execute(select(Task.target_id, Task.status).where(
        Task.project_id == project_id, Task.target_type == 'storyboard_division',
        Task.target_id.in_(targets)))).all()) if targets else {}
    ids = [task_id for row in drafts for task_id in (row.task_ids or {}).values()]
    states = {task.id: task for task in (await db.execute(select(Task.id, Task.stage, Task.status, Task.input_snapshot, Task.result)
                                                          .where(Task.id.in_(ids)))).all()} if ids else {}
    summaries = []
    assets = None
    for row in drafts:
        if row.stage in DELIVERY_STAGES:
            summaries.append(StoryboardDraftSummary(id=row.id, name=row.name, stage='configure',
                revision=row.revision, delivering=True, verifying_delivery=row.stage == 'verifying',
                progress='正在确认画布创建结果' if row.stage == 'verifying' else '正在创建画布…'))
            continue
        item = StoryboardDraftSummary(id=row.id, name=row.name, stage=row.stage, revision=row.revision,
                                      delivery_failed=delivery_failed(row),
                                      analysis_status=statuses.get(f'{row.id}:{row.analysis_revision}'))
        selected = [scene['id'] for scene in row.scenes if scene.get('selected', True)]
        suspended = missing_continuity(row.scenes)
        tasks = [states[row.task_ids[key]] for key in selected if key in (row.task_ids or {}) and key not in suspended]
        if tasks and not item.analysis_status:
            done = sum(review_status(task) == 'passed' for task in tasks)
            ready = {key for key, value in row.task_ids.items() if review_status(states[value]) == 'passed'}
            waiting = any(scene['id'] in selected and scene['id'] not in row.task_ids
                          and scene.get('predecessor_id') in ready for scene in row.scenes)
            stage = ('待答复' if any(task.stage == AWAITING_STORYBOARD_ANSWER for task in tasks) else
                     '生成失败' if any(task.status in ('failed', 'cancelled') for task in tasks) else
                     '待核对' if any(review_status(task) in ('pending', 'blocked') for task in tasks) else
                     '待确认承接' if waiting or suspended.intersection(selected) else
                     '待创建画布' if done == len(selected) else '待生成' if done == len(tasks) else '生成中')
            if done == len(selected):
                references = [SceneContext.model_validate(task.input_snapshot['scene_context']).objects for task in tasks
                              if (task.input_snapshot.get('scene_context') or {}).get('objects')]
                if references:
                    if assets is None:
                        assets = await WorkspaceService(db, project_id).assets(main_only=True)
                    if any(has_expired_asset(assets, objects) for objects in references):
                        stage = '参考已失效'
            if item.delivery_failed and stage == '待创建画布':
                stage = '重试创建'
            item.progress = f'{stage} · {done}/{len(selected)}'
        summaries.append(item)
    return summaries
