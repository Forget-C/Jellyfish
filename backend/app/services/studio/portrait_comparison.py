"""补图历史只读核对，不把当前选角或资料当作原任务输入及交付目标。"""

from collections import defaultdict
from hashlib import sha256

from sqlalchemy import or_, select

from app.models.studio_asset_images import ActorImage
from app.models.studio_assets import Actor, Character
from app.services.studio.project_access import allows_project


def _fingerprint(text):
    return sha256(text.encode()).hexdigest()


async def _choices(db, actor_ids):
    """只记录成员编号，不把未选原件登记为任务参考。"""
    choices = defaultdict(dict)
    for row in await db.execute(select(
        ActorImage.actor_id, ActorImage.id, ActorImage.is_primary, ActorImage.is_view_default, ActorImage.view_angle,
    ).where(ActorImage.actor_id.in_(actor_ids), ActorImage.file_id.is_not(None),
            or_(ActorImage.is_primary.is_(True), ActorImage.is_view_default.is_(True)))):
        if row.is_primary:
            choices[row.actor_id]["primary"] = row.id
        if row.is_view_default:
            choices[row.actor_id][row.view_angle] = row.id
    return choices


async def portrait_basis(db, actor):
    """未选用的演员和角色文字只留摘要，不送往提供方，也不进入公开结果。"""
    roles = {}
    if actor.project_id:
        roles = {row.id: _fingerprint(row.description) for row in await db.execute(select(
            Character.id, Character.description,
        ).where(Character.project_id == actor.project_id, Character.default_actor_id == actor.id))}
    return {"roles": roles, "appearance": _fingerprint(actor.description),
            "choices": (await _choices(db, [actor.id]))[actor.id]}


async def portrait_changes(db, rows):
    """仅向能读取当前项目资料的原发起人提供变化。历史任务无基线时不猜测。"""
    rows = [r for r in rows if r.target_type == "actor_portrait" and r.portrait_basis]
    allowed = {project for project in {r.project_id for r in rows} if project is None or await allows_project(db, project, "read")}
    rows = [r for r in rows if r.project_id in allowed]
    if not rows:
        return {}
    ids = {r.target_id for r in rows}
    actors = {actor.id: actor for actor in await db.scalars(select(Actor).where(Actor.id.in_(ids)))}
    choices = await _choices(db, ids)
    role_ids = {key for r in rows for key in r.portrait_basis["roles"]}
    roles = {role.id: role for role in await db.execute(select(
        Character.id, Character.project_id, Character.created_at, Character.name, Character.description,
        Character.default_actor_id, Actor.name.label("actor_name"),
    ).outerjoin(Actor, (Actor.id == Character.default_actor_id) & (Actor.project_id == Character.project_id))
        .where(Character.id.in_(role_ids)))} if role_ids else {}
    changes = {}
    for row in rows:
        actor = actors.get(row.target_id)
        if not actor or actor.created_at > row.created_at or actor.project_id != row.project_id:
            changes[row.id] = {"unavailable": True}
            continue
        basis = row.portrait_basis
        current = choices[actor.id]
        # 仅比较原来已有的选择，首次补齐缺项不标记为替换。
        replaced = [key for key, member in basis["choices"].items() if current.get(key) != member]
        changes[row.id] = {
            "defaults": replaced,
            "roles": _changed_roles(row, roles),
            "appearance": actor.description if basis["appearance"] != _fingerprint(actor.description) else None,
        }
    return changes


def _changed_roles(row, roles):
    result = []
    for key, fingerprint in row.portrait_basis["roles"].items():
        role = roles.get(key)
        if not role or role.project_id != row.project_id or role.created_at > row.created_at:
            continue
        recast = role.default_actor_id != row.target_id
        edited = _fingerprint(role.description) != fingerprint
        if recast or edited:
            result.append({"id": key, "name": role.name, "recast": recast, "current_actor": role.actor_name,
                           "description": role.description if edited else None})
    return result
