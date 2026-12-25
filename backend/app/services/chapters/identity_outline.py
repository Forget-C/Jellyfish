"""同名、演员及概述文字都不证明身份参与了某段剧情。"""
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import load_only

from app.models.studio_projects import Chapter, ChapterHistory
from app.schemas.studio.story_identities import StoryDetails
from app.services.chapters.fact_use import _saved, project_outline_changes
from app.services.chapters.project_recommendations import local_people, review_match
from app.services.studio.project_access import allows_chapter
from app.services.studio.story_identities import ProjectStoryGraph


class OutlineMatch(BaseModel):
    """仅返回命中的具体判断，不附带整章转述或全文。"""
    id: str
    index: int
    title: str
    name: str
    revision: int
    sources: dict


def _sources(changes, owner):
    # 单项可独立更新，概述和单项引用同一判断时只列一次。
    events, relations = [], []
    for section in [changes, *changes['items']]:
        for event in section['events']:
            if event and event not in events and any(p['identity_id'] == owner for p in event['participants']):
                events.append(event)
        for row in section['relations']:
            if row and row not in relations and owner in (row['source'], row['target']):
                relations.append(row)
    return dict(events=events, relations=relations) if events or relations else None


async def _match(db, chapter, graph, person):
    if not await allows_chapter(db, chapter, 'read'):
        return None
    revision, state = await _saved(db, chapter)
    if not state or not state.get('outline'):
        return None
    people = local_people(state)
    for link in state.get('project_matches', []):
        owner = link['owner']
        if link['project_identity_id'] != person.id or owner not in people:
            continue
        if await review_match(graph, people[owner], person, link):
            continue
        if sources := _sources(project_outline_changes(revision, state), owner):
            return OutlineMatch(id=chapter.id, index=chapter.index, title=chapter.title,
                                name=people[owner]['name'], revision=revision, sources=sources)
    return None


async def filter_chapters(db, project_id, identity_id, stmt, page, page_size):
    """只预选最新正式版本有对应的章节，按权限和有效引用核对后再分页。"""
    graph = ProjectStoryGraph(db, project_id)
    person, = (await graph.details(StoryDetails(ids=(identity_id,)))).items
    latest = select(func.max(ChapterHistory.id)).where(
        ChapterHistory.chapter_id == Chapter.id).correlate(Chapter).scalar_subquery()
    links = ChapterHistory.content['understanding']['project_matches']
    candidates = stmt.join(ChapterHistory, ChapterHistory.id == latest).options(
        load_only(Chapter.id, Chapter.project_id, Chapter.index, Chapter.title))
    total, items = 0, []
    for chapter, matches in await db.execute(candidates.add_columns(links)):
        if not any(m['project_identity_id'] == person.id for m in matches or []):
            continue
        if row := await _match(db, chapter, graph, person):
            if (page - 1) * page_size <= total < page * page_size:
                items.append(row)
            total += 1
    return items, total
