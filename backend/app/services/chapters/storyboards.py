"""独立分镜草稿。用户确认前的划分不写入章节的历史场次。"""
from hashlib import sha256
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.directing.common import Contract, Identity, Text
from app.core.contracts.directing.workspace import SourceSpan
from app.models.directing import StoryboardDraft
from app.models.studio import Chapter
from app.models.task import Task


class DraftScene(Contract):
    """稳定场次身份和按 Unicode 字符定位的原文范围。"""

    id: Identity
    title: Text = Field(max_length=255)
    span: SourceSpan


class DivisionEdit(Contract):
    """仅提交用户可编辑的字段，正文由服务端按版本确定。"""

    revision: int = Field(ge=0)
    source_version: str
    name: Text = Field(max_length=255)
    scenes: list[DraftScene]
    stage: Literal['division', 'configure']


class DraftRead(DivisionEdit):
    """本次流程采用的整章正文与场次范围。"""

    id: str
    raw_text: str


def read_draft(row: StoryboardDraft) -> DraftRead:
    """版本只取决于本份草稿采用的正文。"""
    return DraftRead(id=row.id, raw_text=row.raw_text, source_version=sha256(row.raw_text.encode()).hexdigest(),
                     revision=row.revision, name=row.name, scenes=row.scenes, stage=row.stage)


async def load_draft(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID) -> StoryboardDraft:
    """始终从章节核对项目归属。"""
    row = await db.scalar(select(StoryboardDraft).join(Chapter).where(
        Chapter.project_id == project_id, Chapter.id == chapter_id, StoryboardDraft.id == draft_id.hex))
    if not row:
        raise HTTPException(404, '未找到该分镜草稿')
    return row


async def save_division(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                        edit: DivisionEdit) -> DraftRead:
    """首次保存锁章防止源版本漂移，继续编辑使用既有草稿原文。"""
    chapter = await db.scalar(select(Chapter).where(Chapter.id == chapter_id,
                                                    Chapter.project_id == project_id).with_for_update())
    if not chapter:
        raise HTTPException(404, '未找到该章节')
    row = await db.get(StoryboardDraft, draft_id.hex, with_for_update=True)
    if row and row.chapter_id != chapter.id:
        raise HTTPException(404, '未找到该分镜草稿')
    if not row:
        row = StoryboardDraft(id=draft_id.hex, chapter_id=chapter.id, revision=0, raw_text=chapter.raw_text)
    raw = row.raw_text
    if not raw.strip() or sha256(raw.encode()).hexdigest() != edit.source_version:
        raise HTTPException(409, '章节原文已变化，请刷新后重新划分')
    if edit.stage == 'configure' and not edit.scenes:
        raise HTTPException(422, '请至少划分一个场次')
    if len({item.id for item in edit.scenes}) != len(edit.scenes):
        raise HTTPException(422, '场次身份重复')
    scenes = sorted(edit.scenes, key=lambda item: item.span.start)
    end = 0
    for item in scenes:
        span = item.span
        if span.start < end or span.end > len(raw) or not raw[span.start:span.end].strip():
            raise HTTPException(422, '场次范围重叠、越界或缺少正文')
        end = span.end
    content = [item.model_dump(mode='json') for item in scenes]
    if row.revision != edit.revision:
        if (row.revision == edit.revision + 1 and row.scenes == content
                and row.name == edit.name and row.stage == edit.stage):
            return read_draft(row)
        raise HTTPException(409, '草稿已更新，请刷新后继续')
    row.revision += 1
    row.name, row.scenes, row.stage = edit.name, content, edit.stage
    db.add(row)
    await db.flush()
    return read_draft(row)


class StoryboardDraftSummary(Contract):
    """未交付流程的恢复入口，不在列表中返回整章正文。"""

    id: str
    name: str
    stage: Literal['division', 'configure']

    analysis_status: str | None = None


async def list_drafts(db: AsyncSession, project_id: str, chapter_id: str) -> list[StoryboardDraftSummary]:
    """只列本章的可恢复流程，独立于正式画布分页。"""
    rows = await db.execute(select(StoryboardDraft.id, StoryboardDraft.name, StoryboardDraft.stage, StoryboardDraft.revision).join(Chapter)
                            .where(Chapter.id == chapter_id, Chapter.project_id == project_id)
                            .order_by(StoryboardDraft.updated_at.desc(), StoryboardDraft.id))
    drafts = rows.all()
    targets = [f'{row.id}:{row.revision}' for row in drafts if row.stage == 'division']
    statuses = dict((await db.execute(select(Task.target_id, Task.status).where(
        Task.project_id == project_id, Task.target_type == 'storyboard_division',
        Task.target_id.in_(targets)))).all()) if targets else {}
    return [StoryboardDraftSummary(id=row.id, name=row.name, stage=row.stage,
                                   analysis_status=statuses.get(f'{row.id}:{row.revision}')) for row in drafts]
