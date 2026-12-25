"""仅供用户主动打开项目事实依据时回查原章，不向工具自动发送引文。"""
from sqlalchemy import select

from app.models.story_evidence import StoryChapterSource
from app.models.studio_projects import Chapter, ChapterHistory
from app.schemas.studio.story_evidence import ChapterCitation
from app.services.chapters.revision import sentence_context
from app.services.studio.project_access import allows_chapter


async def with_citations(db, evidence):
    """按被引用的正式版本定位原句，失权或原章已删时保留决定但不返回引文。"""
    ids = {str(ref.request_id) for fact in evidence.items for group in fact.groups
           for ref in group.sources if ref.kind in ('identity', 'chapter', 'relation')}
    if not ids:
        return evidence
    rows = await db.execute(select(StoryChapterSource, Chapter).join(
        Chapter, Chapter.id == StoryChapterSource.chapter_id).where(
            StoryChapterSource.project_id == evidence.project_id, Chapter.project_id == evidence.project_id,
            StoryChapterSource.request_id.in_(ids)))
    for source, chapter in rows:
        if not await allows_chapter(db, chapter, 'read'):
            continue
        content = await db.scalar(select(ChapterHistory.content).where(
            ChapterHistory.chapter_id == chapter.id, ChapterHistory.id == source.history_id))
        if not content:
            continue
        text = content['raw_text']
        left, right = sentence_context(text, source.start, source.end)
        sentence = left + text[source.start:source.end] + ''.join(right)
        evidence.citations[source.request_id] = ChapterCitation(
            chapter_index=chapter.index, start=source.start, sentence=sentence)
    return evidence
