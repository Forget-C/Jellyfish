"""按原归属核对人物与选角。人工资料只指出所在字段，正文留在有权限的业务入口。"""
from sqlalchemy import select

from app.models import Actor, ActorImage, Character, CharacterLook, CharacterLookImage


def _casting(row):
    """仅同项目演员可作为当前人选，不据此给历史图片补记身份。"""
    if row.actor_id is None:
        return "unselected"
    if row.target != row.actor_id:
        return "unavailable"
    if row.owner != row.project_id:
        return "wrong_scope"
    return "selected"


async def people_inventory(connection, tenant_id, project_id):
    """列出本项目与本租户库档案，异常选角不展开其他项目或租户的资料。"""
    scope = (Actor.tenant_id == tenant_id) & ((Actor.project_id == project_id) | Actor.project_id.is_(None))
    actors = select(Actor.id, Actor.project_id, Actor.origin, Actor.details_editable).where(scope).order_by(Actor.id)
    photos = select(
        ActorImage.actor_id, ActorImage.id, ActorImage.file_id, ActorImage.view_angle,
        ActorImage.is_primary, ActorImage.is_view_default,
    ).join(Actor).where(scope).order_by(ActorImage.id)
    roles = select(
        Character.id, Character.project_id, Character.description, Character.default_actor_id.label("actor_id"),
        Actor.id.label("target"), Actor.project_id.label("owner"),
    ).outerjoin(Actor, (Actor.id == Character.default_actor_id) & (Actor.tenant_id == tenant_id)).where(
        Character.project_id == project_id).order_by(Character.id)
    characters = []
    for row in await connection.execute(roles):
        status = _casting(row)
        characters.append({"id": row.id, "actor_id": row.actor_id, "status": status,
                           "decision": "keep" if status in ("selected", "unselected") else "blocked",
                           "review_fields": ["description"] if row.description else []})

    fields = ("description", "hair_makeup", "costume", "props", "requirements")
    suites = select(
        CharacterLook.id, CharacterLook.character_id, CharacterLook.preferred, CharacterLook.awaiting_first_image,
        *(getattr(CharacterLook, key) for key in fields),
    ).join(Character).where(Character.project_id == project_id).order_by(CharacterLook.id)
    looks = [{"id": row.id, "character_id": row.character_id, "preferred": row.preferred,
              "decision": "keep", "awaiting_first_image": row.awaiting_first_image,
              "review_fields": [key for key in fields if row[key]]}
             for row in (await connection.execute(suites)).mappings()]
    image = CharacterLookImage
    members = select(
        image.id, image.look_id, image.file_id, image.view_angle, image.is_primary,
        image.is_view_default, image.actual_actor,
    ).select_from(image).join(CharacterLook).join(Character).where(
        Character.project_id == project_id).order_by(image.id)
    images = []
    for row in (await connection.execute(members)).mappings():
        item = dict(row)
        item["actual_actor_id"] = (item.pop("actual_actor") or {}).get("id")
        images.append(item)
    return {"characters": characters, "looks": looks, "images": images,
            "actors": [dict(row) for row in (await connection.execute(actors)).mappings()],
            "photos": [dict(row) for row in (await connection.execute(photos)).mappings()]}
