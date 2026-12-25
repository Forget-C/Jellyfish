"""在同一项目和章节锁内新建所选身份及依赖它们的正式资料。"""
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.core.story_relations import relations
from app.schemas.studio.story_identities import StoryDetails
from app.services.chapters import new_project_identity, project_differences, project_relations
from app.services.chapters.confirmation_review import digest
from app.services.chapters.role_changes import assignment_options
from app.services.studio.story_identities import ProjectStoryGraph


class DependentProposal(BaseModel):
    """仅列出至少依赖一个新身份的可选项。"""
    token: str
    action: Literal['新建故事角色', '采用关系']
    requires: list[str]
    owner: str
    peer: str = ''
    role_id: str = ''
    semantic: str = ''
    label: str
    start: int
    excerpt: str
    conditions: dict[str, str]


class IdentityGroup(BaseModel):
    """一组主动勾选的身份、属性及关联资料。"""
    model_config = ConfigDict(extra='forbid')
    identities: list[new_project_identity.CreateIdentity] = Field(min_length=1, max_length=10)
    dependent: list[str] = Field(max_length=255)


async def dependencies(db, chapter):
    """章内编号只用于预览，提交时按实际项目编号重新核对规范方向与适用范围。"""
    new = {item.owner: item for item in await new_project_identity.proposals(db, chapter)}
    if not new:
        return []
    state = chapter.understanding
    result = []
    for row in assignment_options(state, chapter.raw_text):
        owner = row['owner']
        if row['kind'] != 'role' or owner not in new:
            continue
        result.append(DependentProposal(
            token=digest([new[owner].token, row]), action='新建故事角色', requires=[owner], owner=owner,
            role_id=row['role_id'], label=' · '.join([row['identity'], row['name'], *row['traits']]),
            start=row['start'], excerpt=row['excerpt'], conditions={'scope': row['scope']}))
    graph = ProjectStoryGraph(db, chapter.project_id)
    linked = dict(new)
    for match in state.get('project_matches', []):
        if match.get('needs_review'):
            continue
        try:
            person, = (await graph.details(StoryDetails(ids=(match['project_identity_id'],)))).items
            linked[match['owner']] = person
        except HTTPException as error:
            if error.status_code != 404:
                raise
    for row in state.get('relations', []):
        ends = [row['source'], row['target']]
        requires = [key for key in ends if key in new]
        if not requires or chapter.raw_text[row['start']:row['end']] != row['excerpt']:
            continue
        values = project_relations.setting(row, linked)
        if not values:
            continue
        left, right = (linked[key] for key in ends)
        values.pop('source_id')
        values.pop('target_id')
        result.append(DependentProposal(
            token=digest([chapter.id, row, left.id, right.id, left.attributes, right.attributes]),
            action='采用关系', requires=requires, owner=ends[0], peer=ends[1],
            semantic=values.pop('semantic'), conditions=values, start=row['start'], excerpt=row['excerpt'],
            label=' · '.join([left.attributes['display_name'], row['forward'], right.attributes['display_name']])))
    return result


def _matches(item, proposal, targets):
    if (item.owner, item.start, item.excerpt) != (proposal.owner, proposal.start, proposal.excerpt):
        return False
    if proposal.role_id:
        return item.role and item.role.local_id == proposal.role_id
    first, second = relations()[proposal.semantic].normalize(targets[proposal.owner], targets[proposal.peer])
    return (item.semantic == proposal.semantic and item.target == first and item.peer_id == second
            and item.conditions == proposal.conditions)


async def create(db, chapter, choice):
    """依赖项已失效、端点被取消或写入失败时，交由请求事务整体回滚。"""
    options = {row.token: row for row in await dependencies(db, chapter)}
    created = await new_project_identity.create_many(db, chapter, choice.identities)
    targets = {row['owner']: row['project_identity_id'] for row in chapter.understanding['project_matches']}
    for token in choice.dependent:
        proposal = options.pop(token, None)
        if not proposal or not all(owner in created for owner in proposal.requires):
            raise HTTPException(409, '关联资料或所选端点已变化，请重新核对')
        items = await project_differences.differences(db, chapter)
        item = next((row for row in items if row.kind == '新增' and _matches(row, proposal, targets)), None)
        if not item:
            raise HTTPException(409, '无法采用所选资料，整组未提交')
        await project_differences.decide(db, chapter, project_differences.SuggestionChoice(
            token=item.token, action=proposal.action, reason='与所属身份一并确认，可跨章使用'))
    return created
