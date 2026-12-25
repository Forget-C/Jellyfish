"""只读核对正式章史实际采用的项目依据。姓名命中和工具查阅不证明采用。"""
import os
from collections import defaultdict
from hashlib import sha256

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import load_only

from app.models.studio_projects import Chapter, ChapterHistory
from app.schemas.studio.story_identities import StoryDetails
from app.services.chapters.project_recommendations import local_people, review_match
from app.services.directing.task_budget import source_limits
from app.services.studio.project_access import allows_chapter
from app.services.studio.story_identities import ProjectStoryGraph


class ImpactScope(BaseModel):
    """仅返回选章所需的正式内容摘要和当前额度，执行时仍需重新核实。"""
    instance: str | None
    executable: bool
    characters: int
    identities: int
    decisions: int
    links: int
    limits: dict[str, dict[str, int]]


class ChapterImpact(BaseModel):
    """对应正式版本里一条可单独核对的身份或阶段。"""
    chapter_id: str
    index: int
    title: str
    history_id: int
    owner: str
    project_identity_id: str | None = None
    target: str
    name: str
    original: str
    current: str
    question: str
    adopted: bool
    excerpt: str
    start: int | None
    source_version: str
    scope: ImpactScope


async def impact_person(graph, target):
    """按固定目标重读项目身份，已移除的身份不可用。"""
    try:
        return (await graph.details(StoryDetails(ids=(target,)))).items[0]
    except HTTPException as error:
        if error.status_code != 404:
            raise
        return None


def _row(chapter, record, scope, local, target, original, current, question, adopted=True, person_id=None):
    text = record.content['raw_text']
    excerpt = local.get('excerpt', '')
    start = local.get('start')
    if not excerpt or start is None or text[start:start + len(excerpt)] != excerpt:
        start = None
        excerpt = ''
    return ChapterImpact(
        scope=scope, chapter_id=chapter.id, index=chapter.index, title=chapter.title, history_id=record.id,
        project_identity_id=person_id or target, owner=local.get('owner') or local['id'], name=local['name'], target=target,
        original=original, current=current, question=question, adopted=adopted,
        excerpt=excerpt, start=start, source_version=sha256(text.encode()).hexdigest())


async def _linked(graph, chapter, record, scope, local, link, person):
    target = link['project_identity_id']
    reason = await review_match(graph, local, person, link) if person else '关联目标已失效'
    if reason:
        basis = link.get('match_basis', [])
        old = '、'.join(value for _, value in basis) or link.get('reason') or '已确认项目关联'
        current = '原目标不可用'
        if person:
            fields = {field for field, _ in basis}
            current = '、'.join([person.attributes['display_name'], *(
                f.value for f in person.facts if f.field in fields and f.value and f.statement == 'affirmed')])
        yield _row(chapter, record, scope, local, target, old, current, reason)
    if person:
        for stage in link.get('role_matches', []):
            role = next((r for r in person.roles if r.id == stage['project_role_id']), None)
            if role and role.decision_id == stage['role_decision'] and role.confirmation == 'confirmed':
                continue
            current = f'{role.name} · {role.stage} · {role.evidence}' if role else '原阶段不可用'
            yield _row(chapter, record, scope, stage, stage['project_role_id'], stage['scope'], current,
                       '核对故事角色阶段与适用范围', person_id=target)


async def chapter_impacts(db, project_id):
    """先查当前正式关联，再按发生变化的对象和同名称谓找候选。"""
    graph = ProjectStoryGraph(db, project_id)
    latest = select(func.max(ChapterHistory.id)).where(
        ChapterHistory.chapter_id == Chapter.id).correlate(Chapter).scalar_subquery()
    stmt = select(Chapter, latest).where(
        Chapter.project_id == project_id).options(
            load_only(Chapter.id, Chapter.title, Chapter.index, Chapter.project_id, Chapter.draft_instance_id)).order_by(Chapter.index)
    limits = source_limits(os.getenv('JELLYFISH_SOURCE_LIMITS', '{}'))
    people, changed = {}, defaultdict(dict)
    names = defaultdict(set)
    rows, candidates = [], []
    for chapter, history_id in await db.execute(stmt):
        if not history_id or not await allows_chapter(db, chapter, 'read'):
            continue
        record = await db.get(ChapterHistory, history_id)
        if not record:
            continue
        state = record.content.get('understanding') or {}
        links = {m['owner']: m for m in state.get('project_matches', [])}
        identities = local_people(state)
        if not identities:
            continue
        scope = ImpactScope(
            instance=chapter.draft_instance_id, executable=await allows_chapter(db, chapter, 'execute'),
            characters=len(record.content['raw_text']), identities=len(identities), links=len(links),
            decisions=len(record.content.get('manual_decisions') or []), limits=limits)
        for owner, local in identities.items():
            link = links.get(owner)
            target = link['project_identity_id'] if link else ''
            if link:
                if target not in people:
                    people[target] = await impact_person(graph, target)
                impacts = [row async for row in _linked(graph, chapter, record, scope, local, link, people[target])]
                if impacts:
                    rows.extend(impacts)
                    for impact in impacts:
                        changed[target][impact.target] = impact.current
                    names[local['name']].add(target)
                    if people[target]:
                        names[people[target].attributes['display_name']].add(target)
            candidates.append((chapter, history_id, scope, local, target, {row.target for row in impacts} if link else set()))
    for chapter, history_id, scope, local, target, adopted in candidates:
        keys = [target] if target in changed else [] if target else sorted(names[local['name']])
        if not keys:
            continue
        record = await db.get(ChapterHistory, history_id)
        if record:
            for key in keys:
                for subject, current in changed[key].items():
                    if subject not in adopted:
                        rows.append(_row(chapter, record, scope, local, subject, local.get('reason') or local['name'],
                                         current, '同一身份，未采用变化项' if target else '仅同名，未确认对应', False, key))
    return rows
