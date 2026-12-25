"""从正式章内阶段提出可选择的角色变更，旧章关联只读。"""
from fastapi import HTTPException
from pydantic import BaseModel, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import load_only

from app.models.studio_projects import Chapter, ChapterHistory
from app.schemas.studio.story_identities import RoleWrite, StoryDetails, StoryWrite
from app.services.studio.project_access import allows_chapter
from app.services.studio.story_identities import ProjectStoryGraph, alias_conditions


class ChapterRolePreview(BaseModel):
    """版本和所属角色均由正式资料确定，客户端只确认已经看过的建议。"""
    revision: int
    local_id: str
    project_role_id: str | None
    traits: list[str]
    links: list[str]


async def visible_links(db, project_id):
    """仅列出可读章节的正式对应，不按姓名归并未确定的阶段。"""
    latest = select(func.max(ChapterHistory.id)).where(
        ChapterHistory.chapter_id == Chapter.id).correlate(Chapter).scalar_subquery()
    chapters = select(Chapter, latest).where(Chapter.project_id == project_id).options(
        load_only(Chapter.id, Chapter.index, Chapter.project_id, Chapter.title)).order_by(Chapter.index)
    links = {}
    for chapter, history_id in await db.execute(chapters):
        if not history_id or not await allows_chapter(db, chapter, 'read'):
            continue
        matches = await db.scalar(select(ChapterHistory.content['understanding']['project_matches']).where(
            ChapterHistory.id == history_id))
        for match in matches or []:
            roles = match.get('role_matches', [])
            labels = [row['name'] for row in roles if not row.get('needs_review')]
            label = '、'.join(labels) if labels and not match.get('needs_review') else '阶段未定'
            links.setdefault(match['project_identity_id'], []).append(f'第{chapter.index}章 {chapter.title} · {label}')
    return links


def compare(person, match, local, links):
    """仅显式关联时允许更新，重名和失效关联都不推测。"""
    link = next((r for r in match.get('role_matches', []) if r['role_id'] == local['role_id']), None)
    target = link and link['project_role_id']
    existing = next((r for r in person.roles if r.id == target and r.identity_id == person.id), None)
    kind, reason = '新增', '本章有明确阶段，请核对是否新建故事角色'
    if link:
        changed = link.get('needs_review') or link.get('name') != local['name']
        if (changed or not existing or existing.confirmation != 'confirmed'
                or existing.decision_id != link['role_decision'] or existing.plot_scope != local['scope']):
            kind, reason = '冲突', '关联角色或剧情范围已变化，请重新核对'
        elif set(local['traits']) <= set(existing.traits):
            kind, reason = '一致', '项目角色已包含这些阶段特征'
        else:
            kind, reason = '补充', '仅向关联角色补充本章阶段特征'
    elif any(local['name'] in (r.name, r.stage) for r in person.roles):
        kind, reason = '关联', '项目已有同名阶段，请先核对角色关联'
    before = [' · '.join(filter(None, [r.name, r.stage, r.plot_scope, *r.traits, r.evidence])) for r in person.roles]
    return dict(kind=kind, field='role', owner=local['owner'], target=person.id, name=person.attributes['display_name'],
                start=local['start'], excerpt=local['excerpt'], value=local['name'], reason=reason,
                before=before or ['隐含默认角色'], conditions={'stage': local['name'], 'scope': local['scope']},
                role=ChapterRolePreview(revision=person.revision, local_id=local['role_id'], project_role_id=target,
                                        traits=local['traits'], links=links.get(person.id, [])),
                impact='只应用所选阶段，保留身份资料，不回填旧章或改动制作角色')


async def adopt(db, chapter, item, action, source):
    """仅采用服务端重读的正式角色，项目侧保存定位，不复制受限原句。"""
    preview = item.role
    if not preview or {'新增': '新建故事角色', '补充': '更新故事角色'}.get(item.kind) != action:
        raise HTTPException(409, '请重新核对角色建议')
    graph = ProjectStoryGraph(db, chapter.project_id)
    person, = (await graph.details(StoryDetails(ids=(item.target,)))).items
    previous = next((role for role in person.roles if role.id == preview.project_role_id), None)
    evidence = f'第{chapter.index}章 · {chapter.id} · 版本 {source.history_id} · #{source.start + 1}–{source.end}'
    try:
        if previous:
            fields = previous.model_dump(include=set(RoleWrite.model_fields))
            fields['traits'] = list(dict.fromkeys([*previous.traits, *preview.traits]))
            fields['evidence'] = previous.evidence + '；' + evidence
            role = RoleWrite(**fields)
        else:
            role = RoleWrite(name=item.value, stage=item.value, traits=preview.traits,
                             plot_scope=item.conditions['scope'], evidence=evidence, confirmation='confirmed')
        change = StoryWrite(request_id=source.request_id, identity_id=person.id, expected_revision=preview.revision,
                            attributes=person.attributes, statements=person.statements, role=role,
                            alias_conditions=alias_conditions(person))
    except ValidationError as error:
        raise HTTPException(422, '请核对角色名称、范围、特征和出处长度') from error
    await graph.submit(change)
