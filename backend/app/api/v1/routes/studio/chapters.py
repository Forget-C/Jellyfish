"""Chapter CRUD（从 projects.py 拆分）。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.utils import apply_keyword_filter, apply_order, paginate
from app.dependencies import get_db
from app.models.studio import Chapter, Project
from app.models.directing import Sequence
from app.schemas.common import ApiResponse, PaginatedData, created_response, empty_response, paginated_response, success_response
from app.services.chapters.explanations import validate_explanations, lock_explanation_update
from app.services.common import (
    create_and_refresh,
    delete_if_exists,
    entity_already_exists,
    entity_not_found,
    ensure_not_exists,
    flush_and_refresh,
    get_or_404,
    patch_model,
    require_entity,
)
from app.schemas.studio.projects import ChapterCreate, ChapterRead, ChapterUpdate
from app.schemas.task import TaskCreatedRead, TaskRetryRequest
from app.services.chapters import tasks as chapter_tasks
from app.services.one_shot_agents import ChapterConsistencyRequest, ChapterRepairRequest, ChapterSimplificationRequest

router = APIRouter()

CHAPTER_ORDER_FIELDS = {"index", "title", "created_at", "updated_at", "status"}


@router.post(
    "/{chapter_id}/simplification/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="create_chapter_simplification_task",
)
async def create_chapter_simplification_task(
    chapter_id: str, body: ChapterSimplificationRequest, db: AsyncSession = Depends(get_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """提交章节原文或当前草稿的精简任务。"""
    return created_response(await chapter_tasks.create_chapter_simplification_task(db, chapter_id, body))


@router.post(
    "/{chapter_id}/simplification/tasks/{task_id}/retry",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="retry_chapter_simplification_task",
)
async def retry_chapter_simplification_task(
    chapter_id: str, task_id: str, body: TaskRetryRequest, db: AsyncSession = Depends(get_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """沿用原先受理的章节精简输入创建新任务。"""
    return created_response(await chapter_tasks.retry_chapter_simplification_task(db, chapter_id, task_id, body))


@router.post(
    "/{chapter_id}/consistency-check/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="create_chapter_consistency_check_task",
)
async def create_chapter_consistency_check_task(
    chapter_id: str, body: ChapterConsistencyRequest, db: AsyncSession = Depends(get_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """提交章节原文和当前补充解释的一致性检查。"""
    return created_response(await chapter_tasks.create_chapter_consistency_check_task(db, chapter_id, body))


@router.post(
    "/{chapter_id}/optimization/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="create_chapter_optimization_task",
)
async def create_chapter_optimization_task(
    chapter_id: str, body: ChapterRepairRequest, db: AsyncSession = Depends(get_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """提交基于已确认异常的限域原文修复。"""
    return created_response(await chapter_tasks.create_chapter_optimization_task(db, chapter_id, body))


@router.get(
    "",
    response_model=ApiResponse[PaginatedData[ChapterRead]],
    summary="章节列表（分页）",
)
async def list_chapters(
    db: AsyncSession = Depends(get_db),
    project_id: str | None = Query(None, description="按项目过滤"),
    q: str | None = Query(None, description="关键字，过滤 title/summary"),
    order: str | None = Query(None, description="排序字段"),
    is_desc: bool = Query(False, description="是否倒序"),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
) -> ApiResponse[PaginatedData[ChapterRead]]:
    stmt = select(Chapter)
    if project_id:
        stmt = stmt.where(Chapter.project_id == project_id)
    stmt = apply_keyword_filter(stmt, q=q, fields=[Chapter.title, Chapter.summary])
    stmt = apply_order(
        stmt,
        model=Chapter,
        order=order,
        is_desc=is_desc,
        allow_fields=CHAPTER_ORDER_FIELDS,
        default="index",
    )
    items, total = await paginate(db, stmt=stmt, page=page, page_size=page_size)

    chapter_ids = [c.id for c in items]
    sequence_count_by_chapter: dict[str, int] = {}
    if chapter_ids:
        count_stmt = (
            select(Sequence.chapter_id, func.count(Sequence.id))
            .where(Sequence.chapter_id.in_(chapter_ids), Sequence.is_current.is_(True))
            .group_by(Sequence.chapter_id)
        )
        res = await db.execute(count_stmt)
        sequence_count_by_chapter = {str(ch_id): int(cnt) for ch_id, cnt in res.all()}

    return paginated_response(
        [
            ChapterRead.model_validate(x).model_copy(update={"sequence_count": sequence_count_by_chapter.get(x.id, 0)})
            for x in items
        ],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.post(
    "",
    response_model=ApiResponse[ChapterRead],
    status_code=status.HTTP_201_CREATED,
    summary="创建章节",
)
async def create_chapter(
    body: ChapterCreate,
    db: AsyncSession = Depends(get_db),
) -> ApiResponse[ChapterRead]:
    await ensure_not_exists(
        db,
        Chapter,
        body.id,
        detail=entity_already_exists("Chapter"),
    )
    await require_entity(
        db,
        Project,
        body.project_id,
        detail=entity_not_found("Project"),
        status_code=400,
    )
    validate_explanations([item.model_dump() for item in body.source_explanations or []], body.raw_text)
    obj = await create_and_refresh(db, Chapter(**body.model_dump()))
    return created_response(ChapterRead.model_validate(obj))


@router.get(
    "/{chapter_id}",
    response_model=ApiResponse[ChapterRead],
    summary="获取章节",
)
async def get_chapter(
    chapter_id: str,
    db: AsyncSession = Depends(get_db),
) -> ApiResponse[ChapterRead]:
    obj = await get_or_404(db, Chapter, chapter_id, detail=entity_not_found("Chapter"))
    count_stmt = select(func.count(Sequence.id)).where(Sequence.chapter_id == chapter_id, Sequence.is_current.is_(True))
    res = await db.execute(count_stmt)
    sequence_count = int(res.scalar() or 0)
    return success_response(ChapterRead.model_validate(obj).model_copy(update={"sequence_count": sequence_count}))


@router.patch(
    "/{chapter_id}",
    response_model=ApiResponse[ChapterRead],
    summary="更新章节",
)
async def update_chapter(
    chapter_id: str,
    body: ChapterUpdate,
    db: AsyncSession = Depends(get_db),
) -> ApiResponse[ChapterRead]:
    obj = await get_or_404(db, Chapter, chapter_id, detail=entity_not_found("Chapter"))
    if body.expected_basis_version is not None:
        obj = await lock_explanation_update(db, chapter_id, body.expected_basis_version)
    update = body.model_dump(exclude_unset=True, exclude={"expected_basis_version"})
    if body.source_explanations is not None:
        update["source_explanations"] = [item.model_dump() for item in body.source_explanations]
    if "project_id" in update:
        await require_entity(
            db,
            Project,
            update["project_id"],
            detail=entity_not_found("Project"),
            status_code=400,
        )
    validate_explanations((update.get("source_explanations") if "source_explanations" in update else obj.source_explanations) or [],
                          update.get("raw_text", obj.raw_text))
    patch_model(obj, update)
    await flush_and_refresh(db, obj)
    return success_response(ChapterRead.model_validate(obj))


@router.delete(
    "/{chapter_id}",
    response_model=ApiResponse[None],
    summary="删除章节",
)
async def delete_chapter(
    chapter_id: str,
    db: AsyncSession = Depends(get_db),
) -> ApiResponse[None]:
    await delete_if_exists(db, Chapter, chapter_id)
    return empty_response()
