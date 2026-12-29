"""Chapter CRUD（从 projects.py 拆分）。"""

from __future__ import annotations

from json import dumps
from typing import Literal
from uuid import UUID, uuid5

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.routes.studio.story_identities import StoryAccess, story_access
from app.api.tenant import get_tenant_db
from app.api.workbench import workbench_db
from app.core.permissions import Action
from app.core.tenant_access import TenantAsyncSession
from app.services.llm.settings_lock import lock_model_settings
from app.services.studio.project_access import allows_story, allows_chapter, allows_project, require_chapter, require_project
from app.core.contracts.directing.storyboard_interaction import StoryboardAnswer
from app.models.studio import Chapter
from app.models.directing import Sequence
from app.schemas.studio import chapter_batches
from app.schemas.studio.shooting_plans import PromptReplaceRequest, PromptReplaceReceipt
from app.schemas.studio.shooting_plans import IncrementReceipt, PromptFillRequest, PromptFillReview, PromptFillReceipt
from app.schemas.studio.shooting_plans import VideoConfigReview, VideoConfigRequest, VideoConfigReceipt, DeliveryUndoReceipt
from app.schemas.studio.shooting_plans import WithdrawShotRequest, ShotWithdrawal
from app.schemas.studio.shooting_plans import FirstDeliveryRequest, FirstDeliveryReceipt, DesignUpdateRequest, DesignUpdateReceipt
from app.schemas.studio.shooting_plans import DynamicExpansion, DynamicUpdateRequest, DynamicUpdateReceipt
from app.core.contracts.directing.common import Role
from app.services.chapters import plan_delivery
from app.schemas.studio.shooting_plans import PlanCopy, PlanEditorRequest, PlanEditorRead, PlanSave, PlanSummary, PlanRead, PlanSync, PlanSyncResult
from app.services.chapters.local_cast import show_cast
from app.services.chapters.plan_look_photos import show_photos
from app.schemas.plan_assistant import PlanDiscussion, PlanExchange
from app.services.chapters import plan_assistant
from app.services.chapters import plan_copy, plan_deletion, shooting_plans, plan_editor, plan_sync
from app.services.chapters.plan_direction import DirectionRequest, submit_direction
from app.schemas.studio.production_objects import ProductionObject
from app.schemas.studio import chapter_sources
from app.schemas.studio import chapter_updates
from app.schemas.common import ApiResponse, PaginatedData, created_response, empty_response, paginated_response, success_response
from app.services.chapters import analysis_batches, chapter_deletion, project_updates
from app.services.chapters import fact_use, project_impacts, history, identity_group, identity_outline, new_project_identity, project_differences, storyboard_duplicates, storyboard_undo
from app.services.common import (
    entity_not_found,
)
from app.schemas.studio.projects import ChapterCreate, ChapterRead, ChapterSave, ChapterUpdate, IdentityImpact
from app.schemas.task import TaskCreatedRead, TaskRetryRequest
from app.schemas.generation_canvas import CanvasRead, CanvasRename, CanvasSaved, ChapterCanvasBasis, ChapterCanvasSummary
from app.services.chapters.canvases import PAGE_SIZE, canvas_basis, canvas_counts, chapter_canvas_page, create_chapter_canvas, delivered_store, has_shooting_plan
from app.services.chapters.storyboard_abandonment import Abandonment, abandonment
from app.services.chapters import draft_analysis, storyboard_candidates, storyboard_context, storyboard_delivery, storyboard_generation, storyboard_objects, storyboard_sync, storyboards
from app.services.chapters import tasks as chapter_tasks, storyboard_identity, storyboard_note_extraction

router = APIRouter()


@router.post(
    "/{chapter_id}/simplification/tasks/{task_id}/retry",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="retry_chapter_simplification_task",
    responses={409: {"description": "重试条件不满足。原执行依据缺失或外发尚未核实时，请勿重复提交。"}},
)
async def retry_chapter_simplification_task(
    chapter_id: str, task_id: str, body: TaskRetryRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """沿用原先受理的章节精简输入创建新任务。

    409 task_retry_basis_unavailable 表示原执行依据不可用，请核对当前原文后另行发起。
    409 dispatch_pending 表示仍有外发未核实，请先查询原任务并等待确认，避免重复计费。
    """
    return created_response(await chapter_tasks.retry_chapter_simplification_task(db, chapter_id, task_id, body))


@router.get(
    "",
    response_model=ApiResponse[PaginatedData[ChapterRead]],
    summary="章节列表（分页）",
)
async def list_chapters(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
    project_id: str | None = Query(None, description="按项目过滤"),
    q: str | None = Query(None, description="关键字，过滤 title/summary"),
    first_index: int | None = Query(None, ge=1, description="起始章，含本章"),
    last_index: int | None = Query(None, ge=1, description="结束章，含本章"),
    order: str | None = Query(None, description="排序字段"),
    is_desc: bool = Query(False, description="是否倒序"),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
) -> ApiResponse[PaginatedData[ChapterRead]]:
    if project_id is not None:
        await require_project(db, project_id, "read")
    items, total, counts, sequence_count_by_chapter = await identity_outline.chapter_page(
        db, project_id, q, first_index, last_index, order, is_desc, page, page_size)
    pending = await shooting_plans.undelivered_counts(db, [item.id for item in items])
    return paginated_response(
        [
            ChapterRead.model_validate(x).model_copy(update={
                "sequence_count": sequence_count_by_chapter.get(x.id, 0), "canvas_count": counts.get(x.id, 0),
                "undelivered_count": pending.get(x.id, 0),
            })
            for x in items
        ],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get("/drafts/creation-access", operation_id="check_chapter_creation")
async def check_chapter_creation(
    project_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[str | None]:
    """核实建章资格，返回区分同号项目的本机暂存范围。该标识不授予写入权限。"""
    project = await require_project(db, project_id, "create")
    return success_response(project.draft_instance_id)


@router.post("/identity-preview", operation_id="new_chapter_identity_preview")
async def new_identity_preview(body: ChapterCreate, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
                               access: StoryAccess = Depends(story_access)) -> ApiResponse[IdentityImpact]:
    """预演新章节草稿，不创建章节。"""
    return success_response(await history.preview_creation(db, body, access.readable_project))


@router.post(
    "",
    response_model=ApiResponse[ChapterRead],
    status_code=status.HTTP_201_CREATED,
    summary="创建章节",
)
async def create_chapter(
    body: ChapterCreate,
    access: StoryAccess = Depends(story_access),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ChapterRead]:
    return created_response(await history.create(db, body, access.readable_project))


@router.get("/{chapter_id}/receipts/{request_id}", operation_id="chapter_save_receipt")
async def chapter_save_receipt(chapter_id: str, request_id: str,
                               db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[ChapterRead | None]:
    """查询原提交结果，未提交时返回空值。"""
    result = await history.receipt(db, chapter_id, request_id)
    if result is not None:
        await require_chapter(db, chapter_id, "read")
    return success_response(result)


async def _require_project_story_read(db: TenantAsyncSession, project_id: str) -> None:
    """项目范围的只读查询同时核实项目访问和故事资料读取权限。"""
    await require_project(db, project_id, "read")
    if not await allows_story(db, project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")


@router.get("/project-suggestions", operation_id="project_suggestions")
async def project_suggestions(
    project_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_updates.ProjectDifference]]:
    """集中核对各章的正式项目建议。"""
    await _require_project_story_read(db, project_id)
    return success_response(await project_differences.project_suggestions(db, project_id))


@router.post("/{chapter_id}/suggestion-decisions", operation_id="decide_suggestion")
async def decide_suggestion(
    request: Request,
    chapter_id: str, project_id: str, choice: chapter_updates.SuggestionChoice,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    """处理当前正式建议，仅在主动采用时写入项目事实。"""
    chapter = await _update_scope(db, chapter_id, project_id, chapter_action="read", story_update=True)
    await project_differences.decide(db, chapter, choice)
    if observe := getattr(request.app.state, "trace_project", None):
        observe(choice.action)
    return success_response(None)


@router.get("/{chapter_id}/identity-proposals", operation_id="identity_proposals")
async def identity_proposals(
    chapter_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_updates.IdentityProposal]]:
    """读取尚未关联的正式章内身份。"""
    chapter = await require_chapter(db, chapter_id, "read")
    if not await allows_story(db, chapter.project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    return success_response(await new_project_identity.proposals(db, chapter))


@router.post("/{chapter_id}/identity-proposals", operation_id="create_project_identity")
async def create_project_identity(
    chapter_id: str, project_id: str, choice: chapter_updates.CreateIdentity,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[str]:
    """主动选择正式章稿中的一人及其属性，新建并关联。"""
    chapter = await _update_scope(db, chapter_id, project_id, chapter_action="update", story_update=True)
    return success_response(await new_project_identity.create(db, chapter, choice))


@router.get("/{chapter_id}/identity-group", operation_id="identity_dependencies")
async def identity_dependencies(
    chapter_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_updates.DependentProposal]]:
    """读取新身份可一并确认的角色与关系。"""
    chapter = await require_chapter(db, chapter_id, "read")
    if not await allows_story(db, chapter.project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    return success_response(await identity_group.dependencies(db, chapter))


@router.post("/{chapter_id}/identity-group", operation_id="create_identity_group")
async def create_identity_group(
    chapter_id: str, project_id: str, choice: chapter_updates.IdentityGroup,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, str]]:
    """同一事务中确认所选身份、角色与关系。"""
    chapter = await _update_scope(db, chapter_id, project_id, chapter_action="update", story_update=True)
    return success_response(await identity_group.create(db, chapter, choice))


async def _update_scope(db, chapter_id, project_id, *, chapter_action="read", story_update=False):
    await require_project(db, project_id, "read", lock=True)
    chapter = await require_chapter(db, chapter_id, chapter_action, lock=True)
    if (chapter.project_id != project_id or not await allows_story(db, project_id, "read")
            or (story_update and not await allows_story(db, project_id, "update"))):
        raise HTTPException(403, "无权核对项目更新")
    return chapter


@router.post("/{chapter_id}/project-updates", operation_id="publish_chapter_updates")
async def publish_chapter_updates(
    request: Request,
    chapter_id: str, project_id: str, body: chapter_updates.ProjectUpdates,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[chapter_updates.UpdateReceipt]:
    """按请求识别原提交，分别确认独立项与依赖组。"""
    chapter = await _update_scope(db, chapter_id, project_id, chapter_action="update", story_update=True)
    observe = getattr(request.app.state, "trace_project", None)
    return success_response(await project_updates.receipt(db, chapter, body.request_id, body, observe=observe))


@router.get("/{chapter_id}/project-updates/{request_id}", operation_id="chapter_update_receipt")
async def chapter_update_receipt(
    chapter_id: str, project_id: str, request_id: UUID,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[chapter_updates.UpdateReceipt]:
    """核实原提交及当前章史，不再次执行更新。"""
    chapter = await _update_scope(db, chapter_id, project_id)
    return success_response(await project_updates.receipt(db, chapter, request_id))


@router.get("/{chapter_id}/project-differences", operation_id="chapter_project_differences")
async def chapter_project_differences(
    chapter_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_updates.ProjectDifference]]:
    """查阅已保存章节与当前项目资料的差异。"""
    chapter = await require_chapter(db, chapter_id, "read")
    if not await allows_story(db, chapter.project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    return success_response(await project_differences.differences(db, chapter))


@router.post("/{chapter_id}/draft-differences", operation_id="chapter_draft_differences")
async def chapter_draft_differences(
    request: Request,
    chapter_id: str, body: ChapterUpdate, access: StoryAccess = Depends(story_access),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_updates.ProjectDifference]]:
    """用编辑稿试算项目差异，正式提交仍按保存成功的具体版本核对。"""
    chapter = await require_chapter(db, chapter_id, "update")
    if not await allows_chapter(db, chapter, "read") or not await allows_story(db, chapter.project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    draft = await history.proposed_content(db, chapter, body, access.readable_project)
    rows = await project_differences.differences(db, chapter, draft=draft)
    if observe := getattr(request.app.state, "trace_project", None):
        observe("试算差异", differences=len(rows))
    return success_response(rows)


@router.get("/project-impacts", operation_id="project_chapter_impacts")
async def project_chapter_impacts(
    project_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_batches.ChapterImpact]]:
    """核对当前项目变化影响的正式章内判断，不启动更新。"""
    await _require_project_story_read(db, project_id)
    return success_response(await project_impacts.chapter_impacts(db, project_id))


@router.post("/analysis-batches", operation_id="start_chapter_batch", status_code=201)
async def start_chapter_batch(
    project_id: str, body: chapter_batches.BatchRequest, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_batches.BatchChapter]]:
    """核对范围后一次受理本批任务。"""
    if not await allows_story(db, project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    return created_response(await analysis_batches.start(db, project_id, body))


@router.post("/analysis-batches/control", operation_id="control_chapter_batch")
async def control_chapter_batch(
    project_id: str, body: chapter_batches.BatchControl, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_batches.BatchChapter]]:
    """停止或继续指定批次的全部或部分章节。"""
    if not await allows_story(db, project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    return success_response(await analysis_batches.control(db, project_id, body))


@router.post("/analysis-batches/retry", operation_id="retry_chapter_batch")
async def retry_chapter_batch(
    project_id: str, body: chapter_batches.BatchRetry, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_batches.BatchChapter]]:
    """仅重试所选失败章仍未完成的核对。"""
    if not await allows_story(db, project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    return success_response(await analysis_batches.retry(db, project_id, body))


@router.get("/analysis-batches", operation_id="read_chapter_batches")
async def read_chapter_batches(
    project_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[chapter_batches.BatchChapter]]:
    """重开本人的多章核对进度。"""
    await _require_project_story_read(db, project_id)
    return success_response(await analysis_batches.progress(db, project_id))


@router.get("/identity-outline", operation_id="identity_outline_chapters")
async def identity_outline_chapters(
    project_id: str, identity_id: UUID,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
    first_index: int | None = Query(None, ge=1),
    last_index: int | None = Query(None, ge=1),
    q: str | None = Query(None, description="章节标题或摘要"),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=20),
) -> ApiResponse[PaginatedData[chapter_sources.OutlineMatch]]:
    """按当前项目身份读取正式大纲中直接引用该身份的剧情。"""
    await _require_project_story_read(db, project_id)
    items, total = await identity_outline.filter_chapters(
        db, project_id, identity_id, q, first_index, last_index, page, page_size)
    return paginated_response(items, page=page, page_size=page_size, total=total)


@router.get("/{chapter_id}/outline-changes", operation_id="chapter_outline_changes")
async def chapter_outline_changes(
    chapter_id: str, project_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict]:
    """从项目大纲追查最新正式保存的事件与变化依据。"""
    chapter = await require_chapter(db, chapter_id, "read")
    if chapter.project_id != project_id or not await allows_story(db, project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    return success_response(await fact_use.outline_changes(db, chapter))


@router.get("/saved-source", operation_id="saved_chapter_source")
async def saved_chapter_source(
    project_id: str, chapter_index: int = Query(ge=1), event: int = Query(ge=1),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[fact_use.FactUse]:
    """按项目章序和事件序号（均从一开始）查证最新正式保存的一项行动。"""
    await _require_project_story_read(db, project_id)
    chapter = await db.scalar(select(Chapter).where(
        Chapter.project_id == project_id, Chapter.index == chapter_index))
    if chapter is None or chapter.project_id != project_id:
        return success_response(fact_use.FactUse(status="无匹配"))
    if not await allows_chapter(db, chapter, "read"):
        raise HTTPException(403, "无权读取章节原文")
    return success_response(await fact_use.read_use(db, chapter, "saved", event - 1, "action", None))


@router.get(
    "/{chapter_id}",
    response_model=ApiResponse[ChapterRead],
    summary="获取章节",
)
async def get_chapter(
    chapter_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ChapterRead]:
    obj = await require_chapter(db, chapter_id, "read")
    count_stmt = select(func.count(Sequence.id)).where(Sequence.chapter_id == chapter_id, Sequence.is_current.is_(True))
    res = await db.execute(count_stmt)
    sequence_count = int(res.scalar() or 0)
    counts = await canvas_counts(db, [chapter_id])
    pending = await shooting_plans.undelivered_counts(db, [chapter_id])
    return success_response(ChapterRead.model_validate(obj).model_copy(update={
        "sequence_count": sequence_count, "canvas_count": counts.get(chapter_id, 0),
        "undelivered_count": pending.get(chapter_id, 0),
        "has_shooting_plan": await has_shooting_plan(db, chapter_id),
    }))


@router.get("/{chapter_id}/fact-use", operation_id="chapter_fact_use")
async def chapter_fact_use(
    chapter_id: str, use: Literal["current", "saved"], purpose: Literal["action", "return", "knowledge"],
    event: int = Query(ge=0), person: str | None = None,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[fact_use.FactUse]:
    """按所选版本内的事件下标读取依据。知情还须指定该版章内人物身份。"""
    chapter = await require_chapter(db, chapter_id, "read")
    return success_response(await fact_use.read_use(db, chapter, use, event, purpose, person))


@router.get("/{chapter_id}/history", operation_id="chapter_history")
async def chapter_history(chapter_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[list[history.ChapterRecord]]:
    """按正式保存时间倒序查看章节只读记录。"""
    await require_chapter(db, chapter_id, "read")
    return success_response(await history.records(db, chapter_id))


@router.get("/{chapter_id}/history/{record_id}/draft", operation_id="chapter_history_draft")
async def chapter_history_draft(
    chapter_id: str, record_id: int, project_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[history.ChapterRecord]:
    """重新核实整条恢复的资格，只返回本章记录，不授权后续保存或执行。"""
    chapter = await require_chapter(db, chapter_id, "update")
    if chapter.project_id != project_id:
        raise HTTPException(404, entity_not_found("Chapter"))
    return success_response(await history.draft_record(db, chapter_id, record_id))


@router.post("/{chapter_id}/identity-preview", operation_id="chapter_identity_preview")
async def identity_preview(chapter_id: str, body: ChapterUpdate, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
                           access: StoryAccess = Depends(story_access)) -> ApiResponse[IdentityImpact]:
    """仅在章节副本上预览改稿影响。指定身份调整时同时返回确认依据。"""
    await require_chapter(db, chapter_id, "update")
    return success_response(await history.preview_update(db, chapter_id, body, access.readable_project))


@router.post("/{chapter_id}/source-preview", operation_id="chapter_source_preview")
async def chapter_source_preview(
    chapter_id: str, body: ChapterUpdate, access: StoryAccess = Depends(story_access),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[chapter_sources.DeletionPreview]:
    """只预览本次正式修改将失去最后支持的事实。"""
    chapter = await require_chapter(db, chapter_id, "update")
    draft = await history.proposed_content(db, chapter, body, access.readable_project)
    return success_response(await chapter_deletion.save_sources(db, chapter, draft))


@router.patch(
    "/{chapter_id}",
    response_model=ApiResponse[ChapterRead],
    summary="更新章节",
)
async def update_chapter(
    chapter_id: str,
    body: ChapterSave,
    access: StoryAccess = Depends(story_access),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ChapterRead]:
    await require_chapter(db, chapter_id, "update", lock=True)
    return success_response(await history.update_chapter(db, chapter_id, body, access.readable_project))


@router.get("/{chapter_id}/deletion-preview", operation_id="chapter_deletion_preview")
async def chapter_deletion_preview(
    chapter_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[chapter_sources.DeletionPreview]:
    """核对本章删除将影响的项目依据。"""
    chapter = await require_chapter(db, chapter_id, "delete")
    await require_chapter(db, chapter_id, "read")
    return success_response(await chapter_deletion.preview(db, chapter))


@router.post("/{chapter_id}/deletion", operation_id="confirm_chapter_deletion")
async def confirm_chapter_deletion(
    chapter_id: str, body: chapter_sources.DeletionChoice,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    """按当前预览确认删除，独立设定与其余出处撤回共同生效。"""
    await history.delete_chapter(db, chapter_id, body)
    return empty_response()


@router.delete(
    "/{chapter_id}",
    response_model=ApiResponse[None],
    summary="删除章节",
)
async def delete_chapter(
    chapter_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    await history.delete_chapter(db, chapter_id)
    return empty_response()


@router.get("/{chapter_id}/canvas-basis", operation_id="chapter_canvas_basis")
async def latest_canvas_basis(chapter_id: str, storyboard: bool,
                              db: AsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[ChapterCanvasBasis]:
    """只读核对当前章节可用于新画布的依据。"""
    chapter = await require_chapter(db, chapter_id, "read")
    return success_response(canvas_basis(chapter, storyboard))


@router.post("/{chapter_id}/canvases", response_model=ApiResponse[CanvasRead], operation_id="chapter_canvas_create")
async def direct_create_canvas(
    chapter_id: str, project_id: str, request_id: UUID, db: AsyncSession = Depends(workbench_db("create", detail=True), scope="function"),
) -> ApiResponse[CanvasRead]:
    """直接创建章节画布，允许原文为空，重复请求返回同一画布。"""
    return created_response(await create_chapter_canvas(db, project_id, chapter_id, request_id))


@router.get("/{chapter_id}/canvases", operation_id="chapter_canvas_list")
async def list_chapter_canvases(
    chapter_id: str, project_id: str, page: int = Query(1, ge=1), focus: str | None = None,
    q: str | None = None, db: AsyncSession = Depends(workbench_db("read", detail=True), scope="function"),
) -> ApiResponse[PaginatedData[ChapterCanvasSummary]]:
    """按名称过滤本章正式画布，每页十张。支持按返回画布身份定位。"""
    items, page, total = await chapter_canvas_page(db, project_id, chapter_id, page, focus, q)
    return paginated_response(items, page=page, page_size=PAGE_SIZE, total=total)


@router.patch('/{chapter_id}/canvases/{canvas_id}/name', operation_id='chapter_canvas_rename')
async def rename_chapter_canvas(chapter_id: str, project_id: str, canvas_id: str, body: CanvasRename,
                                db: AsyncSession = Depends(workbench_db("update", detail=True), scope='function')) -> ApiResponse[None]:
    """按列表中所见修订重命名已交付画布。"""
    store = await delivered_store(db, project_id, chapter_id, canvas_id)
    await store.rename(canvas_id, body.name.strip(), body.expected_revision)
    return empty_response()


@router.delete('/{chapter_id}/canvases/{canvas_id}', operation_id='chapter_canvas_delete')
async def delete_chapter_canvas(chapter_id: str, project_id: str, canvas_id: str, expected_revision: int = Query(ge=0),
                                db: AsyncSession = Depends(workbench_db("delete", detail=True), scope='function')) -> ApiResponse[None]:
    """删除当前章节的正式画布，复用修订和占用保护。"""
    store = await delivered_store(db, project_id, chapter_id, canvas_id)
    await store.delete(canvas_id, expected_revision=expected_revision)
    return empty_response()


def _editor_window(db: TenantAsyncSession, window: UUID) -> UUID:
    """用受信主体区分同一窗口的不同使用人，升级前未绑定的凭据须重新接管。"""
    principal = db.access.principal
    return uuid5(window, dumps([principal.membership.tenant_id, principal.user.user_id]))


def editing_db(action: Action):
    """把已核权的窗口身份交给持有草稿行锁的写入服务。"""
    async def window(x_storyboard_window: UUID | None = Header(default=None),
                     db: TenantAsyncSession = Depends(workbench_db(action, detail=True), scope="function")) -> TenantAsyncSession:
        db.info['storyboard_window'] = _editor_window(db, x_storyboard_window).hex if x_storyboard_window else None
        return db

    return window


async def model_retry_db(x_storyboard_model: str | None = Header(default=None, max_length=64),
                         db: TenantAsyncSession = Depends(editing_db("execute"), scope="function")) -> TenantAsyncSession:
    """换模确认只传递给当前请求，不写进草稿或默认设置。"""
    db.info['storyboard_model'] = x_storyboard_model
    return db


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/editor', operation_id='storyboard_editor')
async def storyboard_editor(chapter_id: str, project_id: str, draft_id: UUID, body: storyboards.EditorCommand,
                            x_storyboard_window: UUID = Header(),
                            db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[storyboards.EditorAccess]:
    """核对窗口可只读。打开、接管和释放均改变编辑状态。"""
    checking = body.action == "check"
    chapter = await require_chapter(db, chapter_id, "read" if checking else "update", lock=not checking)
    if chapter.project_id != project_id:
        raise HTTPException(404, "未找到该章节")
    await require_project(db, chapter.project_id, "read" if checking else "update")
    window = _editor_window(db, x_storyboard_window)
    result = await storyboard_generation.editor_access(db, project_id, chapter_id, draft_id, window, body)
    if checking and result.editable:
        result.editable = (await allows_chapter(db, chapter, "update")
                           and await allows_project(db, chapter.project_id, "update"))
    return success_response(result)


@router.put('/{chapter_id}/storyboard-drafts/{draft_id}/candidate-edits', operation_id='save_storyboard_candidate_edits')
async def save_storyboard_candidate_edits(chapter_id: str, project_id: str, draft_id: UUID,
                                          body: storyboard_candidates.CandidateSave,
                                          db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """仅暂存指定候选的核对选择与编辑，不提前采用。"""
    return success_response(await storyboard_generation.save_candidates(db, project_id, chapter_id, draft_id, body))


@router.put('/{chapter_id}/storyboard-drafts/{draft_id}/temporary-edits', operation_id='save_storyboard_temporary_edits')
async def save_storyboard_temporary_edits(chapter_id: str, project_id: str, draft_id: UUID,
                                         body: storyboards.TemporarySave,
                                         db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.TemporaryInputs]:
    """只保存未提交的意见和镜头描述。"""
    return success_response(await storyboard_generation.save_temporary_edits(db, project_id, chapter_id, draft_id, body))


@router.get('/{chapter_id}/storyboard-drafts/{draft_id}/abandonment', operation_id='storyboard_abandonment')
async def storyboard_abandonment(chapter_id: str, project_id: str, draft_id: UUID,
                                 db: AsyncSession = Depends(editing_db("read"), scope="function")) -> ApiResponse[Abandonment]:
    """核对将要放弃的成果和在途任务。"""
    return success_response(await abandonment(db, project_id, chapter_id, draft_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/abandonment', operation_id='abandon_storyboard')
async def abandon_storyboard(chapter_id: str, project_id: str, draft_id: UUID, body: Abandonment,
                             db: AsyncSession = Depends(editing_db("delete"), scope="function")) -> ApiResponse[None]:
    """放弃创建并取消本草稿后续任务。"""
    await abandonment(db, project_id, chapter_id, draft_id, body)
    return empty_response()


@router.patch('/{chapter_id}/storyboard-drafts/{draft_id}/name', operation_id='storyboard_draft_rename')
async def rename_storyboard_draft(chapter_id: str, project_id: str, draft_id: UUID, body: CanvasRename,
                                  db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[None]:
    """在列表重命名本次未交付方案。"""
    await storyboard_generation.rename_draft(db, project_id, chapter_id, draft_id, body.name.strip(), body.expected_revision)
    return empty_response()


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/sync', operation_id='sync_storyboard_understanding')
async def sync_storyboard_understanding(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboard_sync.SyncRequest, db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboard_sync.SyncReceipt]:
    """正文一致时按已核对的冲突决定采用最新正式理解。"""
    return success_response(await storyboard_sync.synchronize(db, project_id, chapter_id, draft_id, body))


@router.get('/{chapter_id}/storyboard-drafts/{draft_id}/sync-preview', operation_id='storyboard_sync_preview')
async def storyboard_sync_preview(chapter_id: str, project_id: str, draft_id: UUID,
                                  db: AsyncSession = Depends(workbench_db("update", detail=True), scope="function")) -> ApiResponse[storyboard_sync.SyncPreview]:
    """预览本方案同步正式章节依据的影响。"""
    return success_response(await storyboard_sync.preview(db, project_id, chapter_id, draft_id))


@router.get('/{chapter_id}/storyboard-drafts/{draft_id}', operation_id='storyboard_draft')
async def storyboard_draft(chapter_id: str, project_id: str, draft_id: UUID,
                           db: AsyncSession = Depends(workbench_db("read", detail=True), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """读取同章指定的独立分镜草稿。"""
    return success_response(await storyboard_generation.get_progress(db, project_id, chapter_id, draft_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/revise', operation_id='revise_chapter_storyboard')
async def revise_chapter_storyboard(chapter_id: str, project_id: str, draft_id: UUID,
                                    body: storyboard_generation.CandidateRevision,
                                    db: AsyncSession = Depends(editing_db("execute"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """修订本次分镜候选，重新检查受影响的场次。"""
    return success_response(await storyboard_generation.revise(db, project_id, chapter_id, draft_id, body))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/stop', operation_id='stop_chapter_storyboard')
async def stop_chapter_storyboard(chapter_id: str, project_id: str, draft_id: UUID,
                                  body: storyboard_generation.StopGeneration,
                                  db: AsyncSession = Depends(editing_db("cancel"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """停止后续生成或请求取消单场任务。"""
    return success_response(await storyboard_generation.stop(db, project_id, chapter_id, draft_id, body))


async def lock_storyboard_submission(db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> None:
    """跨章异稿没有公共章节锁，按章节任务的顺序先锁本租户设置行，再核权和判重。"""
    await lock_model_settings(db)


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/generate', operation_id='generate_chapter_storyboard',
             dependencies=[Depends(lock_storyboard_submission, scope="function")])
async def generate_chapter_storyboard(chapter_id: str, project_id: str, draft_id: UUID,
                                      body: storyboard_generation.GenerationRequest,
                                      db: AsyncSession = Depends(model_retry_db, scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """为已确认的场次启动可恢复的分镜任务。"""
    return success_response(await storyboard_generation.generate(db, project_id, chapter_id, draft_id, body))


@router.put('/{chapter_id}/storyboard-drafts/{draft_id}', operation_id='save_storyboard_division')
async def save_storyboard_division(chapter_id: str, project_id: str, draft_id: UUID, body: storyboards.DivisionEdit,
                                   db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """保存划分进度或确认本次划分。"""
    return success_response(await storyboard_generation.save_division(db, project_id, chapter_id, draft_id, body))


@router.get('/{chapter_id}/storyboard-drafts', operation_id='list_storyboard_drafts')
async def list_storyboard_drafts(chapter_id: str, project_id: str,
                                 db: AsyncSession = Depends(workbench_db("read", detail=True), scope="function")) -> ApiResponse[list[storyboards.StoryboardDraftSummary]]:
    """按项目和章节返回创建中条目。"""
    return success_response(await storyboards.list_drafts(db, project_id, chapter_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/tasks/{task_id}/answer', operation_id='answer_chapter_storyboard')
async def answer_chapter_storyboard(chapter_id: str, project_id: str, draft_id: UUID, task_id: str, body: StoryboardAnswer,
                                    db: AsyncSession = Depends(editing_db("execute"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """答复当前场次问题并继续执行。"""
    return success_response(await storyboard_generation.answer(db, project_id, chapter_id, draft_id, task_id, body))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/tasks/{task_id}/review', operation_id='confirm_storyboard_review')
async def confirm_storyboard_review(chapter_id: str, project_id: str, draft_id: UUID, task_id: str,
        candidate: str, db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """确认当前场次警告。"""
    return success_response(await storyboard_generation.confirm_review(
        db, project_id, chapter_id, draft_id, task_id, candidate))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/delivery-check', operation_id='check_chapter_delivery')
async def check_chapter_delivery(chapter_id: str, project_id: str, draft_id: UUID,
                                 body: storyboard_delivery.DeliveryRequest,
                                 db: AsyncSession = Depends(editing_db("read"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """只核实原交付请求，返回草稿进度或首次保存结果。"""
    return success_response(await storyboard_delivery.check_delivery(db, project_id, chapter_id, draft_id, body))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/deliver', operation_id='deliver_chapter_storyboard')
async def deliver_chapter_storyboard(chapter_id: str, project_id: str, draft_id: UUID,
                                     body: storyboard_delivery.DeliveryRequest,
                                     db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[CanvasSaved | None]:
    """确认当前候选。延后交付返回空值，通过草稿读取进度，完成后重放返回首次回执。"""
    return success_response(await storyboard_delivery.deliver(db, project_id, chapter_id, draft_id, body))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/analysis', operation_id='submit_storyboard_division_analysis')
async def submit_storyboard_division_analysis(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboards.DivisionEdit, db: AsyncSession = Depends(model_retry_db, scope="function"),
        accept_duplicate_charge_for: str | None = Query(default=None, min_length=1, max_length=64,
            description='明确接受该次未核实划分任务的重复计费风险')) -> ApiResponse[TaskCreatedRead]:
    """受理本次草稿的智能划分。"""
    return success_response(await draft_analysis.submit_analysis(db, project_id, chapter_id, draft_id, body, accept_duplicate_charge_for))


@router.get('/{chapter_id}/storyboard-drafts/{draft_id}/analysis', operation_id='storyboard_division_analysis')
async def storyboard_division_analysis(chapter_id: str, project_id: str, draft_id: UUID,
        db: AsyncSession = Depends(workbench_db("read", detail=True), scope="function")) -> ApiResponse[draft_analysis.DivisionAnalysis | None]:
    """恢复本次划分任务及建议。"""
    return success_response(await draft_analysis.current_analysis(db, project_id, chapter_id, draft_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/source-explanations', operation_id='sync_storyboard_explanations')
async def sync_storyboard_explanations(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboard_generation.ExplanationSync,
        db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """在正文相同的情况下采用已核对的原文补充解释。"""
    return success_response(await storyboard_generation.sync_explanations(db, project_id, chapter_id, draft_id, body))


@router.put('/{chapter_id}/storyboard-drafts/{draft_id}/context', operation_id='save_storyboard_context')
async def save_storyboard_context(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboard_context.SceneContextEdit,
        db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """确认本场拍摄解释、对象与模型。"""
    return success_response(await storyboard_generation.save_context(db, project_id, chapter_id, draft_id, body))


@router.put('/{chapter_id}/storyboard-drafts/{draft_id}/video-model', operation_id='apply_storyboard_video_model')
async def apply_storyboard_video_model(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboard_context.BatchVideoModel,
        db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """设置指定场次的目标视频模型，或批量应用到勾选场次。"""
    return success_response(await storyboard_generation.apply_video_model(db, project_id, chapter_id, draft_id, body))


@router.get('/{chapter_id}/storyboard-drafts/{draft_id}/notes', operation_id='storyboard_note_analysis')
async def storyboard_note_analysis(chapter_id: str, project_id: str, draft_id: UUID,
        db: AsyncSession = Depends(workbench_db("read", detail=True), scope="function")) -> ApiResponse[storyboard_context.DraftAnalysis]:
    """读取当前草稿的拍摄分析。"""
    row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
    return success_response(await storyboard_context.latest_analysis(db, project_id, storyboards.read_draft(row)))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/notes', operation_id='analyze_storyboard_notes')
async def analyze_storyboard_notes(chapter_id: str, project_id: str, draft_id: UUID, request_id: UUID,
        revision: int, db: AsyncSession = Depends(model_retry_db, scope="function")) -> ApiResponse[TaskCreatedRead]:
    """分析本草稿采用的整章原文。"""
    row = await storyboard_generation.lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage != 'configure' or row.revision != revision:
        raise HTTPException(409, '请刷新后核对当前划分')
    return success_response(await storyboard_context.analyze_notes(db, project_id, storyboards.read_draft(row), request_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/note-extraction', operation_id='extract_storyboard_notes')
async def extract_storyboard_notes(chapter_id: str, project_id: str, draft_id: UUID, request_id: UUID,
        body: storyboard_note_extraction.ExtractionSelection,
        db: AsyncSession = Depends(model_retry_db, scope="function")) -> ApiResponse[TaskCreatedRead]:
    """按指定说明单独提炼拍摄解释。"""
    row = await storyboard_generation.lock_draft(db, project_id, chapter_id, draft_id)
    return success_response(await storyboard_note_extraction.submit_extraction(
        db, project_id, storyboards.read_draft(row), body, request_id))


@router.get('/{chapter_id}/storyboard-drafts/{draft_id}/note-extraction', operation_id='storyboard_note_extraction_preview')
async def storyboard_note_extraction_preview(chapter_id: str, project_id: str, draft_id: UUID, task_id: str,
        db: AsyncSession = Depends(workbench_db("read", detail=True), scope="function")) -> ApiResponse[storyboard_note_extraction.ExtractionPreview]:
    """读取同一修订的新增拍摄解释候选。"""
    row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
    return success_response(await storyboard_note_extraction.extraction_preview(
        db, project_id, storyboards.read_draft(row), task_id))


@router.get('/{chapter_id}/storyboard-drafts/{draft_id}/objects', operation_id='storyboard_object_options')
async def storyboard_object_options(chapter_id: str, project_id: str, draft_id: UUID, scene_id: str,
        db: AsyncSession = Depends(workbench_db("read", detail=True), scope="function")) -> ApiResponse[storyboard_objects.ObjectOptions]:
    """读取真实场次的提取状态和备选参考。"""
    return success_response(await storyboard_generation.object_options(db, project_id, chapter_id, draft_id, scene_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/objects', operation_id='extract_storyboard_objects')
async def extract_storyboard_objects(chapter_id: str, project_id: str, draft_id: UUID, scene_id: str, request_id: UUID,
        discard_candidate_revision: int | None = Query(default=None, ge=0),
        db: AsyncSession = Depends(model_retry_db, scope="function")) -> ApiResponse[TaskCreatedRead]:
    """提取当前场次的对象候选。"""
    return success_response(await storyboard_generation.extract_objects(
        db, project_id, chapter_id, draft_id, scene_id, request_id, discard_candidate_revision))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/undo-organization', operation_id='undo_storyboard_organization')
async def undo_storyboard_organization(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboard_undo.UndoOrganization, db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """仅恢复最近一次实际改变当前草稿的手动整理。 """
    row = await storyboard_generation.lock_draft(db, project_id, chapter_id, draft_id)
    await storyboard_undo.restore(db, project_id, row, body)
    return success_response(await storyboard_generation.progress(db, row, project_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/resolve-duplicate', operation_id='resolve_storyboard_duplicate')
async def resolve_storyboard_duplicate(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboard_duplicates.DuplicateChoice, db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """对已核对的同场重复成员一次性保存处置。 """
    row = await storyboard_generation.lock_draft(db, project_id, chapter_id, draft_id)
    await storyboard_duplicates.resolve(db, project_id, row, body)
    return success_response(await storyboard_generation.progress(db, row, project_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/object-organization', operation_id='organize_storyboard_objects')
async def organize_storyboard_objects(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboard_generation.OrganizationRequest, db: AsyncSession = Depends(editing_db("execute"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """只整理当前成员，不触发场次提取。 """
    return success_response(await storyboard_generation.organize(db, project_id, chapter_id, draft_id, body))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/object-organization/{task_id}/retry',
             operation_id='retry_storyboard_object_organization')
async def retry_storyboard_object_organization(chapter_id: str, project_id: str, draft_id: UUID, task_id: str,
                                               additional_requests: int = Query(default=0, ge=0, le=11),
                                               accept_duplicate_for_task_id: str | None = Query(
                                                   default=None, min_length=1, max_length=64,
                                                   description='仅接受指定原整理任务唯一未决调用的重复计费风险，不能同时追加额度。'),
                                               db: AsyncSession = Depends(model_retry_db, scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """仅重试失败的对象整理，不重新提取对象。"""
    return success_response(await storyboard_generation.retry_organization(
        db, project_id, chapter_id, draft_id, task_id, additional_requests, accept_duplicate_for_task_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/object-batch', operation_id='extract_storyboard_object_batch',
             dependencies=[Depends(lock_storyboard_submission, scope="function")])
async def extract_storyboard_object_batch(chapter_id: str, project_id: str, draft_id: UUID,
                                          body: storyboard_objects.ObjectBatch,
                                          db: AsyncSession = Depends(model_retry_db, scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """按选定的场次分别提取对象，不替换已采用的对象。"""
    return success_response(await storyboard_generation.extract_batch(db, project_id, chapter_id, draft_id, body))


@router.patch('/{chapter_id}/storyboard-drafts/{draft_id}/story-names/{story_id}', operation_id='rename_storyboard_identity')
async def rename_storyboard_identity(chapter_id: str, project_id: str, draft_id: UUID, story_id: str,
        body: storyboard_generation.StoryNameEdit, db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """只修改已确认的故事身份名称，保留本场称呼和分镜依据。"""
    return success_response(await storyboard_generation.rename_identity(db, project_id, chapter_id, draft_id, story_id, body))


@router.get('/{chapter_id}/storyboard-drafts/{draft_id}/cross-scene-objects', operation_id='storyboard_cross_scene_objects')
async def storyboard_cross_scene_objects(chapter_id: str, project_id: str, draft_id: UUID,
        db: AsyncSession = Depends(workbench_db("read", detail=True), scope="function")) -> ApiResponse[storyboard_identity.CrossSceneOverview]:
    """核对本方案全部场次的对象和参考。"""
    return success_response(await storyboard_generation.cross_scene_objects(db, project_id, chapter_id, draft_id))


@router.post('/{chapter_id}/storyboard-drafts/{draft_id}/cross-scene-objects', operation_id='adopt_cross_scene_objects')
async def adopt_cross_scene_objects(chapter_id: str, project_id: str, draft_id: UUID,
        body: storyboard_identity.CrossSceneAdoption, db: AsyncSession = Depends(editing_db("update"), scope="function")) -> ApiResponse[storyboards.DraftRead]:
    """原子保存本批正式修改和采用决定。回执丢失时可按原修订和决定重试，后续修订会使回执失效。"""
    return success_response(await storyboard_generation.adopt_cross_scene_objects(db, project_id, chapter_id, draft_id, body))


async def analysis_retry_db(x_storyboard_model: str | None = Header(default=None, max_length=64),
                            db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> TenantAsyncSession:
    """换模确认只传递给当前请求，不写进草稿或默认设置。"""
    db.info['storyboard_model'] = x_storyboard_model
    return db


@router.post("/drafts/analysis/tasks", operation_id="analyze_chapter_draft", status_code=201)
async def analyze_chapter_draft(
    body: chapter_tasks.DraftAnalysisRequest, db: TenantAsyncSession = Depends(analysis_retry_db, scope="function"),
    access: StoryAccess = Depends(story_access),
) -> ApiResponse[TaskCreatedRead]:
    """分析未保存的章节内容，成果仅归本次草稿。首次或整章分析可用 review_segments 在受理前核对分段。

    需要核对时返回 409 与预计范围，受理后返回任务标识、状态及 meta.source_plan 估计。
    """
    if body.chapter_id is None:
        await require_project(db, body.project_id, "execute")
    else:
        chapter = await require_chapter(db, body.chapter_id, "execute")
        if chapter.project_id != body.project_id:
            raise HTTPException(404, entity_not_found("Chapter"))
    receipt = await chapter_tasks.submit_draft_analysis(db, body, clue_project=access.readable_project)
    return created_response(receipt, meta=await chapter_tasks.admission_metadata(db, receipt.task_id))


@router.post("/{chapter_id}/analysis/tasks", operation_id="analyze_chapter_source", status_code=201,
             responses={409: {"description": "分析依据已改变，或原操作尚有待核实的请求"}})
async def analyze_chapter_source(
    chapter_id: str, body: chapter_tasks.SourceAnalysisRequest, db: TenantAsyncSession = Depends(analysis_retry_db, scope="function"),
    access: StoryAccess = Depends(story_access),
) -> ApiResponse[TaskCreatedRead]:
    """创建已保存原文的分析任务，或用 decision 答复、批准追加、拒绝或停止原任务。

    返回新建或接续的任务标识及状态。首次或整章分析可通过 review_segments 在受理前核对分段，
    需要分段时返回 409 和预计范围。受理后 meta.source_plan 提供冻结的估计。
    """
    await require_chapter(db, chapter_id, "execute")
    receipt = await chapter_tasks.submit_analysis(db, chapter_id, body, clue_project=access.readable_project)
    return created_response(receipt, meta=await chapter_tasks.admission_metadata(db, receipt.task_id))


@router.get("/{chapter_id}/production-objects", operation_id="preview_production_objects")
async def preview_production_objects(
    chapter_id: str, basis_version: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[ProductionObject]]:
    """未建档时只预览当前正式稿，依据变化后须重新打开。"""
    chapter = await require_chapter(db, chapter_id, "read")
    return success_response(shooting_plans.preview_production_objects(chapter, basis_version))


@router.get("/{chapter_id}/shooting-plans", operation_id="list_shooting_plans")
async def list_shooting_plans(
    chapter_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[PlanSummary]]:
    """本章已保存的拍摄方案。"""
    chapter = await require_chapter(db, chapter_id, "read")
    return success_response(await shooting_plans.summaries(db, chapter))


@router.get("/{chapter_id}/shooting-plans/{plan_id}", operation_id="get_shooting_plan")
async def get_shooting_plan(
    chapter_id: str, plan_id: UUID, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[PlanRead]:
    """读取指定方案实际采用的正式剧本。"""
    chapter = await require_chapter(db, chapter_id, "read")
    plan = await shooting_plans.read(db, chapter.id, str(plan_id))
    view = shooting_plans.detail(plan)
    await show_cast(db, chapter, plan, view)
    await show_photos(db, chapter, plan, view)
    return success_response(view)


@router.get("/{chapter_id}/shooting-plans/{plan_id}/assistant", operation_id="plan_assistant_history")
async def plan_assistant_history(
    chapter_id: str, plan_id: UUID, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[PlanExchange]]:
    """按方案读取原场次与专业，不触发模型调用。"""
    await require_chapter(db, chapter_id, "read")
    await shooting_plans.read(db, chapter_id, str(plan_id))
    return success_response(await plan_assistant.history(db, chapter_id, str(plan_id)))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/assistant", operation_id="discuss_shooting_plan")
async def discuss_shooting_plan(
    chapter_id: str, plan_id: UUID, body: PlanDiscussion,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[PlanExchange]:
    """使用已保存的场次依据讨论专业设计。"""
    await require_chapter(db, chapter_id, "read")
    chapter = await require_chapter(db, chapter_id, "execute")
    return success_response(await plan_assistant.discuss(db, chapter, str(plan_id), body))


@router.get("/{chapter_id}/shooting-plans/{plan_id}/discard-preview", operation_id="preview_plan_discard")
async def preview_plan_discard(
    chapter_id: str, plan_id: UUID, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[chapter_sources.PlanDiscardPreview]:
    """核对方案及已配对画布的内容、任务、引用和历史。"""
    chapter = await require_chapter(db, chapter_id, "delete")
    await require_chapter(db, chapter_id, "read")
    return success_response(await plan_deletion.discard(db, chapter, str(plan_id)))


@router.delete("/{chapter_id}/shooting-plans/{plan_id}", operation_id="discard_shooting_plan")
async def discard_shooting_plan(
    chapter_id: str, plan_id: UUID, token: str = Query(pattern="^[a-f0-9]{64}$"),
    canvas_id: str | None = Query(None, description="成对删除时必须明确确认预览中的画布编号"),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    """按预览放弃未交付方案或同时删除方案与配对画布。"""
    chapter = await require_chapter(db, chapter_id, "delete", lock=True)
    await require_chapter(db, chapter_id, "read")
    await plan_deletion.discard(db, chapter, str(plan_id), token, canvas_id)
    return empty_response()


@router.post("/{chapter_id}/shooting-plans/{plan_id}/editor", operation_id="edit_shooting_plan")
async def edit_shooting_plan(
    chapter_id: str, plan_id: UUID, body: PlanEditorRequest, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[PlanEditorRead]:
    """取得、续期、接管或释放独立于画布的方案编辑权。"""
    chapter = await require_chapter(db, chapter_id, "update", lock={"read": True})
    await require_chapter(db, chapter_id, "read")
    return success_response(await plan_editor.edit(db, chapter.id, str(plan_id), body))


@router.get("/{chapter_id}/shooting-plans/{plan_id}/increment-receipts/{request_id}", operation_id="get_increment_receipt")
async def get_increment_receipt(
    chapter_id: str, plan_id: UUID, request_id: UUID,
    db: TenantAsyncSession = Depends(workbench_db("read", detail=True), scope="function"),
) -> ApiResponse[IncrementReceipt]:
    """按原主体和方案核实增量结果。空结果仍待核实。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.increment_receipt(db, chapter.id, str(plan_id), str(request_id)))


@router.get("/{chapter_id}/shooting-plans/{plan_id}/delivery-receipts/{request_id}", operation_id="get_plan_delivery_receipt")
async def get_plan_delivery_receipt(
    chapter_id: str, plan_id: UUID, request_id: UUID,
    db: TenantAsyncSession = Depends(workbench_db("read", detail=True), scope="function"),
) -> ApiResponse[FirstDeliveryReceipt]:
    """只读本人提交的原交付范围。空结果仍待核实，不授权重送。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.receipt_for(db, chapter.id, str(plan_id), str(request_id)))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/first-delivery", operation_id="deliver_first_shot")
async def deliver_first_shot(
    chapter_id: str, plan_id: UUID, body: FirstDeliveryRequest,
    db: TenantAsyncSession = Depends(workbench_db("create", detail=True), scope="function"),
) -> ApiResponse[FirstDeliveryReceipt]:
    """按正式方案的所选镜头创建可编辑画布，支持逐人调度及片段指定用图，复用指定项目图片，外部制作、黑场、纯声音与后期仅保留说明。主拍法下待生成的图片和视频位置各建一张生成卡，按位置带入已采用正文及核实的素材引用，缺正文时留空。"""
    chapter = await require_chapter(db, chapter_id, "update")
    await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.deliver(db, chapter, str(plan_id), body))


@router.get("/{chapter_id}/shooting-plans/{plan_id}/fill-prompt", operation_id="review_prompt")
async def review_prompt(
    chapter_id: str, plan_id: UUID,
    db: TenantAsyncSession = Depends(workbench_db("read", detail=True), scope="function"),
) -> ApiResponse[PromptFillReview]:
    """列出已采用正文和对应空白生成卡。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.review_prompt(db, chapter, str(plan_id)))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/replace-prompts", operation_id="replace_prompts")
async def replace_prompts(
    chapter_id: str, plan_id: UUID, body: PromptReplaceRequest,
    db: TenantAsyncSession = Depends(workbench_db("update", detail=True), scope="function"),
) -> ApiResponse[PromptReplaceReceipt]:
    """逐卡核对已有正文，一次确认选中的整份候选。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.replace_prompts(db, chapter, str(plan_id), body))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/fill-prompt", operation_id="apply_prompt")
async def apply_prompt(
    chapter_id: str, plan_id: UUID, body: PromptFillRequest,
    db: TenantAsyncSession = Depends(workbench_db("update", detail=True), scope="function"),
) -> ApiResponse[PromptFillReceipt]:
    """核对双方修订和实际引用，仅填入指定空白生成卡。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.apply_prompt(db, chapter, str(plan_id), body))


@router.get("/{chapter_id}/shooting-plans/{plan_id}/video-config", operation_id="review_video_config")
async def review_video_config(
    chapter_id: str, plan_id: UUID,
    db: TenantAsyncSession = Depends(workbench_db("read", detail=True), scope="function"),
) -> ApiResponse[VideoConfigReview]:
    """对照已交付视频卡的相关配置与上次实际应用值。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.review_video_config(db, chapter, str(plan_id)))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/undo-delivery", operation_id="undo_delivery")
async def undo_delivery(
    chapter_id: str, plan_id: UUID, canvas_id: str, canvas_revision: int = Query(gt=0),
    delivery_revision: int = Query(gt=0),
    db: TenantAsyncSession = Depends(workbench_db("update", detail=True), scope="function"),
) -> ApiResponse[DeliveryUndoReceipt]:
    """仅撤销配对画布上本批仍可安全恢复的镜头设计、生成配置、制作输入与正文。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.undo_delivery(
        db, chapter, str(plan_id), canvas_id, canvas_revision, delivery_revision))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/video-config", operation_id="apply_video_config")
async def apply_video_config(
    chapter_id: str, plan_id: UUID, body: VideoConfigRequest,
    db: TenantAsyncSession = Depends(workbench_db("update", detail=True), scope="function"),
) -> ApiResponse[VideoConfigReceipt]:
    """锁定双方修订，原位更新指定生成卡的无冲突配置，保留正文和其他参数。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.apply_video_config(db, chapter, str(plan_id), body))


@router.get("/{chapter_id}/shooting-plans/{plan_id}/dynamic", operation_id="review_dynamic")
async def review_dynamic(
    chapter_id: str, plan_id: UUID, revision: int, canvas_revision: int, role: Role, shared_index: int = Query(ge=0),
    db: TenantAsyncSession = Depends(workbench_db("read", detail=True), scope="function"),
) -> ApiResponse[dict[str, DynamicExpansion]]:
    """按生成卡核对共同决定的动态引用展开，不修改画布。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.review_dynamic(
        db, chapter, str(plan_id), revision, canvas_revision, role, shared_index))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/apply-dynamic", operation_id="apply_dynamic")
async def apply_dynamic(
    chapter_id: str, plan_id: UUID, body: DynamicUpdateRequest,
    db: TenantAsyncSession = Depends(workbench_db("update", detail=True), scope="function"),
) -> ApiResponse[DynamicUpdateReceipt]:
    """只把获准范围内的共同决定写入画布，正文与共同来源保留。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.apply_dynamic(db, chapter, str(plan_id), body))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/apply-design", operation_id="apply_plan_design")
async def apply_plan_design(
    chapter_id: str, plan_id: UUID, body: DesignUpdateRequest,
    db: TenantAsyncSession = Depends(workbench_db("update", detail=True), scope="function"),
) -> ApiResponse[DesignUpdateReceipt]:
    """按双方修订核对并原位应用已选的无冲突镜头设计。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.apply_design(db, chapter, str(plan_id), body))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/withdraw-shot", operation_id="withdraw_plan_shot")
async def withdraw_plan_shot(
    chapter_id: str, plan_id: UUID, body: WithdrawShotRequest,
    db: TenantAsyncSession = Depends(workbench_db("update", detail=True), scope="function"),
) -> ApiResponse[ShotWithdrawal]:
    """单独撤下已停止交付的镜卡，保留其他卡片及配对。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.withdraw_shot(db, chapter, str(plan_id), body))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/add-shots", operation_id="add_plan_shots")
async def add_plan_shots(
    chapter_id: str, plan_id: UUID, body: FirstDeliveryRequest,
    db: TenantAsyncSession = Depends(workbench_db("update", detail=True), scope="function"),
) -> ApiResponse[FirstDeliveryReceipt]:
    """向首交画布加入所选镜头或补入主拍法指定位置，复用已有镜头和来源。"""
    chapter = await require_chapter(db, chapter_id, "read")
    await require_project(db, chapter.project_id, "read")
    return success_response(await plan_delivery.deliver(db, chapter, str(plan_id), body, paired=True))


@router.post("/{chapter_id}/shooting-plans/{plan_id}/sync", operation_id="sync_shooting_plan")
async def sync_shooting_plan(
    chapter_id: str, plan_id: UUID, body: PlanSync, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[PlanSyncResult]:
    """预览或明确确认整套方案换稿，不自动发起任务。"""
    chapter = await require_chapter(db, chapter_id, "update", lock={"read": True})
    await require_chapter(db, chapter_id, "read")
    return success_response(await plan_sync.sync(db, chapter, str(plan_id), body))


@router.put("/{chapter_id}/shooting-plans/{plan_id}", operation_id="save_shooting_plan")
async def save_shooting_plan(
    request: Request, chapter_id: str, plan_id: UUID, body: PlanSave, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[PlanRead]:
    """同次创建始终使用相同的方案编号。"""
    # 首次创建时尚无方案行可锁。已有方案只需共享章锁稳定剧本，各自独占方案行。
    chapter = await require_chapter(db, chapter_id, "update", lock={"read": True} if body.revision else True)
    await require_chapter(db, chapter_id, "read")
    plan = await shooting_plans.save(db, chapter, str(plan_id), body)
    view = shooting_plans.detail(plan)
    await show_cast(db, chapter, plan, view)
    await show_photos(db, chapter, plan, view)
    if body.look_photo and (observe := getattr(request.app.state, "trace_scene_look", None)):
        observe(view, body.look_photo)
    return success_response(view)


@router.post("/{chapter_id}/shooting-plans/{plan_id}/copies", operation_id="copy_shooting_plan")
async def copy_shooting_plan(
    chapter_id: str, plan_id: UUID, body: PlanCopy, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"), preview: bool | None = None,
) -> ApiResponse[PlanRead]:
    """按选定类别另建独立方案，预览只核对不保存。"""
    chapter = await require_chapter(db, chapter_id, "update", lock=True)
    await require_chapter(db, chapter_id, "read")
    plan = await plan_copy.create(db, chapter, str(plan_id), body, preview=preview)
    view = shooting_plans.detail(plan)
    await show_cast(db, chapter, plan, view)
    await show_photos(db, chapter, plan, view)
    return success_response(view)


@router.post("/{chapter_id}/shooting-plans/{plan_id}/direction-tasks", operation_id="generate_plan_direction")
async def generate_plan_direction(
    chapter_id: str, plan_id: UUID, body: DirectionRequest, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """明确授权后从当前方案范围生成导演、美术、摄影、走位、表演、剪辑或声音候选，或补查制作对象。组合或分开协作仅补本场美术、摄影与所选条目声音。"""
    chapter = await require_chapter(db, chapter_id, "execute", lock=True)
    await require_chapter(db, chapter_id, "read")
    return success_response(await submit_direction(db, chapter, str(plan_id), body))
