"""只撤销指定版本的章节关联，保留当前章稿和独立编辑。"""
from copy import deepcopy
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import select

from app.models import StoryDecision
from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_undo import UndoEntry
from app.services.studio.story_change_log import record
from app.models.story_evidence import StoryChapterSource
from app.models.studio_projects import Chapter, ChapterHistory
from app.services.studio.project_access import allows_chapter


class LinkCorrection(BaseModel):
    request_id: str
    before: int
    after: int


async def latest_move(db, chapter):
    """关联调整只保存前后章史编号，保留各自正式版本。"""
    after, before = await db.scalars(select(ChapterHistory.id).where(
        ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(2).with_for_update())
    return dict(before=before, after=after)


async def record_correction(db, chapter):
    """章内改派与项目变更共用同一撤销上限。"""
    from app.services.studio.story_identities import ProjectStoryGraph

    move = await latest_move(db, chapter)
    key = uuid4()
    command = LinkCorrection(request_id=str(key), **move)
    receipt = UndoEntry(change_id=key, title=f'关联调整 · 第 {chapter.index} 章')
    await record(ProjectStoryGraph(db, chapter.project_id), 'links', command, receipt, dict(moved=[move]))


async def _read(graph, move):
    db = graph.db
    previous = await db.get(ChapterHistory, move['before'])
    result = await db.get(ChapterHistory, move['after'])
    if not previous or not result or previous.chapter_id != result.chapter_id:
        return None
    chapter = await db.scalar(select(Chapter).where(
        Chapter.project_id == graph.project_id, Chapter.id == result.chapter_id
    ).with_for_update().execution_options(populate_existing=True))
    if not chapter:
        return None
    if not await allows_chapter(db, chapter, 'read') or not await allows_chapter(db, chapter, 'update'):
        raise HTTPException(403, '缺少关联章节的核对权限')
    return chapter, previous, result


def _matches(content):
    return {item['owner']: item for item in (content.get('understanding') or {}).get('project_matches', [])}


async def _conflict(graph, chapter, match, dependencies):
    from app.services.chapters.project_recommendations import local_people, review_match

    data = await graph.db.scalar(graph.current_receipts().where(
        StoryDecision.identity_id == match['project_identity_id']))
    local = local_people(chapter.understanding or {}).get(match['owner'])
    if not data or not local:
        return '原身份已移除或不再有效'
    person = StoryIdentity.model_validate(data)
    dependencies.append(person.request_id)
    roles = {(role.id, role.decision_id) for role in person.roles if role.confirmation == 'confirmed'}
    if any((role['project_role_id'], role['role_decision']) not in roles for role in match.get('role_matches', [])):
        return '原角色已变更，请先核对'
    return await review_match(graph, local, person, match)


async def inspect_moves(graph, row, item, dependencies):
    """检查被移至待核对的关联，避免仅从现有项目目标反查时遗漏。"""
    for move in row.restore['moved']:
        records = await _read(graph, move)
        if not records:
            item.status, item.reason = 'blocked', '原章节或章史已删除，不能恢复'
            return
        chapter, previous, result = records
        latest = await graph.db.scalar(select(ChapterHistory.id).where(
            ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1).with_for_update())
        dependencies.append(latest)
        if chapter.understanding_unsaved or (latest != result.id and (
                'facts' in move or chapter.raw_text != result.content['raw_text']
                or chapter.understanding != result.content['understanding'])):
            item.status, item.reason = 'blocked', '关联章节有后续修改，请重新核对当前所指和出处'
        elif latest != result.id and item.status == 'ready':
            item.status, item.reason = 'choice', '章稿有后续编辑，选中仅恢复原关联，保留其他修改'
        before, after = _matches(previous.content), _matches(result.content)
        for key in sorted(before.keys() | after.keys()):
            if before.get(key) == after.get(key):
                continue
            if row.operation == 'links' and key in before:
                if reason := await _conflict(graph, chapter, before[key], dependencies):
                    item.status, item.reason = 'blocked', reason
            original = before.get(key, {}).get('project_identity_id', '未关联')
            target = after.get(key, {}).get('project_identity_id', '未关联')
            item.reason += f' · 第 {chapter.index} 章 {original} → {target}'


def _original_ids(row):
    if row.operation == 'split':
        return {row.receipt['plan']['original']['id']}
    return {row.restore['keep']['id'], row.restore['absorb']['id']}


async def restore(graph, row):
    """合并拆分只移动原先跟随的出处。不得重新启用已撤回或已失效的出处。"""
    from app.services.chapters.history import archive, content
    from app.services.task_service import TaskService

    db = graph.db
    for move in row.restore['moved']:
        chapter, previous, result = await _read(graph, move)
        current = content(chapter)
        state = deepcopy(chapter.understanding)
        for field in ('project_matches', 'pending_project_matches'):
            state[field] = deepcopy((previous.content['understanding'] or {}).get(field, []))
        if row.operation in ('merge', 'split'):
            for match in state['project_matches']:
                if match['project_identity_id'] in _original_ids(row):
                    match['project_revision'] = await db.scalar(graph.current_receipts().where(
                        StoryDecision.identity_id == match['project_identity_id']).with_only_columns(StoryDecision.revision))
        chapter.understanding = state
        migration = 'facts' in move
        await archive(db, chapter, None if migration else current, decision=True)
        if migration:
            latest = await db.scalar(select(ChapterHistory.id).where(
                ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
            sources = await db.scalars(select(StoryChapterSource).where(
                StoryChapterSource.project_id == graph.project_id,
                StoryChapterSource.chapter_id == chapter.id,
                StoryChapterSource.history_id == result.id).with_for_update())
            for source in sources:
                if source.request_id not in move['facts']:
                    raise HTTPException(409, '章节新增出处，请重新核对')
                source.fact_id = move['facts'][source.request_id]
                source.history_id = latest
        await TaskService(db).invalidate_source(chapter)
