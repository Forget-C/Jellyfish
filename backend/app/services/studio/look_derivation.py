"""造型独立衍生。仅复用实际文件，来源记录不建立编辑依赖。"""
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.models.studio import FileUsage
from app.schemas.studio.character_looks import CharacterLookRead, DeriveLook, LookNotes, LookOrigin
from app.services.studio.resource_references import validate_resource_references
from app.services.studio.character_looks import list_looks, require_character, require_look_file


async def _selected_images(db, role, source, choices):
    """按确认顺序核实具体成员和同项目原件，拒绝部分成功。"""
    members = {image.id: image for image in source.images}
    selected = []
    for choice in choices:
        image = members.pop(choice.image_id, None)
        if not image or image.file_id != choice.file_id:
            raise HTTPException(409, "来源图片已变化，请重新选择")
        await require_look_file(db, image.file_id)
        if not await db.scalar(select(FileUsage.id).where(
            FileUsage.project_id == role.project_id, FileUsage.file_id == image.file_id,
            FileUsage.usage_kind == "character_look", FileUsage.source_ref == image.id,
        ).with_for_update()):
            raise HTTPException(409, "无法核实来源图片使用")
        if choice.actor_id:
            if not image.actual_actor or image.actual_actor.id != choice.actor_id:
                raise HTTPException(409, "实际演员已变化，请重新选择")
        else:
            image.actual_actor = None
        selected.append(image)
    return selected


async def _selected_notes(db, role, source, body):
    """仅接受源套中仍可核实的文字与具体参考，不按资源当前默认图替换。"""
    notes = body.model_dump(mode="json", include=set(LookNotes.model_fields), exclude_none=True)
    references = notes.pop("references")
    if any(getattr(source, key) != value for key, value in notes.items()):
        raise HTTPException(409, "造型说明已变化，请重新核对")
    available = list(source.references)
    for ref in body.references:
        if ref not in available:
            raise HTTPException(409, "参考图片已变化，请重新选择")
        available.remove(ref)
    if references:
        await validate_resource_references(db, "character", role.project_id, references, saving=True)
        notes["references"] = references
    return notes


async def derive_look(db: TenantAsyncSession, character_id: str, look_id: str, body: DeriveLook) -> CharacterLookRead:
    """与编辑、删除共用角色锁。重试只重读目标，不依赖来源仍可用。"""
    role = await require_character(db, character_id, write=True)
    fingerprint = sha256(f"derive:{look_id}:{body.model_dump_json()}".encode()).hexdigest()
    request_id = str(body.request_id)
    existing = await db.scalar(select(CharacterLook).where(
        CharacterLook.character_id == role.id, CharacterLook.request_id == request_id,
    ).with_for_update())
    looks = {item.id: item for item in await list_looks(db, role.id)}
    if existing:
        if existing.fingerprint != fingerprint or existing.id not in looks:
            raise HTTPException(409, "建套请求内容已变更或原套已不可用，请重新核对")
        return looks[existing.id]
    source = looks.get(look_id)
    if not source:
        raise HTTPException(404, "定妆照不存在")
    images = await _selected_images(db, role, source, body.images)
    notes = await _selected_notes(db, role, source, body)
    members = {str(uuid4()): image.id for image in images}
    origin = LookOrigin(character_id=role.id, character_name=role.name, look_id=source.id,
                        look_name=source.name, source_images=members)
    target = CharacterLook(id=str(uuid4()), character_id=role.id, name=body.name, **notes,
                           request_id=request_id, fingerprint=fingerprint, derived_from=origin.model_dump())
    db.add(target)
    await db.flush()
    primary = next((image for image in images if image.is_primary), images[0])
    defaults = {image.view_angle: image for image in images if image.is_view_default}
    for image_id, image in zip(members, images, strict=True):
        db.add(CharacterLookImage(
            id=image_id, look_id=target.id, file_id=image.file_id, view_angle=image.view_angle,
            source="derived", actual_actor=image.actual_actor.model_dump() if image.actual_actor else None, is_primary=image is primary,
            is_view_default=defaults.setdefault(image.view_angle, image) is image,
        ))
        db.add(FileUsage(file_id=image.file_id, project_id=role.project_id,
                         usage_kind="character_look", source_ref=image_id))
    await db.flush()
    return next(item for item in await list_looks(db, role.id) if item.id == target.id)
