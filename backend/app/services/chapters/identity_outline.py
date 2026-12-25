"""同名、演员及概述文字都不证明身份参与了某段剧情。"""
from sqlalchemy import func, select
from sqlalchemy.orm import load_only

from app.api.utils import apply_keyword_filter, apply_order, paginate
from app.models.directing import Sequence
from app.models.studio_projects import Chapter, ChapterHistory
from app.schemas.studio.chapter_sources import OutlineMatch
from app.schemas.studio.story_identities import StoryDetails
from app.services.chapters.canvases import canvas_counts
from app.services.chapters.fact_use import _saved, project_outline_changes
from app.services.chapters.project_recommendations import local_people, review_match
from app.services.studio.project_access import allows_chapter, readable_projects
from app.services.studio.story_identities import ProjectStoryGraph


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


async def filter_chapters(db, project_id, identity_id, q, first_index, last_index, page, page_size):
    """只预选最新正式版本有对应的章节，按权限和有效引用核对后再分页。"""
    stmt = _query([project_id], q, first_index, last_index).order_by(Chapter.index)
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


def _query(project_ids, q, first_index, last_index):
    stmt = select(Chapter).where(Chapter.project_id.in_(project_ids))
    if first_index is not None:
        stmt = stmt.where(Chapter.index >= first_index)
    if last_index is not None:
        stmt = stmt.where(Chapter.index <= last_index)
    stmt = apply_keyword_filter(stmt, q=q, fields=[Chapter.title, Chapter.summary])
    return stmt


async def chapter_page(db, project_id, q, first_index, last_index, order, is_desc, page, page_size):
    """在分页前核实可读章节，再统计当页画布和场次。"""
    projects = [project_id] if project_id is not None else await readable_projects(db)
    stmt = _query(projects, q, first_index, last_index)
    # 先核对单章资格，避免检索总数和分页位置暴露已失权的章节。
    candidates = await db.scalars(stmt.options(load_only(Chapter.id, Chapter.project_id)))
    visible = [chapter.id for chapter in candidates if await allows_chapter(db, chapter, "read")]
    stmt = stmt.where(Chapter.id.in_(visible))
    stmt = apply_order(
        stmt,
        model=Chapter,
        order=order,
        is_desc=is_desc,
        allow_fields={"index", "title", "created_at", "updated_at", "status"},
        default="index",
    )
    items, total = await paginate(db, stmt=stmt, page=page, page_size=page_size)

    chapter_ids = [c.id for c in items]
    counts = await canvas_counts(db, chapter_ids)
    sequence_count_by_chapter: dict[str, int] = {}
    if chapter_ids:
        count_stmt = (
            select(Sequence.chapter_id, func.count(Sequence.id))
            .where(Sequence.chapter_id.in_(chapter_ids), Sequence.is_current.is_(True))
            .group_by(Sequence.chapter_id)
        )
        res = await db.execute(count_stmt)
        sequence_count_by_chapter = {str(ch_id): int(cnt) for ch_id, cnt in res.all()}

    return items, total, counts, sequence_count_by_chapter
