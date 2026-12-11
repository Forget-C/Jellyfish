"""文本处理任务入口。"""

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import get_db
from app.schemas.common import ApiResponse, created_response
from app.schemas.task import TaskCreatedRead
from app.services.chapters import tasks
from app.services.one_shot_agents import ChapterConsistencyRequest, ChapterRepairRequest, TextSimplificationRequest

router = APIRouter()


@router.post(
    "/simplification/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="create_text_simplification_task",
)
async def create_text_simplification_task(
    body: TextSimplificationRequest, db: AsyncSession = Depends(get_db, scope="function"),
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
    body: ChapterConsistencyRequest, db: AsyncSession = Depends(get_db, scope="function"),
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
    body: ChapterRepairRequest, db: AsyncSession = Depends(get_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """提交基于已确认异常的限域原文修复。"""
    return created_response(await tasks.create_text_optimization_task(db, body))
