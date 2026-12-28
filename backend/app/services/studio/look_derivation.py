"""造型独立衍生。仅复用实际文件，来源记录不建立编辑依赖。"""
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.models.studio import Actor, ActorImage, FileUsage
from app.schemas.studio.character_looks import LookProfile, CharacterLookRead, DeriveLook, LookNotes, LookOrigin, LookRemoval
from app.services.studio.entity_crud import create_entity
from app.services.studio.entity_images import create_entity_image
from app.services.studio.person_receipts import claim_person_request
from app.services.studio.character_looks import list_looks, look_actor_snapshot, read_look, require_character, require_look_file, validate_look_references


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
        if choice.actor_id != (image.actual_actor.id if image.actual_actor else None):
            raise HTTPException(409, "实际演员已变化，请重新选择")
        selected.append(image)
    return selected


async def _selected_notes(db, role, source, body):
    """有快照时核实来源后允许改写新套文字。旧请求仍按所选原文核实。"""
    notes = body.model_dump(mode="json", include=set(LookNotes.model_fields), exclude_none=True)
    references = notes.pop("references")
    if body.expected_source:
        if LookRemoval.model_validate(source.model_dump()) != body.expected_source:
            raise HTTPException(409, "定妆照已变化，请核对后重试。")
    elif any(getattr(source, key) != value for key, value in notes.items()):
        raise HTTPException(409, "造型说明已变化，请重新核对")
    available = list(source.references)
    for ref in body.references:
        if ref not in available:
            raise HTTPException(409, "参考图片已变化，请重新选择")
        available.remove(ref)
    if references:
        await validate_look_references(db, role.project_id, references)
        notes["references"] = references
    return notes


async def _roles(db, character_id, target_id):
    """双向衍生按角色编号顺序取锁，防止互相等待。"""
    roles = {}
    for key in sorted({character_id, target_id}):
        try:
            roles[key] = await require_character(db, key, write=True)
        except HTTPException as error:
            if key != character_id or key == target_id or error.status_code != 404:
                raise
            # 跨角色衍生完成后允许删除来源，仍需核对目标权限、来源和原请求。
            roles[key] = None
    source, target = roles[character_id], roles[target_id]
    if source and (not source.project_id or source.project_id != target.project_id):
        raise HTTPException(400, "只能在同一项目内衍生定妆照")
    return source, target


async def derive_look(db: TenantAsyncSession, character_id: str, look_id: str, body: DeriveLook) -> CharacterLookRead:
    """与编辑、删除共用角色锁。重试只重读目标，不依赖来源仍可用。"""
    role, owner = await _roles(db, character_id, body.target_character_id or character_id)
    # 保持新增目标字段前的同角色请求可重放。
    exclude = {"target_character_id"} if owner == role else set()
    if body.expected_source is None:
        exclude.add("expected_source")
    if not body.remake_actor_id:
        exclude.add("remake_actor_id")
    if "expected_default_actor_id" not in body.model_fields_set:
        exclude.add("expected_default_actor_id")
    payload = body.model_dump_json(exclude=exclude)
    fingerprint = sha256(f"derive:{look_id}:{payload}".encode()).hexdigest()
    request_id = str(body.request_id)
    _, replay = await claim_person_request(db, request_id, "derive_look", character_id, owner.id, fingerprint)
    # 兼容仅在套上保存指纹的历史请求。
    existing = await db.scalar(select(CharacterLook).where(
        CharacterLook.request_id == request_id,
        (CharacterLook.character_id == owner.id) |
        (CharacterLook.derived_from["character_id"].as_string() == character_id),
    ))
    if replay and not existing:
        raise HTTPException(409, "原套已不可用，请重新核对")
    if existing:
        looks = {item.id: item for item in await list_looks(db, owner.id)}
        if existing.awaiting_first_image and existing.character_id == owner.id:
            looks[existing.id] = read_look(existing)
        if (existing.fingerprint != fingerprint or existing.id not in looks
                or (existing.derived_from or {}).get("character_id") != character_id):
            raise HTTPException(409, "建套请求内容已变更或原套已不可用，请重新核对")
        return looks[existing.id]
    if not role:
        raise HTTPException(404, "角色不存在")
    source = next((item for item in await list_looks(db, role.id) if item.id == look_id), None)
    if not source:
        raise HTTPException(404, "定妆照不存在")
    if body.remake_actor_id:
        # 项目端沿用默认演员。场次另选人选时独立核对项目默认快照和本项目新人。
        expected = (body.expected_default_actor_id if "expected_default_actor_id" in body.model_fields_set
                    else body.remake_actor_id)
        if role.default_actor_id != expected or not any(
                image.actual_actor and image.actual_actor.id != body.remake_actor_id for image in source.images):
            raise HTTPException(409, "选角差异已变化，请重新核对")
        await look_actor_snapshot(db, role, body.remake_actor_id)
    images = await _selected_images(db, role, source, body.images)
    notes = await _selected_notes(db, role, source, body)
    members = {str(uuid4()): image.id for image in images}
    origin = LookOrigin(character_id=role.id, character_name=role.name, look_id=source.id,
                        look_name=source.name, source_images=members, remake_actor_id=body.remake_actor_id)
    target = CharacterLook(id=str(uuid4()), character_id=owner.id, name=body.name, **notes,
                           awaiting_first_image=not images, request_id=request_id, fingerprint=fingerprint,
                           derived_from=origin.model_dump(exclude_none=True))
    db.add(target)
    await db.flush()
    if not images:
        return read_look(target)
    primary = next((image for image in images if image.is_primary), images[0])
    defaults = {image.view_angle: image for image in images if image.is_view_default}
    for image_id, image in zip(members, images, strict=True):
        db.add(CharacterLookImage(
            id=image_id, look_id=target.id, file_id=image.file_id, view_angle=image.view_angle,
            source="derived", actual_actor=image.actual_actor.model_dump() if image.actual_actor else None, is_primary=image is primary,
            is_view_default=image.view_angle != "UNKNOWN" and defaults.setdefault(image.view_angle, image) is image,
        ))
        db.add(FileUsage(file_id=image.file_id, project_id=role.project_id,
                         usage_kind="character_look", source_ref=image_id))
    await db.flush()
    return next(item for item in await list_looks(db, owner.id) if item.id == target.id)


async def adopt_profile(db: TenantAsyncSession, character_id: str, look_id: str, body: LookProfile):
    """来源锁内复核具体图片，建人和写入档案成员共同提交。"""
    role = await require_character(db, character_id, write=True)
    if not role.project_id:
        raise HTTPException(409, "请选择项目角色")
    receipt, replay = await claim_person_request(
        db, str(body.request_id), "look-profile", role.id, look_id, body.model_dump(mode="json"),
    )
    if replay:
        member = await db.get(ActorImage, receipt.member_id)
        if member is None or member.file_id != body.file_id:
            raise HTTPException(409, "原档案照已移除或变更，请重新核对")
        return member
    source = next((item for item in await list_looks(db, role.id) if item.id == look_id), None)
    if not source:
        raise HTTPException(404, "定妆照不存在")
    image, = await _selected_images(db, role, source, [body])
    if image.view_angle != body.view_angle:
        raise HTTPException(409, "来源图片角度已变化，请重新选择")
    target = body.target_actor_id
    if target:
        actor = await db.get(Actor, target, with_for_update=True, populate_existing=True)
        if actor is None or actor.id != target or actor.project_id != role.project_id:
            raise HTTPException(404, "请选择本项目演员")
        if await db.scalar(select(ActorImage.id).where(
                ActorImage.actor_id == target, ActorImage.file_id == image.file_id).limit(1)):
            raise HTTPException(409, "该演员已有此档案照，请重新核对")
    else:
        target = str(uuid4())
        await create_entity(db, entity_type="actor", body={
            "id": target, "project_id": role.project_id, "name": body.name.strip(),
        })
    photo = await create_entity_image(db, entity_type="actor", entity_id=target, body={
        "file_id": image.file_id, "view_angle": image.view_angle,
    })
    receipt.member_id = photo["id"]
    return photo
