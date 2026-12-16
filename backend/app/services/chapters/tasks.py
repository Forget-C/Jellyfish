"""Synchronize submission and retry of chapter-owned one-shot tasks."""

from hashlib import sha256

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.task import TaskStatus
from app.models.llm import ModelSettings
from app.models.studio import Chapter
from app.models.task import Task
from app.schemas.source_explanations import SourceExplanation
from app.schemas.task import TaskCreatedRead, TaskRetryRequest
from app.services.chapters.explanations import validate_explanations
from app.services.chapters.script_operations import validate_repair_input
from app.services.common import entity_not_found
from app.services.one_shot_tasks import submit_one_shot_task
from app.services.one_shot_agents import (
    ChapterConsistencyInput, ChapterConsistencyRequest, ChapterRepairInput, ChapterRepairRequest, OneShotAgent,
    TextSimplificationRequest, SCRIPT_CONSISTENCY, SCRIPT_REPAIR, SCRIPT_SIMPLIFICATION,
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


async def _submit_editor_task(
    db: AsyncSession, *, operation: OneShotAgent, inputs: BaseModel, request_id: str, chapter_id: str | None,
    relation_type: str, draft_type: str, metadata: dict | None = None,
) -> TaskCreatedRead:
    """Serialize submission by chapter, or replay a draft task by its request ID."""
    metadata = metadata or {}
    if chapter_id is not None:
        chapter = await _lock_task_chapter(db, chapter_id)
        return await submit_one_shot_task(
            db, operation=operation, request_id=request_id, inputs=inputs,
            target_type=relation_type, target_id=chapter.id, project_id=chapter.project_id,
            metadata={**metadata, "chapter_id": chapter.id}, reject_active=True,
        )

    # 草稿没有章节行。按默认模型设置行串行化草稿受理，复用原有请求重放校验。
    if db.bind.dialect.name == "sqlite":
        await db.execute(update(ModelSettings).where(ModelSettings.id == 1).values(id=ModelSettings.id))
    if await db.get(ModelSettings, 1, with_for_update=True) is None:
        raise HTTPException(400, detail="model_unavailable")
    return await submit_one_shot_task(
        db, operation=operation, request_id=request_id, inputs=inputs, target_type=draft_type,
        target_id=request_id, project_id=None, metadata=metadata, reject_active=False,
    )


async def create_text_simplification_task(db: AsyncSession, body: TextSimplificationRequest) -> TaskCreatedRead:
    """Use the supplied text and keep chapter association optional."""
    script_text = str(body.script_text)
    return await _submit_editor_task(
        db, operation=SCRIPT_SIMPLIFICATION, inputs=SimplificationInput(script_text=script_text),
        request_id=body.request_id, chapter_id=body.chapter_id, relation_type=SCRIPT_SIMPLIFICATION_RELATION_TYPE,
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
        db, operation=SCRIPT_CONSISTENCY, request_id=body.request_id, chapter_id=body.chapter_id,
        inputs=ChapterConsistencyInput(script_text=body.script_text, source_explanations=body.source_explanations),
        relation_type=CONSISTENCY_CHECK_RELATION_TYPE, draft_type="text_consistency_check",
    )


async def create_text_optimization_task(db: AsyncSession, body: ChapterRepairRequest) -> TaskCreatedRead:
    """受理针对已确认问题的限域原文修复。"""
    validate_repair_input(body.script_text, body.consistency.model_dump(mode="json"),
                          _source_explanations(body.source_explanations))
    return await _submit_editor_task(
        db, operation=SCRIPT_REPAIR, request_id=body.request_id, chapter_id=body.chapter_id,
        inputs=ChapterRepairInput(script_text=body.script_text, source_explanations=body.source_explanations,
                                 consistency=body.consistency),
        relation_type=SCRIPT_OPTIMIZATION_RELATION_TYPE, draft_type="text_optimization",
    )


async def submit_analysis(db, chapter_id, body):
    """首次原文分析由服务端读取正式章节，重复请求沿用原任务。"""
    from app.services.chapters.analysis import basis
    from app.services.one_shot_agents import SOURCE_ANALYSIS
    from app.services.one_shot_tasks import find_one_shot_request

    chapter = await _lock_task_chapter(db, chapter_id)
    request = dict(operation=SOURCE_ANALYSIS, target_type='chapter_analysis', target_id=chapter.id,
                   request_id=body.request_id, request_payload=body.model_dump())
    if prior := await find_one_shot_request(db, **request):
        return prior
    if not chapter.raw_text.strip():
        raise HTTPException(422, '请先填写章节原文')
    if (chapter.understanding or {}).get('analyzed'):
        raise HTTPException(409, '本章已有分析结果')
    return await submit_one_shot_task(db, **request, inputs=basis(chapter), metadata={'chapter_id': chapter.id},
                                      project_id=chapter.project_id, reject_active=True, title='分析原文')
