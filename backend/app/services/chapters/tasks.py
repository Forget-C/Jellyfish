"""Synchronize submission and retry of chapter-owned one-shot tasks."""

from hashlib import sha256
from typing import Literal, get_args
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field, StrictBool
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.chapter_idea import IdeaInput, IdeaRequest
from app.core.contracts.directing.workspace import SourceSpan
from app.core.contracts.source_analysis import FactTarget, ScriptReview, ScriptRewrite, SourceDecision
from app.core.contracts.task import TaskStatus
from app.core.tenant_access import request_initiator
from app.services.llm.settings_lock import lock_model_settings
from app.models.studio import Chapter, Project
from app.models.task import Task
from app.schemas.source_explanations import SourceExplanation, SourceClassification, SourceIdentity
from app.schemas.skills.script_processing import CheckedRepair, RejectedRepairRead
from app.schemas.task import TaskCreatedRead, TaskRetryRequest
from app.services.chapters.explanations import validate_explanations
from app.services.chapters.script_operations import repair_scope, validate_repair_input
from app.services.studio.project_access import require_chapter, require_project
from app.services.one_shot_tasks import create_one_shot_task, find_one_shot_request, submit_one_shot_task
from app.services.one_shot_agents import (
    CHAPTER_IDEA, EditorTarget, ChapterConsistencyInput, ChapterConsistencyRequest, ChapterRepairInput, ChapterRepairRequest, OneShotAgent,
    TextSimplificationRequest, SCRIPT_CONSISTENCY, SCRIPT_REPAIR, SCRIPT_SIMPLIFICATION,
    SimplificationInput,
)
from app.services.task_service import TaskService, require_task_access, require_task_initiator


CONSISTENCY_CHECK_RELATION_TYPE = "consistency_check"
SCRIPT_OPTIMIZATION_RELATION_TYPE = "script_optimization"
SCRIPT_SIMPLIFICATION_RELATION_TYPE = "script_simplification"

async def _lock_task_chapter(db: AsyncSession, chapter_id: str) -> Chapter:
    """序列化同一章节的提交和检查目标占用。"""
    return await require_chapter(db, chapter_id, "execute", lock=True)


async def _guard_editor_request(db: AsyncSession, request_id: str, target_type: str, target_id: str) -> None:
    """不同目标没有共同章节锁，按模型设置行串行核对编辑器请求归属。"""
    await lock_model_settings(db)
    conflict = await db.scalar(select(Task.id).where(
        Task.kind.in_([op.key for op in (CHAPTER_IDEA, SCRIPT_SIMPLIFICATION, SCRIPT_REPAIR, SCRIPT_CONSISTENCY)]),
        Task.input_snapshot["agent_request_id"].as_string() == request_id,
        (Task.target_type != target_type) | (Task.target_id != target_id),
    ).limit(1))
    if conflict:
        raise HTTPException(409, detail="task_request_conflict")


async def _submit_editor_task(
    db: AsyncSession, *, operation: OneShotAgent, inputs: BaseModel, body: EditorTarget,
    relation_type: str, draft_type: str, metadata: dict | None = None,
) -> TaskCreatedRead:
    """Serialize submission by chapter, or replay a draft task by its request ID."""
    metadata = metadata or {}
    chapter_id, request_id = body.chapter_id, body.request_id
    await _guard_editor_request(db, request_id, relation_type if chapter_id else draft_type,
                                chapter_id or body.draft_id or request_id)
    if body.project_id or body.draft_id:
        if chapter_id or not body.project_id or not body.draft_id:
            raise HTTPException(422, detail="新建稿需同时提供项目和草稿标识，不能指定正式章节")
        await require_project(db, body.project_id, "execute", lock=True)
        metadata.update(project_id=body.project_id, draft_id=body.draft_id)
    project_id = body.project_id
    if chapter_id is not None:
        chapter = await _lock_task_chapter(db, chapter_id)
        project_id = chapter.project_id
        metadata["chapter_id"] = chapter.id
    target_type = relation_type if chapter_id else draft_type
    target_id = chapter_id or body.draft_id or request_id
    payload = body.model_dump(mode="json") if body.draft_id else None
    if isinstance(body, ChapterRepairRequest):
        # 旧请求仅按原快照重放，不能借缺少检查标识创建任务。
        if body.check_task_id:
            payload = body.model_dump(mode="json")
        elif payload:
            payload.pop("check_task_id")
    replay = await find_one_shot_request(
        db, operation=operation, request_id=request_id, target_type=target_type, target_id=target_id,
        request_payload=payload or inputs.model_dump(mode="json"),
    )
    if replay:
        return replay
    if body.draft_id and await db.get(Chapter, body.draft_id) is not None:
        raise HTTPException(409, detail="已建章节不能作为新建稿提交")
    if isinstance(body, ChapterRepairRequest):
        await _verify_check(db, body, project_id)
    return await create_one_shot_task(
        db, operation=operation, request_id=request_id, inputs=inputs, target_type=target_type,
        target_id=target_id, project_id=project_id, metadata=metadata, request_payload=payload,
        reject_active=bool(chapter_id or body.draft_id),
    )


async def _verify_check(db: AsyncSession, body: ChapterRepairRequest, project_id: str | None) -> None:
    """原检查归属和输入必须一致，仅处理意见与选择由客户端补充。"""
    check = await db.get(Task, body.check_task_id) if body.check_task_id else None
    target_type = CONSISTENCY_CHECK_RELATION_TYPE if body.chapter_id else "text_consistency_check"
    target_id = body.chapter_id or body.draft_id
    expected = body.model_dump(mode="json", include={"script_text", "source_explanations"})
    if (not check or check.kind != SCRIPT_CONSISTENCY.key or check.status != TaskStatus.succeeded
            or not isinstance(check.result, dict)):
        raise HTTPException(409, "检查任务与当前原文或归属不符，请重新检查")
    require_task_initiator(db, check)
    if (check.project_id != project_id or check.target_type != target_type
            or (target_id is not None and check.target_id != target_id)
            or check.input_snapshot.get("agent_input") != expected):
        raise HTTPException(409, "检查任务与当前原文或归属不符，请重新检查")
    original = dict(check.result)
    issues = list(original.pop("issues", []) or [])
    if original != body.consistency.model_dump(mode="json", exclude={"issues"}):
        raise HTTPException(409, "检查报告已变化，请重新检查")
    for selected in body.consistency.issues:
        issue = selected.model_dump(mode="json", exclude={"resolution", "instruction"})
        if issue not in issues:
            raise HTTPException(409, "所选问题与检查报告不符，请重新检查")
        issues.remove(issue)


async def create_idea_task(db: AsyncSession, body: IdeaRequest) -> TaskCreatedRead:
    """按项目串行受理，已建章标识不能作为新建稿使用。"""
    await _guard_editor_request(db, body.request_id, "chapter_idea", body.draft_id)
    await require_project(db, body.project_id, "execute", lock=True)
    payload = body.model_dump(mode="json", exclude_none=True)
    replay = await find_one_shot_request(
        db, operation=CHAPTER_IDEA, request_id=body.request_id, request_payload=payload,
        target_type="chapter_idea", target_id=body.draft_id,
    )
    if replay:
        return replay
    if await db.get(Chapter, body.draft_id) is not None:
        raise HTTPException(409, detail="已建章节不能生成创意候选稿")
    if body.retry_of_task_id:
        source = await db.get(Task, body.retry_of_task_id)
        if (not source or source.kind != CHAPTER_IDEA.key or source.target_type != "chapter_idea"
                or source.target_id != body.draft_id or source.project_id != body.project_id):
            raise HTTPException(404, detail="Task not found")
        require_task_initiator(db, source)
        if (source.status != TaskStatus.failed or not source.input_snapshot.get("model_execution_basis")
                or source.input_snapshot.get("agent_input") != body.model_dump(include={"idea", "draft", "suggestion"})):
            raise HTTPException(409, detail="task_retry_basis_unavailable")
        task, reused = await TaskService(db).retry(
            source.id, request_id=body.request_id, reject_active=True, agent_request=payload,
        )
        return TaskCreatedRead(task_id=task.id, status=TaskStatus(task.status), reused=reused)
    return await create_one_shot_task(
        db, operation=CHAPTER_IDEA, request_id=body.request_id,
        inputs=IdeaInput(idea=body.idea, draft=body.draft, suggestion=body.suggestion),
        target_type="chapter_idea", target_id=body.draft_id, project_id=body.project_id,
        metadata={"project_id": body.project_id, "draft_id": body.draft_id},
        request_payload=payload, reject_active=True, title="生成章节候选稿",
    )


async def create_text_simplification_task(db: AsyncSession, body: TextSimplificationRequest) -> TaskCreatedRead:
    """Use the supplied text and keep chapter association optional."""
    script_text = str(body.script_text)
    return await _submit_editor_task(
        db, operation=SCRIPT_SIMPLIFICATION, inputs=SimplificationInput(script_text=script_text),
        body=body, relation_type=SCRIPT_SIMPLIFICATION_RELATION_TYPE,
        draft_type="text_simplification", metadata={"source_version": sha256(script_text.encode()).hexdigest()},
    )


async def retry_chapter_simplification_task(
    db: AsyncSession, chapter_id: str, task_id: str, body: TaskRetryRequest,
) -> TaskCreatedRead:
    """沿用原先受理的章节精简输入创建新任务。"""
    chapter = await _lock_task_chapter(db, chapter_id)
    source = await db.get(Task, task_id)
    if (source is None or source.kind != SCRIPT_SIMPLIFICATION.key or source.target_id != chapter.id
            or source.target_type != SCRIPT_SIMPLIFICATION_RELATION_TYPE):
        raise HTTPException(404, detail="Task not found")
    if not source.input_snapshot.get("model_execution_basis"):
        raise HTTPException(409, detail="task_retry_basis_unavailable")
    task, reused = await TaskService(db).retry(source.id, request_id=body.request_id, reject_active=True)
    return TaskCreatedRead(task_id=task.id, status=TaskStatus(task.status), reused=reused)



def _source_explanations(notes: list[SourceExplanation]) -> list[dict]:
    return [note.model_dump(mode="json") for note in notes]


async def create_text_consistency_check_task(db: AsyncSession, body: ChapterConsistencyRequest) -> TaskCreatedRead:
    """检查当前原文和补充解释，章节身份可选。"""
    validate_explanations(_source_explanations(body.source_explanations), body.script_text)
    return await _submit_editor_task(
        db, operation=SCRIPT_CONSISTENCY, body=body,
        inputs=ChapterConsistencyInput(script_text=body.script_text, source_explanations=body.source_explanations),
        relation_type=CONSISTENCY_CHECK_RELATION_TYPE, draft_type="text_consistency_check",
    )


async def create_text_optimization_task(db: AsyncSession, body: ChapterRepairRequest) -> TaskCreatedRead:
    """受理针对已确认问题的限域原文修复。"""
    validate_repair_input(body.script_text, body.consistency.model_dump(mode="json"),
                          _source_explanations(body.source_explanations))
    return await _submit_editor_task(
        db, operation=SCRIPT_REPAIR, body=body,
        inputs=ChapterRepairInput(script_text=body.script_text, source_explanations=body.source_explanations,
                                 consistency=body.consistency),
        relation_type=SCRIPT_OPTIMIZATION_RELATION_TYPE, draft_type="text_optimization",
    )


async def rejected_repair(
    db: AsyncSession, task_id: str, project_id: str, chapter_id: str | None, draft_id: str | None, request_id: str,
) -> RejectedRepairRead:
    """按冻结的原项目、目标及提交凭据返回只读对照和当时的授权范围。"""
    if (chapter_id is None) == (draft_id is None):
        raise HTTPException(404, detail="Task not found")
    query = select(Task).join(Project, Project.id == Task.project_id).where(
        Task.id == task_id, Task.kind == SCRIPT_REPAIR.key, Task.status == TaskStatus.succeeded,
        Task.project_id == project_id,
    )
    if chapter_id is not None:
        query = query.join(Chapter, Chapter.id == Task.target_id).where(
            Task.target_type == SCRIPT_OPTIMIZATION_RELATION_TYPE, Task.target_id == chapter_id,
            Chapter.project_id == project_id,
        )
    else:
        query = query.where(Task.target_type == "text_optimization", Task.target_id == draft_id)
    task = await db.scalar(query)
    if not task or (task.id, task.project_id, task.target_id) != (task_id, project_id, chapter_id or draft_id):
        raise HTTPException(404, detail="Task not found")
    if task.initiator_user_id != request_initiator(db) or task.input_snapshot.get("agent_request_id") != request_id:
        raise HTTPException(404, detail="Task not found")
    await require_task_access(db, project_id, task_id=task.id, action="read")
    try:
        inputs = ChapterRepairInput.model_validate(task.input_snapshot["agent_input"]).model_dump(mode="json")
        result = CheckedRepair.model_validate(task.result)
        source, basis = inputs["script_text"], inputs["consistency"]
        validate_repair_input(source, basis, inputs["source_explanations"])
        scope = repair_scope(source, basis["issues"])
    except (HTTPException, ValueError, KeyError, TypeError, AttributeError) as exc:
        raise HTTPException(404, detail="Task not found") from exc
    versions = ("review_version", "policy_version", "explanation_version")
    if (result.rejection_reason != "outside_selection" or result.source_text != source
            or result.optimized_script_text or any(getattr(result, key) != basis[key] for key in versions)):
        raise HTTPException(404, detail="Task not found")
    rejected = result.rejected_text
    if not rejected or not rejected.strip() or "\x00" in rejected or scope.allows(rejected):
        raise HTTPException(404, detail="Task not found")
    return RejectedRepairRead(source_text=source, rejected_text=rejected,
                              selected_ranges=[SourceSpan(start=a, end=b) for a, b in scope.writable],
                              rejection_reason="outside_selection")


class AnalysisFollowup(BaseModel, extra='forbid'):
    """针对最近一次分析选择关联重试、更新依据或独立分析（会新增消耗，费用未知）。"""
    task_id: str
    intent: Literal['retry', 'revise', 'reanalyze_with_new_budget']
    accept_duplicate_charge: StrictBool = False


AnalysisScope = Literal['first', 'update', 'selection', 'identity', 'full', 'classification', 'identity_reading', 'references', 'story_facts', 'outline']
ANALYSIS_TITLES = {
    'script': '生成剧本候选', 'first': '分析原文', 'update': '更新分析', 'classification': '内容分类',
    'identity_reading': '全文身份初判', 'references': '逐处指代', 'story_facts': '剧情事实', 'outline': '章节大纲',
}


def _select_scope(inputs, body):
    """正式章与草稿使用同一专项开关，分别核对各自依据。"""
    inputs.outline_only = body.scope == 'outline'
    inputs.facts_only = body.scope == 'story_facts'
    inputs.references_only = body.scope == 'references'
    inputs.identity_only = body.scope == 'identity_reading'
    inputs.classification_only = body.scope == 'classification'
    inputs.suggestion = body.suggestion


class ScriptBoundaryDecision(BaseModel, extra='forbid'):
    """对指定候选中的一处场界作决定。"""
    task_id: str
    start: int = Field(strict=True, ge=0)
    placement: Literal['continue', 'split']


class SourceAnalysisRequest(TaskRetryRequest):
    """重新分析必须显式选择范围，位置按保存版本的 Unicode 码点计数。"""
    project_id: str | None = Field(None, description="仅供核对已有章节归属，不可切换项目")
    review_segments: bool = Field(False, exclude=True, description="首次或整章分析需分段时先返回 409 与预计范围，确认后置为 false 再提交")
    followup: AnalysisFollowup | None = None
    suggestion: str = Field(default='', max_length=2000)
    interactive: bool = False
    decision: SourceDecision | None = None
    fact_target: FactTarget | None = None
    rewrite: ScriptRewrite | None = None
    semantic: ScriptReview | None = None
    boundary: ScriptBoundaryDecision | None = None
    scope: Literal[*get_args(AnalysisScope), 'script'] = 'first'
    spans: list[SourceSpan] = []
    basis_version: str | None = None


async def admission_metadata(db, task_id):
    """首发与幂等回放均只展示原受理时的分段估计。"""
    plan = await db.scalar(select(Task.input_snapshot['source_plan']).where(Task.id == task_id))
    return {'source_plan': plan} if plan else None


def _analysis_request(body):
    """关联重试省略建议表示沿用，显式空串表示清空，判重时也须区分。"""
    excluded = {'project_id'} if isinstance(body, SourceAnalysisRequest) else set()
    request = body.model_dump(mode='json', exclude_defaults=True, exclude=excluded)
    if body.followup and body.followup.intent == 'retry' and 'suggestion' in body.model_fields_set:
        request['suggestion'] = body.suggestion
    return request


async def _guard_analysis_request(db, request_id, target_type, target_id):
    """草稿和正式章共用租户锁，防止换目标重复受理同一分析提交。"""
    from app.services.one_shot_agents import SOURCE_ANALYSIS

    await lock_model_settings(db)
    conflict = await db.scalar(select(Task.id).where(
        Task.kind == SOURCE_ANALYSIS.key,
        Task.input_snapshot['agent_request_id'].as_string() == request_id,
        (Task.target_type != target_type) | (Task.target_id != target_id),
    ).limit(1))
    if conflict:
        raise HTTPException(409, 'task_request_conflict')


async def submit_analysis(db, chapter_id, body: SourceAnalysisRequest, *, clue_project=None):
    """原文分析由服务端读取正式章节，重复请求沿用原任务。"""
    from app.services.chapters.analysis import basis
    from app.services.one_shot_agents import SOURCE_ANALYSIS
    from app.services.chapters.analysis_scope import authorize
    from app.services.one_shot_tasks import find_one_shot_request

    if not body.decision:
        await _guard_analysis_request(db, body.request_id, 'chapter_analysis', chapter_id)
    chapter = await _lock_task_chapter(db, chapter_id)
    if body.rewrite and any((body.scope != 'script', body.decision, body.boundary, body.interactive,
                             body.semantic, body.spans, body.followup and body.followup.intent == 'retry')):
        raise HTTPException(422, '请单独授权剧本重做')
    if body.semantic and any((body.scope != 'script', body.decision, body.boundary, body.interactive,
                              body.suggestion, body.followup and body.followup.intent == 'retry')):
        raise HTTPException(422, '请单独授权剧本语义核对')
    if body.boundary and (body.scope != 'script' or body.decision or body.followup and body.followup.intent == 'retry'):
        raise HTTPException(422, '仅剧本候选可核对场界')
    if body.fact_target and body.scope != 'story_facts':
        raise HTTPException(422, '仅剧情事实可指定事实目标')
    if 'project_id' in body.model_fields_set and body.project_id != chapter.project_id:
        raise HTTPException(422, '章节不能更换项目')
    if body.decision:
        if any((body.suggestion, body.scope != 'first', body.spans, body.basis_version, body.interactive, body.followup)):
            raise HTTPException(422, '答复不能改变授权范围')
        return await TaskService(db).answer_source(chapter, body.decision, request_id=body.request_id)
    request = dict(operation=SOURCE_ANALYSIS, target_type='chapter_analysis', target_id=chapter.id,
                   request_id=body.request_id, request_payload=_analysis_request(body))
    if prior := await find_one_shot_request(db, **request):
        return prior
    if body.scope == 'first':
        from app.schemas.studio.projects import ChapterRead

        version = ChapterRead.model_validate(chapter).basis_version
        if body.basis_version is not None and body.basis_version != version:
            raise HTTPException(409, '请重新核对章节与分析范围')
        request['snapshot_metadata'] = dict(first_basis_version=version)
    if not chapter.raw_text.strip():
        raise HTTPException(422, '请先填写章节原文')
    inputs = basis(chapter)
    if body.scope in ('story_facts', 'outline'):
        from app.services.chapters.story_analysis import fact_basis
        inputs.prior = fact_basis(chapter.understanding or {}, outline=body.scope == 'outline')
    _select_scope(inputs, body)
    if inputs.references_only and chapter and chapter.raw_text == inputs.raw_text:
        from app.services.chapters.reference_reading import previous_references
        inputs.prior = {**inputs.prior, **previous_references(chapter.understanding or {})}
    if inputs.identity_only and clue_project == chapter.project_id:
        inputs.clue_project = clue_project
    if inputs.identity_only and chapter and chapter.raw_text == inputs.raw_text:
        inputs.prior['identity_reading'] = (chapter.understanding or {}).get('identity_reading', {}).get('identities', [])
    if inputs.identity_only and chapter and (chapter.understanding or {}).get('confirmations'):
        inputs.prior['confirmations'] = (chapter.understanding or {})['confirmations']
    if body.rewrite:
        from app.schemas.studio.projects import ChapterRead
        if body.basis_version != ChapterRead.model_validate(chapter).basis_version:
            raise HTTPException(409, '请重新核对章节与剧本范围')
        inputs.script_basis = body.basis_version
        if body.rewrite.selection:
            from app.services.structured_script.rewrite import verify_sources
            verify_sources(body.rewrite, chapter.raw_text)
        inputs.rewrite = body.rewrite
    else:
        inputs.authorized = authorize(chapter, body)
    if body.semantic:
        from app.services.structured_script.semantic import authorize_review
        authorize_review(inputs, body)
    elif body.scope == 'script' and not body.rewrite:
        from app.services.chapters.reference_reading import script_references

        state = chapter.understanding or {}
        if (chapter.understanding_unsaved or not state.get('identity_reading', {}).get('complete')
                or len(inputs.authorized) != 1):
            raise HTTPException(409, '请先保存全文身份并选择连续的剧本转换范围')
        from app.services.structured_script.guidance import authorized_guidance
        inputs.script_basis = body.basis_version
        inputs.script_guidance = list(authorized_guidance(chapter, inputs.authorized[0]))
        if body.boundary:
            inputs.script_resume = await _boundary_source(db, chapter, inputs, body.boundary)
        inputs.prior = script_references(state, inputs.raw_text)
    if inputs.facts_only or inputs.outline_only:
        require_fact_sources(inputs, body.fact_target, chapter.project_id, clue_project)
        if inputs.prior.get('project_checks'):
            from app.services.chapters.history import verify_reading
            await verify_reading(db, chapter.project_id, clue_project, inputs.prior)
    if inputs.classification_only and body.followup and body.followup.intent == 'revise':
        await _continue_classification(db, body, inputs, 'chapter_analysis', chapter.id)
    first_done = body.scope == 'first' and (chapter.understanding or {}).get('analyzed')
    retry = body.followup and body.followup.intent == 'retry'
    if first_done or retry:
        from app.schemas.studio.projects import ChapterRead
        from app.core.contracts.source_analysis import AnalysisInput

        parent = await db.get(Task, body.followup.task_id) if retry else None
        version = ChapterRead.model_validate(chapter).basis_version
        if (parent and parent.target_id == chapter.id and parent.target_type == 'chapter_analysis'
                and (parent.execution_state or {}).get('partial_basis_version') == version):
            require_task_initiator(db, parent)
            # 仅复用同范围局部采用前的输入。当前版本和范围仍须通过本次授权校验。
            original = AnalysisInput.model_validate(parent.input_snapshot['agent_input'])
            keys = ('authorized', 'script_basis', 'semantic', 'rewrite', 'classification_only', 'references_only', 'outline_only', 'facts_only', 'fact_target', 'identity_only', 'clue_project')
            if any(getattr(original, key) != getattr(inputs, key) for key in keys):
                raise HTTPException(409, '分析范围已变化，请重新确认')
            if 'suggestion' in body.model_fields_set and body.suggestion != original.suggestion:
                raise HTTPException(409, '重试不能改变本次生成建议')
            inputs = original
            request.setdefault('snapshot_metadata', {})['partial_basis_version'] = version
        elif first_done:
            raise HTTPException(409, '本章已有分析结果')
    if body.review_segments:
        request.setdefault('snapshot_metadata', {})['review_segments'] = True
    return await submit_one_shot_task(db, **request, inputs=inputs, metadata={'chapter_id': chapter.id},
                                      project_id=chapter.project_id, reject_active=True,
                                      title='剧本局部重做' if body.rewrite else '剧本语义核对' if body.semantic else ANALYSIS_TITLES.get(body.scope, '重新分析'))


def require_fact_sources(inputs, target, project_id, clue_project):
    """不替用户追加分类或身份任务。缺上游时在受理前说明原因。"""
    if inputs.prior.get('project_checks'):
        if clue_project != project_id:
            raise HTTPException(403, '无权读取故事资料')
        inputs.clue_project = clue_project
    inputs.fact_target = target
    if target and target.span:
        span = target.span
        if span.end > len(inputs.raw_text) or not inputs.raw_text[span.start:span.end].strip():
            raise HTTPException(422, '事实目标超出本稿或没有内容')

    def valid(row):
        return not row.get('needs_review') and inputs.raw_text[row['start']:row['end']] == row['excerpt']

    from app.services.chapters.analysis_scope import gaps

    # 选段外的有效分类仅供阅读。局部排除也优先于整段剧情分类。
    left, right = (target.span.start, target.span.end) if target and target.span else (0, len(inputs.raw_text))
    excluded = [row for row in inputs.classifications
                if not inputs.outline_only and '剧情事实' in row.get('exclude', [])]
    ranges = [(max(left, row['start']), min(right, row['end'])) for row in inputs.classifications
              if valid(row) and not row.get('question') and row['category'] in ('剧情正文', '背景设定')]
    if not any(gaps(inputs.raw_text, excluded, ranges)):
        scope = '选段' if target and target.span else ''
        raise HTTPException(422, f'请先核对{scope}剧情事实所需的内容分类')
    if inputs.outline_only:
        if not any(map(valid, inputs.prior.get('identity_reading', []))):
            raise HTTPException(422, '请先核对本章全文身份')
        if missing := next(gaps(inputs.raw_text, inputs.classifications, inputs.authorized), None):
            start, end = missing
            raise HTTPException(422, f'仅有片段分类，请先补齐本章内容分类（原文第 {start + 1} 至 {end} 字）')
        from app.services.chapters.outline import outline_facts
        if not any(outline_facts(inputs)):
            raise HTTPException(422, '请先核对本章剧情事实')
    identities = [*inputs.identities, *inputs.prior.get('identity_reading', [])]
    if target and target.identity_id and not any(valid(row) and row['id'] == target.identity_id for row in identities):
        raise HTTPException(422, '补查对象不属于本稿或需要复核')
    if not any(map(valid, identities)):
        raise HTTPException(422, '请先核对剧情事实所需的故事身份')


class DraftAnalysisRequest(TaskRetryRequest):
    """本地草稿只提交分析所需的依据。"""
    review_segments: bool = Field(False, exclude=True, description="首次或整章分析需分段时先返回 409 与预计范围，确认后置为 false 再提交")
    followup: AnalysisFollowup | None = None
    project_id: str
    chapter_id: str | None = None
    suggestion: str = Field(default='', max_length=2000)
    fact_target: FactTarget | None = None
    scope: Literal[*get_args(AnalysisScope), 'script'] = 'first'
    spans: list[SourceSpan] = []
    previous_task_id: str | None = None
    draft_id: UUID
    raw_text: str
    source_explanations: list[SourceExplanation] = []
    source_classifications: list[SourceClassification] = []
    source_identities: list[SourceIdentity] = []


async def _continue_classification(db, body, inputs, target_type, target, snapshot=None):
    """仅从原操作的有效分类扣除覆盖。旧任务归属和当前版本先于复用校验。"""
    from app.services.chapters.analysis_scope import automatic_classification, gaps
    from app.services.chapters.revision import relocate

    previous = await db.get(Task, body.followup.task_id)
    if (not previous or previous.target_removed or (previous.target_type, previous.target_id) != (target_type, target)):
        raise HTTPException(409, '请核对原分类任务')
    require_task_initiator(db, previous)
    if snapshot and any(previous.input_snapshot.get(key) != snapshot.get(key)
                        for key in ('last_restoration', 'draft_basis_version')):
        raise HTTPException(409, '草稿对应的正式章节已变化，请重新确认')
    old = previous.input_snapshot['agent_input']
    if not old.get('classification_only') or previous.status != TaskStatus.succeeded:
        return
    changed = [note for source, other in ((old['explanations'], inputs.explanations),
                                          (inputs.explanations, old['explanations']))
               for note in source if note not in other]
    if (old.get('suggestion', '') != inputs.suggestion or old['decisions'] != inputs.decisions
            or changed and (old['raw_text'] != inputs.raw_text or any(n.get('start') is None for n in changed))):
        return
    if target_type == 'chapter_draft_analysis':
        prior = relocate({'classifications': previous.result['classifications']}, old['raw_text'], inputs.raw_text)
        manual = [r for r in inputs.classifications if not automatic_classification(r)]
        kept = [r for r in prior['classifications'] if automatic_classification(r) and not r.get('needs_review')
                and not any(m['start'] < r['end'] and r['start'] < m['end'] for m in manual)]
        inputs.classifications = sorted(manual + kept, key=lambda r: r['start'])
    # 保留正式章完整受理依据用于交付核验，仅在计算待查范围时排除受解释影响的自动项。
    valid = [row for row in inputs.classifications if not automatic_classification(row)
             or not any(n['start'] < row['end'] and row['start'] < n['end'] for n in changed)]
    inputs.authorized = list(gaps(inputs.raw_text, valid, inputs.authorized))
    if not inputs.authorized:
        raise HTTPException(409, '当前分类已覆盖原文，无需继续')


async def submit_draft_analysis(db, body: DraftAnalysisRequest, *, clue_project=None):
    """仅冻结任务输入，不建立服务端编辑草稿。"""
    from app.services.chapters.analysis import basis
    from app.services.chapters.history import last_restoration, verify_reading
    from app.services.one_shot_agents import SOURCE_ANALYSIS

    if not body.raw_text.strip():
        raise HTTPException(422, '请先填写章节原文')
    owner = body.model_dump(mode='json', include={'project_id', 'chapter_id', 'draft_id'})
    target = sha256(str(owner).encode()).hexdigest()
    await _guard_analysis_request(db, body.request_id, 'chapter_draft_analysis', target)
    await require_project(db, body.project_id, "execute", lock=True)
    chapter = await _lock_task_chapter(db, body.chapter_id) if body.chapter_id is not None else None
    if chapter and chapter.project_id != body.project_id:
        raise HTTPException(404, '章节不存在')
    notes = [row.model_dump() for row in body.source_explanations]
    validate_explanations(notes, body.raw_text)
    if body.fact_target and body.scope != 'story_facts':
        raise HTTPException(422, '仅剧情事实可指定事实目标')
    draft = Chapter(raw_text=body.raw_text, source_explanations=notes,
                    understanding={'classifications': [row.model_dump() for row in body.source_classifications],
                                   'identities': [row.model_dump() for row in body.source_identities]},
                    manual_decisions=chapter.manual_decisions if chapter else [])
    from app.services.chapters.analysis_scope import authorized_ranges
    inputs = basis(draft, chapter)
    inputs.authorized = authorized_ranges(draft, body)
    _select_scope(inputs, body)
    if inputs.references_only and chapter and chapter.raw_text == inputs.raw_text:
        from app.services.chapters.reference_reading import previous_references
        inputs.prior = {**inputs.prior, **previous_references(chapter.understanding or {})}
    if inputs.identity_only and clue_project == body.project_id:
        inputs.clue_project = clue_project
    if inputs.identity_only and chapter:
        from app.services.chapters.revision import relocate
        current = relocate(chapter.understanding or {}, chapter.raw_text, inputs.raw_text)
        inputs.prior['identity_reading'] = current.get('identity_reading', {}).get('identities', [])
        if current.get('confirmations'):
            inputs.prior['confirmations'] = current['confirmations']
    restoration = await last_restoration(db, chapter.id) if chapter else None
    snapshot = {'last_restoration': restoration}
    if body.review_segments:
        snapshot['review_segments'] = True
    if chapter:
        from app.schemas.studio.projects import ChapterRead
        snapshot['draft_basis_version'] = ChapterRead.model_validate(chapter).basis_version
    request = _analysis_request(body) if (
        body.followup or body.previous_task_id or body.scope != 'first') else None
    previous = None
    revision = inputs.classification_only and body.followup and body.followup.intent == 'revise'
    if body.previous_task_id or revision:
        # 查回原受理不重新使用上游成果。只有新提交才按当前版本和项目资料重新核对。
        if replay := await find_one_shot_request(
            db, operation=SOURCE_ANALYSIS, request_id=body.request_id, request_payload=request,
            target_type='chapter_draft_analysis', target_id=target,
        ):
            return replay
    if revision:
        await _continue_classification(db, body, inputs, 'chapter_draft_analysis', target, snapshot)
    if body.previous_task_id:
        previous = await db.get(Task, body.previous_task_id)
        if (not previous or previous.target_removed or not inputs.authorized
                or (previous.target_type, previous.target_id) != ('chapter_draft_analysis', target)
                or previous.status != TaskStatus.succeeded):
            raise HTTPException(409, '草稿分析归属或依据不符')
        require_task_initiator(db, previous)
        if previous.input_snapshot.get('draft_basis_version') != snapshot.get('draft_basis_version'):
            raise HTTPException(409, '草稿分析依据已变化，请重新核对')
        if previous.input_snapshot.get('last_restoration') != restoration:
            raise HTTPException(409, '本章已恢复历史，请重新核对分析')
        if previous.result.get('classifications') != inputs.classifications:
            raise HTTPException(409, '草稿分类已变化，请重新核对')
        if reading := previous.result.get('identity_reading'):
            await verify_reading(db, body.project_id, clue_project, reading)
        if inputs.references_only:
            from app.services.chapters.reference_reading import previous_references
            inputs.prior = {**inputs.prior, **previous_references(previous.result)}
        if inputs.identity_only and previous.result.get('identity_reading'):
            inputs.prior['identity_reading'] = previous.result['identity_reading']['identities']
        old = previous.input_snapshot['agent_input']
        if any(old[key] != getattr(inputs, key) for key in ('raw_text', 'identities', 'explanations', 'decisions')):
            raise HTTPException(409, '草稿分析归属或依据不符')
    if body.scope == 'identity':
        from app.services.chapters.analysis_scope import verify_identity_positions
        state = previous.result if previous else {}
        if not previous and chapter and chapter.raw_text == inputs.raw_text:
            state = chapter.understanding or {}
        verify_identity_positions(inputs.raw_text, inputs.identities, state, body)
    if body.scope == 'script':
        from app.services.chapters.reference_reading import script_references
        state = previous.result if previous else {}
        if (chapter or not state.get('identity_reading', {}).get('complete')
                or len(inputs.authorized) != 1 or state.get('classifications') != inputs.classifications):
            raise HTTPException(409, '请先核对新建稿的全文身份与剧本转换范围')
        # 新建稿没有正式章节版本，以提交时仍须共同采用的分析任务为依据。
        inputs.script_basis = previous.id
        inputs.prior = script_references(state, inputs.raw_text)
    if inputs.facts_only or inputs.outline_only:
        from app.services.chapters.story_analysis import draft_fact_basis, fact_basis
        if previous:
            inputs.prior = draft_fact_basis(previous.result, chapter, inputs.raw_text,
                                            outline=body.scope == 'outline')
        elif chapter and chapter.raw_text == inputs.raw_text and basis(chapter).explanations == inputs.explanations:
            inputs.prior = fact_basis(chapter.understanding or {}, outline=body.scope == 'outline')
        else:
            inputs.prior = {}
        require_fact_sources(inputs, body.fact_target, body.project_id, clue_project)
        if inputs.outline_only and not previous:
            await verify_reading(db, body.project_id, clue_project, inputs.prior)
    return await submit_one_shot_task(
        db, operation=SOURCE_ANALYSIS, inputs=inputs, request_id=body.request_id,
        target_type='chapter_draft_analysis', target_id=target, project_id=body.project_id,
        request_payload=request,
        metadata=owner, reject_active=True, snapshot_metadata=snapshot,
        title=ANALYSIS_TITLES.get(body.scope, '重新分析'))


async def _boundary_source(db, chapter, inputs, decision):
    """只接受当前依据、相同授权范围的本章交付，正文及待处理片段均从任务取回。"""
    task = await db.get(Task, decision.task_id)
    if (not task or task.target_removed or task.status != 'succeeded'
            or (task.target_type, task.target_id, task.project_id) != ('chapter_analysis', chapter.id, chapter.project_id)):
        raise HTTPException(409, '剧本候选不可用')
    require_task_initiator(db, task)
    result = task.result or {}
    candidate = result.get('script_candidate') or {}
    proof = candidate.get('conversion') or {}
    waits = result.get('script_waits') or []
    if (proof.get('basis_version') != inputs.script_basis
            or [[proof.get('start'), proof.get('end')]] != inputs.authorized
            or not any(w['start'] == decision.start and w.get('segment') for w in waits)):
        raise HTTPException(409, '剧本候选或等待范围已变化，请重新核对')
    return dict(candidate=candidate, waits=waits, repairs=result.get('script_repairs', []),
                decision=decision.model_dump())
