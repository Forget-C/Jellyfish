"""智能划分任务按分镜草稿修订隔离，候选只在用户确认后成为本次划分。"""

from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.directing.common import Contract
from app.core.contracts.directing.workspace import DivisionResult, DivisionTaskInput, SourceSpan
from app.models.studio import Chapter
from app.models.task import Task
from app.services.chapters.storyboards import DivisionEdit, DraftScene, load_draft, save_division
from app.services.one_shot_agents import CHAPTER_DIVISION
from app.services.one_shot_tasks import submit_one_shot_task


class DivisionAnalysis(Contract):
    """仅提供当前修订的任务及其可编辑候选。"""

    task_id: str
    status: str
    candidates: list[DraftScene]


async def submit_analysis(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID, edit: DivisionEdit):
    """同事务保存进度和受理任务。重放请求复用同一修订的回执。"""
    if edit.stage != 'division':
        raise HTTPException(422, '请在划分场次时发起智能划分')
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(Chapter).where(Chapter.id == chapter_id, Chapter.project_id == project_id)
                         .values(updated_at=Chapter.updated_at))
    draft = await save_division(db, project_id, chapter_id, draft_id, edit, analyzing=True)
    target = f'{draft.id}:{draft.revision}'
    inputs = DivisionTaskInput(chapter_id=chapter_id, script_text=draft.raw_text, source_version=draft.source_version,
                               division_baseline={}, instruction='按原文顺序划分场次，完整覆盖整章正文。')
    return await submit_one_shot_task(
        db, operation=CHAPTER_DIVISION, inputs=inputs, request_id=target, target_type='storyboard_division',
        target_id=target, project_id=project_id, reject_active=True, title='智能划分场次',
        metadata={'chapter_id': chapter_id, 'draft_id': draft.id, 'revision': draft.revision})


async def current_analysis(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID) -> DivisionAnalysis | None:
    """按 Worker 核验摘录时相同的顺序定位，重复文本从上一场之后查找。"""
    draft = await load_draft(db, project_id, chapter_id, draft_id)
    if not draft.analysis_revision:
        return None
    task = await db.scalar(select(Task).where(
        Task.project_id == project_id, Task.kind == CHAPTER_DIVISION.key, Task.target_type == 'storyboard_division',
        Task.target_id == f'{draft.id}:{draft.analysis_revision}'))
    if not task:
        return None
    candidates = []
    if task.status == 'succeeded':
        current = {(item['span']['start'], item['span']['end']): item for item in draft.scenes}
        cursor = 0
        for index, scene in enumerate(DivisionResult.model_validate(task.result).scenes):
            start = draft.raw_text.index(scene.excerpt, cursor)
            cursor = start + len(scene.excerpt)
            previous = current.get((start, cursor))
            if previous:
                candidates.append(DraftScene.model_validate({**previous, 'title': scene.title[:255]}))
            else:
                candidates.append(DraftScene(id=f'{task.id}:{index}', title=scene.title[:255],
                                             span=SourceSpan(start=start, end=cursor)))
        retained = {scene.id for scene in candidates}
        for scene in candidates:
            if scene.predecessor_id and scene.predecessor_id not in retained:
                scene.predecessor_id = None
                scene.continuity_text = None
    return DivisionAnalysis(task_id=task.id, status=task.status, candidates=candidates)
