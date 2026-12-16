"""章节正式保存与只读历史。"""
from datetime import datetime

from fastapi import HTTPException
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


def apply_classifications(update: dict, chapter: Chapter | None = None):
    """仅替换本次提交的分类，保留理解的其他内容。"""
    items = update.pop('source_classifications', None)
    current = chapter.source_classifications if chapter else []
    if items is None or items == current:
        return
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    previous = {item['id']: item for item in current}
    if len({item['id'] for item in items}) != len(items):
        raise HTTPException(422, '分类编号不能重复')
    for item in items:
        uses = item['keep'] + item['exclude']
        if len(uses) != len(set(uses)):
            raise HTTPException(422, '分类用途重复或冲突')
        if item == previous.get(item['id']):
            continue  # 改稿后保留旧引文供核对，禁止新增错位引文。
        start, end = item['start'], item['end']
        if not 0 <= start < end <= len(text) or text[start:end] != item['excerpt'] or not item['excerpt'].strip():
            raise HTTPException(422, '分类范围与原文摘录不匹配')
    understanding = dict(chapter.understanding or {}) if chapter else {}
    if items:
        understanding['classifications'] = items
    else:
        understanding.pop('classifications', None)
    update['understanding'] = understanding or None


def validate_mention(item, text, previous):
    """改稿后原有出处留待核对，新位置必须与原文一致。"""
    start, end, excerpt = item['start'], item['end'], item['excerpt']
    if (start, end, excerpt) in previous:
        return
    pronouns = '我 你 您 他 她 它 他们 她们 它们 我们 你们 咱 咱们 自己 我自己 你自己 他自己 她自己 它自己 自身 本人 对方 彼此 大家 谁 人家'.split()
    if not 0 <= start < end <= len(text) or text[start:end] != excerpt:
        raise HTTPException(422, '提及范围与原文摘录不匹配')
    if not excerpt.strip() or excerpt.strip() in pronouns:
        raise HTTPException(422, '请选择姓名、称谓或可辨认的描述')


def apply_identities(update: dict, chapter: Chapter | None = None):
    """只改人工身份，沿用本次提交中已经处理的选段分类。"""
    items = update.pop('source_identities', None)
    current = chapter.source_identities if chapter else []
    if items is None or items == current:
        return
    if len({item['id'] for item in items}) != len(items):
        raise HTTPException(422, '故事身份编号不能重复')
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    previous = {row['id']: row for row in current}
    for item in items:
        if not item['name'].strip() or not item['id'].strip():
            raise HTTPException(422, '故事身份名称和编号不能为空')
        old = previous.get(item['id'])
        validate_mention(item, text, {(old['start'], old['end'], old['excerpt'])} if old else set())
        previous_mentions = {(row['start'], row['end'], row['excerpt'])
                             for row in old.get('aliases', [])} if old else set()
        for alias in item.get('aliases', []):
            validate_mention(alias, text, previous_mentions)
    understanding = dict(update.get('understanding', chapter.understanding if chapter else None) or {})
    if items:
        understanding['identities'] = items
    else:
        understanding.pop('identities', None)
    update['understanding'] = understanding or None


async def save(db, chapter: Chapter, update: dict):
    """持有章节锁时保存，首次实质变化同时保留修改前内容。"""
    previous = content(chapter)
    apply_classifications(update, chapter)
    apply_identities(update, chapter)
    patch_model(chapter, update)
    await flush_and_refresh(db, chapter)
    await archive(db, chapter, previous)
