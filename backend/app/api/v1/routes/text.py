"""文本处理任务入口。"""

from fastapi import APIRouter, Depends, Header, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.chapter_idea import IdeaRequest
from app.api.tenant import get_tenant_db
from app.schemas.common import ApiResponse, created_response, success_response
from app.schemas.skills.script_processing import RejectedRepairRead
from app.schemas.task import TaskCreatedRead
from app.services.chapters import tasks
from app.services.one_shot_agents import ChapterConsistencyRequest, ChapterRepairRequest, TextSimplificationRequest

router = APIRouter()


@router.post("/idea/tasks", status_code=status.HTTP_201_CREATED, operation_id="create_idea_task")
async def create_idea_task(
    body: IdeaRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """仅为项目的新建草稿生成一份候选，不执行章节写入。"""
    return created_response(await tasks.create_idea_task(db, body))


@router.post(
    "/simplification/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="create_text_simplification_task",
)
async def create_text_simplification_task(
    body: TextSimplificationRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """受理当前编辑文本，章节身份可选。"""
    return created_response(await tasks.create_text_simplification_task(db, body))


@router.post(
    "/consistency-check/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="create_text_consistency_check_task",
)
async def create_text_consistency_check_task(
    body: ChapterConsistencyRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """提交章节原文和当前补充解释的一致性检查。"""
    return created_response(await tasks.create_text_consistency_check_task(db, body))


@router.post(
    "/optimization/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="create_text_optimization_task",
)
async def create_text_optimization_task(
    body: ChapterRepairRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """提交基于已确认异常的限域原文修复。"""
    return created_response(await tasks.create_text_optimization_task(db, body))


@router.get("/optimization/tasks/{task_id}/rejection", operation_id="read_rejected_repair")
async def read_rejected_repair(
    task_id: str, project_id: str, chapter_id: str | None = None, draft_id: str | None = None,
    request_id: str = Header(min_length=1),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[RejectedRepairRead]:
    """按原章节或新建稿和本次提交凭据读取越界修复稿，仅供对照。"""
    return success_response(await tasks.rejected_repair(db, task_id, project_id, chapter_id, draft_id, request_id))
