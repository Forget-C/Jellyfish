"""跨角色只读借图，目标角色不拥有来源套别和成员。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import BorrowedLookImage, CharacterLook, CharacterLookImage
from app.models.studio import Character, FileUsage
from app.schemas.studio.character_looks import BorrowedLookRead, BorrowLookImage
from app.services.studio.character_looks import require_character, require_look_file


async def borrowed_images(db: TenantAsyncSession, character_id: str) -> list[BorrowedLookRead]:
    """仅沿原成员、原文件读取同项目来源，不回退到套内默认图。"""
    target = await require_character(db, character_id, write=False)
    rows = await db.execute(select(BorrowedLookImage, CharacterLookImage, CharacterLook, Character)
        .select_from(BorrowedLookImage)
        .join(CharacterLookImage, CharacterLookImage.id == BorrowedLookImage.image_id)
        .join(CharacterLook, CharacterLook.id == CharacterLookImage.look_id)
        .join(Character, Character.id == CharacterLook.character_id)
        .where(BorrowedLookImage.character_id == target.id, Character.project_id == target.project_id,
               CharacterLookImage.file_id == BorrowedLookImage.file_id)
        .order_by(BorrowedLookImage.image_id))
    return [BorrowedLookRead(
        character_id=target.id, source_character_id=source.id, source_name=source.name,
        look_id=look.id, look_name=look.name, image_id=image.id, file_id=use.file_id,
        borrowed_source_name=use.borrowed_source_name, borrowed_look_name=use.borrowed_look_name,
        purpose=use.purpose, view_angle=image.view_angle,
    ) for use, image, look, source in rows]


async def borrow_image(db: TenantAsyncSession, character_id: str, body: BorrowLookImage,
                       *, replace_id: str | None = None) -> None:
    """与衍生按相同顺序先锁角色，避免删除持有来源角色时反向等待套别锁。"""
    for key in sorted({character_id, body.source_character_id}):
        await db.scalar(select(Character.id).where(Character.id == key).with_for_update())
    target = await require_character(db, character_id, write=True)
    source = await require_character(db, body.source_character_id, write=False)
    if not target.project_id or source.project_id != target.project_id or source.id == target.id:
        raise HTTPException(400, "只能借用同项目其他角色的图片")
    row = (await db.execute(select(CharacterLookImage, CharacterLook.name, Character.name)
        .join(CharacterLook, CharacterLook.id == CharacterLookImage.look_id)
        .join(Character, Character.id == CharacterLook.character_id)
        .where(CharacterLook.character_id == source.id, CharacterLook.id == body.look_id,
               CharacterLookImage.id == body.image_id).with_for_update())).one_or_none()
    image, look_name, source_name = row or (None, None, None)
    if not image or (image.id, image.look_id, image.file_id) != (body.image_id, body.look_id, body.file_id):
        raise HTTPException(409, "来源图片已变化，请重新选择")
    await require_look_file(db, image.file_id)
    if not await db.scalar(select(FileUsage.id).where(
        FileUsage.project_id == target.project_id, FileUsage.file_id == image.file_id,
        FileUsage.usage_kind == "character_look", FileUsage.source_ref == image.id,
    ).with_for_update()):
        raise HTTPException(409, "无法核实来源图片使用")
    saved = await db.get(BorrowedLookImage, (target.id, image.id), with_for_update=True)
    if replace_id is not None:
        old = await db.get(BorrowedLookImage, (target.id, replace_id), with_for_update=True)
        if old is None or old.image_id != replace_id or old.purpose != body.expected_purpose:
            raise HTTPException(409, "原借用已变化，请重新核对")
        if old.image_id == image.id:
            if old.file_id != image.file_id:
                raise HTTPException(409, "原借用已变化，请重新核对")
            # 修改用途保留借用当时的来源名称。
            old.purpose = body.purpose
            await db.flush()
            return
        if saved:
            raise HTTPException(409, "该角色已借用此图，请选择其他图片")
        # 仅在新选择全部通过后，才在同一事务解除旧引用。
        await db.delete(old)
    elif saved:
        if (saved.file_id, saved.purpose) != (body.file_id, body.purpose):
            raise HTTPException(409, "该角色已借用此图，请先核对用途")
        return
    db.add(BorrowedLookImage(character_id=target.id, image_id=image.id, file_id=image.file_id,
                            borrowed_source_name=source_name, borrowed_look_name=look_name, purpose=body.purpose))
    await db.flush()


async def release_image(db: TenantAsyncSession, character_id: str, image_id: str) -> None:
    """仅解除指定角色的借用，保留原套使用与其他角色的借用。"""
    target = await require_character(db, character_id, write=True)
    saved = await db.get(BorrowedLookImage, (target.id, image_id), with_for_update=True)
    if saved is None or saved.image_id != image_id:
        raise HTTPException(404, "借图记录不存在")
    await db.delete(saved)
    await db.flush()
