"""按真实归属核对演员与角色的删除范围。"""

import json
from hashlib import sha256

from fastapi import HTTPException
from sqlalchemy import select

from app.models.character_looks import BorrowedLookImage, CharacterLook, CharacterLookImage
from app.models.studio import Actor, Character
from app.models.task import Task
from app.core.contracts.task import TERMINAL_TASK_STATUSES
from app.services.studio.resource_references import require_no_saved_references
from app.services.studio.task_retirement import asset_task_condition
from app.schemas.studio.cast import CastRemoval, RemovalLook
from app.services.studio.actor_photo_removal import active_photo_files
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.entity_specs import entity_spec


async def inspect_removal(db, kind, entity_id):
    """核权后只列出同项目的实际选角。"""
    obj = await db.get(entity_spec(kind).model, entity_id, with_for_update=True, populate_existing=True)
    if obj is None or obj.id != entity_id:
        raise HTTPException(404, "对象不存在")
    await require_asset_scope(db, obj.project_id, "read")
    await require_asset_scope(db, obj.project_id, "delete")
    return await removal_scope(db, kind, obj)


async def removal_scope(db, kind, obj):
    """持有对象锁时验证当前使用，确认依据覆盖档案、选角和图片成员。"""
    roles = []
    performer_images = []
    if kind == "actor":
        rows = await db.execute(select(Character.name, Character.project_id).where(
            Character.default_actor_id == obj.id).order_by(Character.id).with_for_update())
        for name, project_id in rows:
            if project_id != obj.project_id:
                raise HTTPException(409, "无法确认选角归属")
            roles.append(name)
        # 实际演员是独立快照，新增记录须重新核对，但不阻止删除演员。
        if obj.project_id:
            performer_images = (await db.execute(select(CharacterLookImage.id, Character.name, CharacterLook.name)
                .join(CharacterLook, CharacterLookImage.look_id == CharacterLook.id)
                .join(Character, CharacterLook.character_id == Character.id)
                .where(Character.project_id == obj.project_id,
                       CharacterLookImage.actual_actor["id"].as_string() == obj.id)
                .order_by(CharacterLookImage.id).with_for_update())).all()
    looks = await _owned_looks(db, obj) if kind == "character" else []
    actor_id = getattr(obj, "default_actor_id", None)
    actor = None
    if actor_id:
        actor = await db.get(Actor, actor_id, with_for_update=True)
        if not actor or actor.id != actor_id or actor.project_id != obj.project_id:
            raise HTTPException(409, "无法确认选角归属")
    spec = entity_spec(kind)
    image = spec.image_model
    members = await db.execute(select(image.id, image.file_id, image.updated_at).where(
        getattr(image, spec.id_field) == obj.id).order_by(image.id).with_for_update())
    images = [tuple(row) for row in members]
    scope = [kind, obj.id, obj.project_id, obj.name, obj.created_at, obj.updated_at,
             obj.references, actor_id, actor.name if actor else None, images]
    blockers = await _blockers(db, kind, obj)
    files = [file_id for _, file_id, _ in images if file_id]
    count = len(files)
    if kind == "character":
        files.extend(ref["file_id"] for ref in obj.references or [])
    if await active_photo_files(db, files):
        blockers.append("原件仍被在途任务使用，请等待任务结束")
    scope.extend([roles, [tuple(row) for row in performer_images], [look.model_dump() for look in looks], blockers])
    review = sha256(json.dumps(scope, default=str, sort_keys=True).encode()).hexdigest()
    return CastRemoval(performer_credits=[f"{role} · {look}" for _, role, look in performer_images],
                       references=obj.references or [], roles=roles, looks=looks, image_count=count, name=obj.name,
                       default_actor=actor.name if actor else None, review=review,
                       blockers=blockers)


async def _blockers(db, kind, obj):
    blockers = []
    if kind == "character" and await db.scalar(select(BorrowedLookImage.image_id).where(
            BorrowedLookImage.character_id == obj.id).limit(1).with_for_update()):
        blockers.append("请先解除角色借用的定妆图片")
    if await db.scalar(select(Task.id).where(
            asset_task_condition(kind, obj.id), Task.target_removed.is_(False),
            Task.status.not_in(TERMINAL_TASK_STATUSES)).limit(1)):
        blockers.append("请等待相关任务结束后再删除")
    try:
        await require_no_saved_references(db, {"source_kind": kind, "source_id": obj.id},
                                          label=f"来源对象「{obj.name}」")
    except HTTPException as error:
        if error.status_code != 409:
            raise
        blockers.append(error.detail)
    return blockers


async def check_removal(db, kind, obj, review):
    """正式移除时重新核对，只有无成员且已结束的建套回执可随角色清理。"""
    result = await removal_scope(db, kind, obj)
    if result.roles:
        raise HTTPException(409, "演员仍是角色的默认演员，请先换选或解除选角")
    if result.looks:
        raise HTTPException(409, "请先处理角色的定妆照")
    if result.blockers:
        raise HTTPException(409, result.blockers[0])
    if review is None and (result.image_count or result.performer_credits or result.default_actor or obj.references):
        raise HTTPException(409, "请先核对删除范围")
    if review is not None and result.review != review:
        raise HTTPException(409, "删除范围已变化，请重新核对")
    if kind == "character":
        for look in await db.scalars(select(CharacterLook).where(CharacterLook.character_id == obj.id)):
            await db.delete(look)
        await db.flush()


async def _owned_looks(db, obj):
    """不把历史建套回执算作仍有内容的套别。"""
    rows = await db.execute(select(CharacterLook, CharacterLookImage.id, Character.id,
                                   Character.name, Character.project_id)
        .outerjoin(CharacterLookImage, CharacterLookImage.look_id == CharacterLook.id)
        .outerjoin(BorrowedLookImage, BorrowedLookImage.image_id == CharacterLookImage.id)
        .outerjoin(Character, Character.id == BorrowedLookImage.character_id)
        .where(CharacterLook.character_id == obj.id)
        .order_by(CharacterLook.id, Character.id).with_for_update())
    looks = {}
    for look, image, borrower, name, project in rows:
        if not image and not look.awaiting_first_image and not look.references:
            continue
        item = looks.setdefault(look.id, RemovalLook(id=look.id, name=look.name, borrowers=[]))
        if borrower:
            if project != obj.project_id:
                raise HTTPException(409, "无法确认借图归属")
            if name not in item.borrowers:
                item.borrowers.append(name)
    return list(looks.values())
