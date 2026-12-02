"""Synchronize submission and retry of chapter-owned one-shot tasks."""

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.task import TaskStatus
from app.models.studio import Chapter
from app.models.task import Task
from app.schemas.task import TaskCreatedRead, TaskRetryRequest
from app.services.chapters.explanations import validate_explanations
from app.services.chapters.script_operations import validate_repair_input
from app.services.common import entity_not_found
from app.services.one_shot_tasks import submit_one_shot_task
from app.services.one_shot_agents import (
    ChapterConsistencyInput, ChapterConsistencyRequest, ChapterRepairInput, ChapterRepairRequest,
    ChapterSimplificationRequest, SCRIPT_CONSISTENCY, SCRIPT_REPAIR, SCRIPT_SIMPLIFICATION,
    SimplificationInput,
)
from app.services.task_service import TaskService


CONSISTENCY_CHECK_RELATION_TYPE = "consistency_check"
SCRIPT_OPTIMIZATION_RELATION_TYPE = "script_optimization"
SCRIPT_SIMPLIFICATION_RELATION_TYPE = "script_simplification"

async def _lock_task_chapter(db: AsyncSession, chapter_id: str) -> Chapter:
    """序列化同一章节的提交和检查目标占用。"""
    chapter = await db.get(Chapter, chapter_id, with_for_update=True)
    if chapter is None:
        raise HTTPException(404, detail=entity_not_found("Chapter"))
    return chapter


async def create_chapter_simplification_task(
    db: AsyncSession, chapter_id: str, body: ChapterSimplificationRequest,
) -> TaskCreatedRead:
    """提交章节原文或当前草稿的精简任务。"""
    chapter = await _lock_task_chapter(db, chapter_id)
    receipt = await submit_one_shot_task(
        db, operation=SCRIPT_SIMPLIFICATION, request_id=body.request_id,
        inputs=SimplificationInput(script_text=body.script_text),
        target_type=SCRIPT_SIMPLIFICATION_RELATION_TYPE, target_id=chapter.id,
        project_id=chapter.project_id, metadata={"chapter_id": chapter.id}, reject_active=True,
    )
    return receipt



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



async def create_chapter_consistency_check_task(
    db: AsyncSession, chapter_id: str, body: ChapterConsistencyRequest,
) -> TaskCreatedRead:
    """提交章节原文和当前补充解释的一致性检查。"""
    chapter = await _lock_task_chapter(db, chapter_id)
    validate_explanations([note.model_dump(mode="json") for note in body.source_explanations], body.script_text)
    receipt = await submit_one_shot_task(
        db, operation=SCRIPT_CONSISTENCY, request_id=body.request_id,
        inputs=ChapterConsistencyInput(script_text=body.script_text, source_explanations=body.source_explanations),
        target_type=CONSISTENCY_CHECK_RELATION_TYPE, target_id=chapter.id,
        project_id=chapter.project_id, metadata={"chapter_id": chapter.id}, reject_active=True,
    )
    return receipt



async def create_chapter_optimization_task(
    db: AsyncSession, chapter_id: str, body: ChapterRepairRequest,
) -> TaskCreatedRead:
    """提交基于已确认异常的限域原文修复。"""
    chapter = await _lock_task_chapter(db, chapter_id)
    validate_repair_input(body.script_text, body.consistency.model_dump(mode="json"),
                          [note.model_dump(mode="json") for note in body.source_explanations])
    receipt = await submit_one_shot_task(
        db, operation=SCRIPT_REPAIR, request_id=body.request_id,
        inputs=ChapterRepairInput(script_text=body.script_text, source_explanations=body.source_explanations,
                                 consistency=body.consistency),
        target_type=SCRIPT_OPTIMIZATION_RELATION_TYPE, target_id=chapter.id,
        project_id=chapter.project_id, metadata={"chapter_id": chapter.id}, reject_active=True,
    )
    return receipt
