"""项目身份变更只迁移正式关联，已有章史和制作引用保留原编号。"""
from copy import deepcopy

from fastapi import HTTPException
from sqlalchemy import select

from app.models.story_evidence import StoryChapterSource
from app.models.studio_projects import Chapter, ChapterHistory
from app.schemas.studio.story_splits import ChapterLink
from app.services.studio.project_access import allows_chapter
from app.services.studio.story_change_log import fingerprint


async def links(graph, targets):
    """只在有章权限时展示序号和关联编号。回执不复制姓名、原文或章史内容。"""
    items = []
    query = select(Chapter).where(
        Chapter.project_id == graph.project_id, Chapter.understanding['project_matches'].is_not(None)
    ).order_by(Chapter.index).with_for_update().execution_options(populate_existing=True)
    for chapter in await graph.db.scalars(query):
        for match in (chapter.understanding or {}).get('project_matches', []):
            if match['project_identity_id'] not in targets:
                continue
            if not await allows_chapter(graph.db, chapter, 'read') or not await allows_chapter(
                    graph.db, chapter, 'update'):
                raise HTTPException(403, '缺少关联章节的核对权限')
            history_id = await graph.db.scalar(select(ChapterHistory.id).where(
                ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1).with_for_update())
            if not history_id:
                raise HTTPException(409, '请先核对关联章节的正式版本')
            items.append(ChapterLink(
                id=fingerprint([chapter.id, match['owner']]), index=chapter.index, history_id=history_id,
                target=match['project_identity_id'],
                roles=[item['project_role_id'] for item in match.get('role_matches', [])]))
    return items


async def validate_split(graph, plan, command):
    """同一有效章源不能既指向一人又支撑另一人的属性或关系。"""
    selected = {row.history_id: command.assignments[row.id] for row in plan.chapters}
    if not selected:
        return
    groups = [(command.assignments.get(fact.id, command.retain), fact) for fact in plan.facts]
    groups.extend((command.assignments[str(link.before.id)], fact) for link in plan.links for fact in link.facts)
    sources = await graph.db.scalars(select(StoryChapterSource).where(
        StoryChapterSource.project_id == graph.project_id,
        StoryChapterSource.history_id.in_(selected)).with_for_update())
    origins = {row.request_id: selected[row.history_id] for row in sources}
    for owner, fact in groups:
        for group in fact.groups:
            if any(ref not in fact.withdrawn and origins.get(str(ref.request_id), owner) != owner
                   for ref in group.sources):
                raise HTTPException(409, '章节关联与采用该出处的事实或关系归属不一致，请重新核对')


async def migrate(graph, items, owners, people, duplicates=None):
    """同一事务中追加章史。仅跟随仍在当前版本生效的出处，不恢复已撤回项。"""
    from app.services.chapters.history import archive
    from app.services.chapters.project_recommendations import local_people, shared_basis
    from app.services.task_service import TaskService

    db = graph.db
    moved = []
    for item in items:
        previous = await db.get(ChapterHistory, item.history_id)
        chapter = await db.get(Chapter, previous.chapter_id, with_for_update=True)
        state = deepcopy(chapter.understanding)
        match = next(m for m in state['project_matches'] if fingerprint([chapter.id, m['owner']]) == item.id)
        target = owners[item.id]
        if target:
            person = people[target]
            role_ids = {role.id for role in person.roles}
            if not set(item.roles) <= role_ids:
                raise HTTPException(409, '请核对章节关联与故事角色的归属')
            # 拆分后原编号仍需核对；仅在撤销拆分时同步原关联的版本。
            if target == item.target and duplicates is not None:
                continue
            if target != item.target:
                match.update(project_identity_id=target, project_revision=person.revision,
                             match_basis=shared_basis(local_people(state)[match['owner']], person))
        else:
            state['project_matches'].remove(match)
            state.setdefault('pending_project_matches', []).append(dict(match, needs_review=True))
        if target != item.target:
            chapter.understanding = state
            await archive(db, chapter, decision=True)
        current = await db.scalar(select(ChapterHistory.id).where(
            ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
        rows = await db.scalars(select(StoryChapterSource).where(
            StoryChapterSource.project_id == graph.project_id,
            StoryChapterSource.chapter_id == chapter.id,
            StoryChapterSource.history_id == item.history_id).with_for_update())
        facts = {}
        moved.append(dict(before=item.history_id, after=current, facts=facts))
        for source in rows:
            if not target and source.owner == match['owner']:
                continue
            facts[source.request_id] = source.fact_id
            source.fact_id = (duplicates or {}).get(source.fact_id, source.fact_id)
            source.history_id = current
        if target != item.target:
            await TaskService(db).invalidate_source(chapter)
    return moved
