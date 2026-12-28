"""从采用稿与 S04b 正式关联核实项目故事角色，不猜测阶段。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.models.studio_assets import Character
from app.models.studio_projects import ShootingPlan
from app.schemas.studio.role_casting import RoleCasting
from app.schemas.studio.story_identities import StoryDetails
from app.services.chapters.confirmation_review import digest
from app.services.chapters.project_recommendations import local_people, review_match
from app.services.chapters.role_changes import assignment_options
from app.services.chapters.scene_character import validate_position
from app.services.studio.project_access import allows_story, require_chapter, require_project
from app.services.studio.story_identities import ProjectStoryGraph


async def linked_role(graph, chapter, script, member):
    """采用稿、正式章内身份和项目对应三者一致时才允许从这里设默认。"""
    state = chapter.understanding or {}
    owner = member.get('identity_id')
    local = local_people(state).get(owner)
    basis = script.get('identity_basis') or {}
    if not local or basis.get('status') != 'confirmed' or chapter.understanding_unsaved:
        return None
    assigned = next((r for r in basis['assignments'] if r['owner'] == owner), None)
    match = next((r for r in state.get('project_matches', []) if r['owner'] == owner), None)
    options = [r for r in assignment_options(state, chapter.raw_text) if r['owner'] == owner]
    if not assigned or not match or not any(r['kind'] == 'identity' and r['key'] == assigned['key']
                                             for r in options):
        return None
    person = (await graph.details(StoryDetails(ids=(match['project_identity_id'],)))).items[0]
    if person.attributes.get('kind') != 'person' or await review_match(graph, local, person, match):
        return None
    stages = state.get('story_roles', {}).get(owner, local).get('roles', [])
    if not stages and not assigned['roles'] and not person.roles and not member.get('role_id'):
        return person, None, match
    if not member.get('role_id') and (len(stages) != 1 or stages != assigned['roles']):
        return None
    stage_id = member.get('role_id') or stages[0]['id']
    return _linked_stage(person, match, stage_id, stages, assigned, options)


def _linked_stage(person, match, stage_id, stages, assigned, options):
    """阶段原文、归属及项目决定均须能从正式对应回查。"""
    stage = next((r for r in stages if r['id'] == stage_id), None)
    link = next((r for r in match.get('role_matches', []) if r['role_id'] == stage_id), None)
    if not stage or stage not in assigned['roles'] or not link or link.get('needs_review'):
        return None
    if not any(r['kind'] == 'role' and r['key'] == link['key'] for r in options):
        return None
    for role in person.roles:
        if (role.id == link['project_role_id'] and role.identity_id == person.id
                and role.decision_id == link['role_decision'] and role.confirmation == 'confirmed'):
            return person, role, match
    return None


def casting_key(person, role):
    return f"{person.id}:{role.id if role else ''}"


async def project_view(db, project, person, role, *, link=None, lock=False):
    """只展示仍归本项目的候选。阶段修订后原对应不直接生效。"""
    record = (project.role_casting or {}).get(casting_key(person, role), {})
    decision = role.decision_id if role else None
    ids = record.get('candidates', []) if record.get('decision') == decision else []
    names = {}
    if ids:
        query = select(Character.id, Character.name).where(
            Character.project_id == project.id, Character.id.in_(ids)).order_by(Character.id)
        names = dict((await db.execute(query.with_for_update() if lock else query)).all())
    candidates = [dict(id=key, name=names[key]) for key in ids if key in names]
    default = record.get('default_id')
    stage = '隐含默认角色'
    if role:
        stage = ' · '.join(dict.fromkeys([role.name, role.stage]))
    return RoleCasting(identity_id=person.id, identity_name=person.attributes['display_name'],
                       role_id=role.id if role else None, stage=stage,
                       candidates=candidates, default_id=default if default in names else None,
                       basis=digest([person.request_id, decision, link, record, candidates]))


async def read(db, project_id, identity_id, role_id):
    """项目入口按身份及所属阶段独立读取，不要求打开某一拍摄方案。"""
    project = await require_project(db, project_id, 'read')
    if not await allows_story(db, project_id, 'read'):
        raise HTTPException(403, '无权读取故事资料')
    graph = ProjectStoryGraph(db, project_id)
    person = (await graph.details(StoryDetails(ids=(identity_id,)))).items[0]
    role = next((r for r in person.roles if r.id == role_id and r.confirmation == 'confirmed'), None)
    if not role and (role_id is not None or person.roles):
        raise HTTPException(422, '请选择明确的项目故事角色')
    return await project_view(db, project, person, role)


async def resolve(db, project_id, position, *, write=False):
    """先锁章与方案，再锁项目。确认时根据位置重新定位并比对所见依据。"""
    chapter = await require_chapter(db, position.chapter_id, 'read', lock=write)
    if chapter.project_id != project_id:
        raise HTTPException(404, '章节不属于该项目')
    plan = await db.get(ShootingPlan, (chapter.id, str(position.plan_id)), with_for_update=write)
    if not plan:
        raise HTTPException(404, '方案不存在')
    validate_position(plan, position)
    project = await require_project(db, project_id, 'read', lock=write)
    if not await allows_story(db, project_id, 'read'):
        raise HTTPException(403, '无权读取故事资料')
    if write:
        await require_project(db, project_id, 'update')
        if not await allows_story(db, project_id, 'update'):
            raise HTTPException(403, '无权维护故事角色对应')
    member = next(p for scene in plan.structured_script['scenes'] if scene['id'] == position.scene_id
                  for p in scene['participants'] if p['id'] == position.participant_id)
    linked = await linked_role(ProjectStoryGraph(db, project_id), chapter, plan.structured_script, member)
    if not linked:
        if write:
            raise HTTPException(409, '没有有效的项目故事角色关联')
        return None
    person, role, match = linked
    link = [chapter.id, plan.id, plan.revision, position.participant_id, match]
    view = await project_view(db, project, person, role, link=link, lock=write)
    if not write:
        return view
    if position.basis != view.basis:
        raise HTTPException(409, '项目对应或方案已变化，请重新核对')
    character = await db.get(Character, position.character_id, with_for_update=True)
    if not character or character.project_id != project_id or character.id != position.character_id:
        raise HTTPException(422, '请选择本项目可用的制作角色')
    if character.name != position.character_name:
        raise HTTPException(409, '制作角色名称已变化，请重新核对')
    key = casting_key(person, role)
    records = project.role_casting or {}
    candidates = list(dict.fromkeys([*(c.id for c in view.candidates), character.id]))
    record = dict(candidates=candidates, decision=role.decision_id if role else None,
                  default_id=character.id if position.action == 'default' else view.default_id,
                  revision=records.get(key, {}).get('revision', 0) + 1)
    project.role_casting = {**records, key: record}
    return await project_view(db, project, person, role, link=link)
