"""补选档案照，不迁移来源成员，也不沿用来源的默认选择。"""
from uuid import NAMESPACE_URL, uuid5

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.asset_prompts import AssetPromptReference
from app.core.contracts.storage import StorageFailure
from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.models.studio import CharacterImage
from app.schemas.studio.profile_images import ProfileImageChoice
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.resource_image_copies import copy_image_file
from app.services.studio.resource_references import validate_resource_references
from app.services.studio.character_looks import require_character, require_look_file
from app.services.studio.entity_images import create_entity_image


async def _profile_file(db, role, source):
    """角色自己的造型保留同一原件，外部主体图先锁定来源并独立复制。"""
    if isinstance(source, AssetPromptReference):
        if source.role not in {"identity", "design", "style"}:
            raise HTTPException(422, "请选择参考主体图片")
        reference = source.model_dump(exclude_none=True)
        if not source.source_kind and not any(
            {key: value for key, value in saved.items() if value is not None} == reference
            for saved in role.references or [] if isinstance(saved, dict)
        ):
            raise HTTPException(422, "请选择已保存的参考图片")
        await validate_resource_references(db, "character", role.project_id, [reference], saving=True)
        if source.source_kind:
            from app.services.studio.entity_specs import entity_spec
            parent = await db.get(entity_spec(source.source_kind).model, source.source_id)
            if not parent or parent.id != source.source_id or source.file_id != reference["file_id"]:
                raise HTTPException(400, "参考图片不属于所选对象")
            await require_asset_scope(db, parent.project_id, "read")
        await require_look_file(db, source.file_id)
        copy_id = uuid5(NAMESPACE_URL, f"character-profile:{role.id}:{source.file_id}").hex
        try:
            file = await copy_image_file(db, file_id=source.file_id, copy_id=copy_id, project_id=role.project_id)
        except (StorageFailure, OSError) as exc:
            raise HTTPException(409, "图片复制失败，请重试") from exc
        await require_look_file(db, file.id)
        return file.id

    look = await db.get(CharacterLook, source.look_id, with_for_update=True)
    if not look or look.id != source.look_id or look.character_id != role.id:
        raise HTTPException(404, "定妆照图片不存在")
    image = await db.get(CharacterLookImage, source.image_id, with_for_update=True)
    if not image or image.id != source.image_id or image.look_id != look.id or image.file_id != source.file_id:
        raise HTTPException(404, "定妆照图片不存在")
    await require_look_file(db, source.file_id)
    return image.file_id


async def choose_profile_image(db: TenantAsyncSession, character_id: str, choice: ProfileImageChoice):
    """在角色锁内核实具体图片，同文件同视角重复确认返回已有成员。"""
    role = await require_character(db, character_id, write=True)
    file_id = await _profile_file(db, role, choice.source)
    await require_asset_scope(db, role.project_id, "update")
    existing = await db.scalar(select(CharacterImage).where(
        CharacterImage.character_id == character_id, CharacterImage.file_id == file_id,
        CharacterImage.view_angle == choice.view_angle,
    ).order_by(CharacterImage.id).limit(1).with_for_update())
    if existing:
        return existing
    return await create_entity_image(db, entity_type="character", entity_id=character_id,
                                     body={"file_id": file_id, "view_angle": choice.view_angle})
