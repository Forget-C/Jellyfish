"""定妆照成员校正、移除与同套补选。"""
from fastapi import HTTPException
from sqlalchemy import and_, or_, select

from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import BorrowedLookImage, CharacterLookImage, CharacterLook
from app.models.studio import Character, FileItem, FileUsage
from app.models.task import Task, TaskInput, TaskOutput
from app.schemas.studio.character_looks import CharacterLookRead, LookAngleCorrection, LookRemoval
from app.services.task_service import TaskService
from app.services.studio.character_looks import list_looks, read_look, require_character, require_look_file
from app.services.studio.resource_references import require_no_saved_references


async def _retire_look(db, look, images):
    """失去最后一张图会令套别不可用，先核对当前参考和活动任务。"""
    target = and_(Task.target_type == "character_look_image_slot", Task.target_id == look.id)
    if await db.scalar(select(Task.id).where(
        target, Task.target_removed.is_(False), Task.status.in_(["queued", "running"]),
    ).limit(1)):
        raise HTTPException(409, "定妆照仍在生成，请等待任务结束")
    # 保留建套回执防止重放复活。随套解除的参考不应再占用来源文件。
    look.preferred = False
    look.references = None
    look.awaiting_first_image = False
    await db.flush()
    for image in images:
        await require_no_saved_references(db, {"file_id": image.file_id}, label="定妆照图片")
    await _check_active_files(db, [image.file_id for image in images])
    await TaskService(db).retire_targets(target)


async def _check_active_files(db, file_ids):
    for relation in (TaskInput, TaskOutput):
        active = select(relation.task_id).join(Task, Task.id == relation.task_id).where(
            relation.file_id.in_(file_ids), Task.status.in_(["queued", "running"]),
        ).limit(1)
        if await db.scalar(active):
            raise HTTPException(409, "定妆照图片仍被活动任务使用，请等待任务结束")


async def _lock_members(db, character_id, look_id, image_id):
    role = await require_character(db, character_id, write=True)
    images = list(await db.scalars(select(CharacterLookImage)
        .join(CharacterLook, CharacterLook.id == CharacterLookImage.look_id)
        .join(FileItem, FileItem.id == CharacterLookImage.file_id)
        .where(CharacterLook.character_id == role.id, CharacterLook.id == look_id,
               FileItem.type == "image", FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None))
        .order_by(CharacterLookImage.id).with_for_update()))
    target = next((row for row in images if row.id == image_id and row.look_id == look_id), None)
    if target is None:
        raise HTTPException(404, "定妆照图片不存在")
    return role, images, target


async def correct_look_angle(db: TenantAsyncSession, character_id: str, look_id: str,
                             image_id: str, body: LookAngleCorrection) -> CharacterLookRead:
    """沿用移除的锁和补选顺序。主图、原件与制作时依据始终绑定原成员。"""
    _, images, target = await _lock_members(db, character_id, look_id, image_id)
    defaults = {row.view_angle: row.id for row in images if row.is_view_default}
    old, new = target.view_angle, body.view_angle
    if (old != body.expected_angle or defaults.get(old) != body.previous_default_id
            or defaults.get(new) != body.destination_default_id):
        raise HTTPException(409, "定妆照已变化，请重新核对")
    await require_look_file(db, target.file_id)
    if old != new:
        target.view_angle = new
        if target.is_view_default:
            replacement = next((row for row in images if row.view_angle == old), None)
            if replacement:
                await require_look_file(db, replacement.file_id)
                replacement.is_view_default = True
        target.is_view_default = new != "UNKNOWN" and new not in defaults
        await db.flush()
    return next(look for look in await list_looks(db, character_id) if look.id == look_id)


async def remove_look_image(db: TenantAsyncSession, character_id: str, look_id: str,
                            image_id: str, confirmed: LookRemoval | None) -> list[CharacterLookRead]:
    """沿角色父链锁定成员，按列表稳定顺序补选，原件继续作为项目文件保留。"""
    role, images, target = await _lock_members(db, character_id, look_id, image_id)
    await _check_borrowers(db, role.project_id, [target.id])
    # 只保护任务依赖的成员。角色写锁阻止新任务受理，避免反向锁定 Worker 持有的任务行。
    active = await db.scalars(select(Task.input_snapshot).where(
        Task.target_type == "character_look_image_slot", Task.target_id == target.look_id,
        Task.target_removed.is_(False), Task.status.in_(["queued", "running"]),
    ))
    for snapshot in active:
        if (snapshot.get("asset_prompt_audit") or {}).get("look_image_id") == target.id:
            raise HTTPException(409, "图片正在局部修改，请等待任务结束")
        sources = (snapshot.get("asset_image_request") or {}).get("supplement_sources", [])
        if any(source["image_id"] == target.id for source in sources):
            raise HTTPException(409, "图片正在用于补图，请等待任务结束")
    if len(images) == 1:
        # 仅确认单图不能授权解除整套参考。最后一图按整套删除的同一规则复核。
        if not confirmed or len(confirmed.images) != 1 or confirmed.images[0].id != image_id:
            raise HTTPException(409, "定妆照已变化，请重新核对")
        await remove_look(db, character_id, look_id, confirmed)
        return await list_looks(db, role.id)
    await _release_member(db, role.project_id, target)
    images.remove(target)
    if target.is_primary and images:
        await require_look_file(db, images[0].file_id)
        images[0].is_primary = True
    if target.is_view_default:
        replacement = next((row for row in images if row.view_angle == target.view_angle), None)
        if replacement:
            if not (target.is_primary and replacement is images[0]):
                await require_look_file(db, replacement.file_id)
            replacement.is_view_default = True
    await db.flush()
    return await list_looks(db, role.id)


async def _check_borrowers(db, project_id, image_ids):
    """锁定具体借用。只有本项目角色可披露名称和用途。"""
    from app.models.studio_projects import ShootingPlan
    from app.services.studio.resource_references import saved_reference_matches
    if image_ids:
        used = or_(*(saved_reference_matches(db, ShootingPlan, {"look_image_id": image_id},
                                             column=ShootingPlan.design_data["_look_photos"]) for image_id in image_ids))
        if await db.scalar(select(ShootingPlan.id).where(used).limit(1)):
            raise HTTPException(409, "定妆照仍被拍摄方案使用，请先解除引用")
    rows = (await db.execute(select(BorrowedLookImage, Character)
        .outerjoin(Character, Character.id == BorrowedLookImage.character_id)
        .where(BorrowedLookImage.image_id.in_(image_ids)).with_for_update())).all()
    if any(not owner or owner.project_id != project_id for _, owner in rows):
        raise HTTPException(409, "无法核实图片使用，请重新核对")
    if rows:
        uses = "、".join(f"{owner.name}（{owner.id}）· {use.purpose} · {use.image_id}" for use, owner in rows)
        raise HTTPException(409, f"图片仍被借用：{uses}。请在对应角色的定妆照中替换或解除借用。")


async def _release_member(db, project_id, target):
    """仅改变成员对应的使用，已消费的上传回执不可再用于追加。"""
    await require_look_file(db, target.file_id)
    usage = await db.scalar(select(FileUsage).where(
        FileUsage.file_id == target.file_id, FileUsage.project_id == project_id,
        FileUsage.usage_kind == "character_look", FileUsage.source_ref == target.id,
    ).with_for_update())
    if not usage:
        raise HTTPException(409, "无法核实图片使用，请重新核对")
    usage.usage_kind = "generation_upload"
    usage.source_ref = f"removed-look:{target.id}"
    await db.delete(target)


async def remove_look(db: TenantAsyncSession, character_id: str, look_id: str,
                      confirmed: LookRemoval) -> None:
    """按确认时看到的套别和图片核对范围，逐项释放使用，整套在一个事务中移除。"""
    role = await require_character(db, character_id, write=True)
    look = await db.get(CharacterLook, look_id, with_for_update=True)
    if not look or look.id != look_id or look.character_id != role.id:
        raise HTTPException(404, "定妆照不存在")
    images = list(await db.scalars(select(CharacterLookImage).where(
        CharacterLookImage.look_id == look.id).order_by(CharacterLookImage.id).with_for_update()))
    if look.awaiting_first_image:
        current = read_look(look)
    else:
        current = next((item for item in await list_looks(db, role.id) if item.id == look.id), None)
    if (not current or len(images) != len(current.images)
            or LookRemoval.model_validate(current.model_dump()) != confirmed):
        raise HTTPException(409, "定妆照已变化，请重新核对")
    await _check_borrowers(db, role.project_id, [image.id for image in images])
    # 先锁定原件再复查依赖，与新增长期参考共用文件锁。
    for image in sorted(images, key=lambda row: row.file_id):
        await _release_member(db, role.project_id, image)
    await _retire_look(db, look, images)
    await db.flush()
