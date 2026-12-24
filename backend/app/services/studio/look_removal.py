"""定妆照成员移除与同套补选。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import BorrowedLookImage, CharacterLookImage, CharacterLook
from app.models.studio import FileItem, FileUsage
from app.models.task import Task, TaskInput, TaskOutput
from app.schemas.studio.character_looks import CharacterLookRead
from app.services.studio.character_looks import list_looks, require_character, require_look_file
from app.services.studio.resource_references import require_no_saved_references


async def _check_last_image(db: TenantAsyncSession, image: CharacterLookImage) -> None:
    """失去最后一张图会令套别不可用，先核对当前参考和活动任务。"""
    await require_no_saved_references(db, {"file_id": image.file_id}, label="最后一张图片")
    if await db.scalar(select(Task.id).where(
        Task.target_type == "character_look_image_slot", Task.target_id == image.look_id,
        Task.target_removed.is_(False), Task.status.in_(["queued", "running"]),
    ).limit(1)):
        raise HTTPException(409, "定妆照仍在生成，请等待任务结束")
    for relation in (TaskInput, TaskOutput):
        active = select(relation.task_id).join(Task, Task.id == relation.task_id).where(
            relation.file_id == image.file_id, Task.status.in_(["queued", "running"]),
        ).limit(1).with_for_update()
        if await db.scalar(active):
            raise HTTPException(409, "最后一张图片仍被活动任务使用，请等待任务结束")


async def remove_look_image(db: TenantAsyncSession, character_id: str, look_id: str,
                            image_id: str) -> list[CharacterLookRead]:
    """沿角色父链锁定成员，按列表稳定顺序补选，原件继续作为项目文件保留。"""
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
    await require_look_file(db, target.file_id)
    usage = await db.scalar(select(FileUsage).where(
        FileUsage.file_id == target.file_id, FileUsage.project_id == role.project_id,
        FileUsage.usage_kind == "character_look", FileUsage.source_ref == target.id,
    ).with_for_update())
    if not usage:
        raise HTTPException(409, "无法核实图片使用，请重新核对")
    if await db.scalar(select(BorrowedLookImage.character_id).where(
        BorrowedLookImage.image_id == target.id,
    ).limit(1).with_for_update()) is not None:
        raise HTTPException(409, "其他角色仍在借用这张图片，请先解除借用")
    # 同一文件亦可用于档案照。仅保护当前套中被局部修改锁定的具体成员。
    if await db.scalar(select(Task.id).where(
        Task.target_type == "character_look_image_slot", Task.target_id == target.look_id,
        Task.target_removed.is_(False), Task.status.in_(["queued", "running"]),
        Task.input_snapshot["asset_prompt_audit"]["look_image_id"].as_string() == target.id,
    ).limit(1)):
        raise HTTPException(409, "图片正在局部修改，请等待任务结束")
    if len(images) == 1:
        await _check_last_image(db, target)
    # 已消费的上传回执不可再用于追加。
    usage.usage_kind = "generation_upload"
    usage.source_ref = f"removed-look:{target.id}"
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
    await db.delete(target)
    await db.flush()
    return await list_looks(db, role.id)
