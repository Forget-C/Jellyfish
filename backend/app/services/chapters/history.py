"""章节正式保存与只读历史。"""
from datetime import datetime

from pydantic import BaseModel
from sqlalchemy import select

from app.models.studio_projects import Chapter, ChapterHistory
from app.services.common import flush_and_refresh, patch_model
from app.schemas.source_explanations import SourceExplanation


class ChapterContent(BaseModel):
    """可恢复的完整内容，不包含排序、状态与画布信息。"""
    title: str
    raw_text: str
    condensed_text: str
    source_explanations: list[SourceExplanation]
    understanding: dict | None
    manual_decisions: list[dict]


class ChapterRecord(ChapterContent):
    """一次正式保存的只读记录。"""
    id: int
    saved_at: datetime


def content(chapter: Chapter) -> ChapterContent:
    """缺少分析的章节仅保留已有内容。"""
    return ChapterContent(title=chapter.title, raw_text=chapter.raw_text, condensed_text=chapter.condensed_text,
                          source_explanations=chapter.source_explanations or [], understanding=chapter.understanding,
                          manual_decisions=chapter.manual_decisions or [])


async def archive(db, chapter: Chapter, previous: ChapterContent | None = None):
    """与正式章节写入同一事务。"""
    current = content(chapter)
    if previous == current:
        return
    if previous is not None and await db.scalar(select(ChapterHistory.id).where(
            ChapterHistory.chapter_id == chapter.id).limit(1).with_for_update()) is None:
        db.add(ChapterHistory(chapter_id=chapter.id, content=previous.model_dump(mode='json')))
    db.add(ChapterHistory(chapter_id=chapter.id, content=current.model_dump(mode='json')))
    await db.flush()


async def records(db, chapter_id: str) -> list[ChapterRecord]:
    """最新的保存记录排在前面。"""
    rows = await db.scalars(select(ChapterHistory).where(
        ChapterHistory.chapter_id == chapter_id).order_by(ChapterHistory.id.desc()))
    return [ChapterRecord(id=row.id, saved_at=row.created_at, **row.content) for row in rows]


async def save(db, chapter: Chapter, update: dict):
    """持有章节锁时保存，首次实质变化同时保留修改前内容。"""
    previous = content(chapter)
    patch_model(chapter, update)
    await flush_and_refresh(db, chapter)
    await archive(db, chapter, previous)
