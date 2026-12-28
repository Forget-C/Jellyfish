"""逐张上传的项目文件在确认前不参与定妆照选择。"""
import json
from hashlib import sha256
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import HTTPException, UploadFile
from app.services.studio.person_receipts import claim_person_request
from sqlalchemy import select

from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.models.studio import ActorImage, Character, FileUsage
from app.schemas.studio.character_looks import CharacterLookRead, ConfirmLookUploads, LookUploadBatch, ProfileLook
from app.services.generation_canvas.files import canvas_locations
from app.services.studio.asset_access import require_asset_image, require_asset_scope
from app.services.studio.file_locations import asset_locations, fixed_locations, verified_registrations
from app.services.studio.image_upload import require_readable_image
from app.services.studio.character_looks import list_looks, look_actor_snapshot, require_character, require_look_file, validated_upload, verify_image_storage
from app.services.studio.files import require_available_file, upload_file


def _file_id(db: TenantAsyncSession, role: Character, upload_id: UUID) -> str:
    """上传回执只在发起用户与原项目角色下解析，不能以裸文件编号代替。"""
    principal = db.access.principal
    scope = [principal.membership.tenant_id, principal.user.user_id, role.project_id, role.id, str(upload_id)]
    return uuid5(NAMESPACE_URL, "look-upload:" + json.dumps(scope)).hex


async def stage_upload(db: TenantAsyncSession, character_id: str, file: UploadFile) -> UUID:
    """各文件独立上传，提交前按项目上传保留规则管理。"""
    role = await require_character(db, character_id, write=False)
    await require_asset_scope(db, role.project_id, "update")
    file, _ = await validated_upload(file)
    upload_id = uuid4()
    await upload_file(db, file=file, file_id=_file_id(db, role, upload_id), project_id=role.project_id,
                      usage_kind="generation_upload", source_ref=str(upload_id))
    await require_character(db, character_id, write=True)
    return upload_id


async def _adopt_file(db, role, look_id, row, index):
    """只复用可核实的项目原件，文件可下载本身不能授予入套资格。"""
    image_id = str(row.upload_id)
    _, replay = await claim_person_request(db, image_id, "look_file", look_id, row.model_dump(mode="json"))
    if replay or row.upload_id.version != 4 or await db.get(CharacterLookImage, image_id):
        raise HTTPException(409, "请重新选择文件")
    item = await require_asset_image(db, role.project_id, row.file_id)
    usages = list(await db.scalars(select(FileUsage).where(
        FileUsage.file_id == item.id, FileUsage.project_id == role.project_id,
    ).with_for_update()))
    if not usages or item.id != row.file_id:
        raise HTTPException(403, "请选择当前项目文件")
    assets, _ = await asset_locations(db, item.id)
    fixed, pending = await fixed_locations(db, item.id, usages)
    canvases, incomplete = await canvas_locations(db, {item.id: {role.project_id}})
    if pending or incomplete or not await verified_registrations(db, canvases[item.id], fixed, usages, assets):
        raise HTTPException(409, f"第 {index + 1} 张图片来源无法核实，请重新选择")
    await require_readable_image(db.access.storage, item, f"第 {index + 1} 张图片")
    db.add(FileUsage(file_id=item.id, project_id=role.project_id, usage_kind="character_look", source_ref=image_id))
    return item


async def _publish(db: TenantAsyncSession, role: Character, look_id: str, batch: LookUploadBatch,
                   existing: CharacterLookRead | None = None):
    """在同一事务将上传保留转为正式使用，不以存储完成时间排序。"""
    defaults = {row.view_angle for row in existing.images if row.is_view_default} if existing else set()
    for index, row in enumerate(batch.images):
        image_id = str(row.upload_id)
        if row.file_id:
            item = await _adopt_file(db, role, look_id, row, index)
        else:
            file_id = _file_id(db, role, row.upload_id)
            item = await require_available_file(db, file_id=file_id, expected_type="image")
            usage = await db.scalar(select(FileUsage).where(
                FileUsage.file_id == item.id, FileUsage.project_id == role.project_id,
                FileUsage.usage_kind == "generation_upload", FileUsage.source_ref == image_id,
            ).with_for_update())
            if usage is None:
                raise HTTPException(409, "请重新核对上传图片")
            await verify_image_storage(db.access.storage, item, "上传文件")
            usage.usage_kind = "character_look"
        actor = await look_actor_snapshot(db, role, row.actual_actor_id) if row.actual_actor_id else None
        db.add(CharacterLookImage(id=image_id, look_id=look_id, file_id=item.id,
                                  source="file" if row.file_id else "upload", actual_actor=actor, view_angle=row.view_angle, is_primary=not existing and index == 0,
                                  is_view_default=row.view_angle != "UNKNOWN" and row.view_angle not in defaults))
        defaults.add(row.view_angle)
    await db.flush()


async def confirm_uploads(db: TenantAsyncSession, character_id: str, batch: ConfirmLookUploads) -> CharacterLookRead:
    """锁定角色后一次确认全部成员，重试只返回当前已保存的选择。"""
    role = await require_character(db, character_id, write=True)
    fingerprint = sha256(batch.model_dump_json(exclude_none=True).encode()).hexdigest()
    request_id = str(batch.request_id)
    _, replay = await claim_person_request(db, request_id, "look", character_id, fingerprint)
    look = await db.scalar(select(CharacterLook).where(
        CharacterLook.character_id == role.id, CharacterLook.request_id == request_id))
    if replay and not look:
        raise HTTPException(409, "原套已不可用，请重新核对")
    if not look:
        look = CharacterLook(id=str(uuid4()), character_id=role.id, name=batch.name,
                             request_id=request_id, fingerprint=fingerprint)
        db.add(look)
        await db.flush()
        await _publish(db, role, look.id, batch)
    elif look.fingerprint != fingerprint:
        raise HTTPException(409, "建套请求内容已变更，请重新核对")
    for saved in await list_looks(db, role.id):
        if saved.id == look.id:
            return saved
    raise HTTPException(409, "原套已不可用，请重新核对")


async def append_uploads(db: TenantAsyncSession, character_id: str, look_id: str,
                         batch: LookUploadBatch) -> CharacterLookRead:
    """原角色锁内按成员回执确认重试，新增只补缺少的视角默认图。"""
    role = await require_character(db, character_id, write=True)
    looks = await list_looks(db, role.id)
    current = next((look for look in looks if look.id == look_id), None)
    if not current:
        # 只允许显式待制作的目标接收首图，不能恢复已移除的旧套。
        target = await db.get(CharacterLook, look_id, with_for_update=True, populate_existing=True)
        if not target or target.id != look_id or target.character_id != role.id or not target.awaiting_first_image:
            raise HTTPException(404, "定妆照不存在")
        if (target.derived_from or {}).get("remake_actor_id"):
            raise HTTPException(409, "请先完成新人重制")
        target.awaiting_first_image = False
    members = {image.id: image for image in current.images} if current else {}
    if current and any(str(row.upload_id) in members for row in batch.images):
        for row in batch.images:
            image = members.get(str(row.upload_id))
            if not image:
                raise HTTPException(409, "追加内容已变更，请重新核对")
            actor_id = image.actual_actor.id if image.actual_actor else None
            if (image.source != ("file" if row.file_id else "upload")
                    or image.file_id != (row.file_id or _file_id(db, role, row.upload_id))
                    or image.view_angle != row.view_angle
                    or (row.actual_actor_id and actor_id != row.actual_actor_id)):
                raise HTTPException(409, "追加内容已变更，请重新核对")
        return current
    await _publish(db, role, look_id, batch, current)
    return next(look for look in await list_looks(db, role.id) if look.id == look_id)


async def create_profile_look(db: TenantAsyncSession, character_id: str, body: ProfileLook) -> CharacterLookRead:
    """按明确档案成员建套。重放只查原结果，不随之后的选角变化重新采用。"""
    role = await require_character(db, character_id, write=True)
    request_id = str(body.request_id)
    fingerprint = sha256(body.model_dump_json().encode()).hexdigest()
    _, replay = await claim_person_request(db, request_id, "profile_look", character_id, fingerprint)
    if replay:
        look_id = await db.scalar(select(CharacterLook.id).where(
            CharacterLook.character_id == role.id, CharacterLook.request_id == request_id))
        for saved in await list_looks(db, role.id):
            if saved.id == look_id:
                return saved
        raise HTTPException(409, "原套已不可用，请重新核对")

    if not body.explicit_actor and role.default_actor_id != body.actor_id:
        raise HTTPException(409, "默认演员已变化，请重新核对")
    actor = await look_actor_snapshot(db, role, body.actor_id)
    photo = await db.get(ActorImage, body.profile_image_id, with_for_update=True, populate_existing=True)
    if not photo or photo.actor_id != actor["id"] or photo.file_id != body.file_id:
        raise HTTPException(409, "档案照已变化，请重新核对")
    await require_look_file(db, body.file_id)
    await require_asset_scope(db, role.project_id, "update")
    look = CharacterLook(id=str(uuid4()), character_id=role.id, name=body.name,
                         request_id=request_id, fingerprint=fingerprint)
    db.add(look)
    await db.flush()
    image_id = str(uuid4())
    db.add(CharacterLookImage(
        id=image_id, look_id=look.id, source="profile", file_id=body.file_id,
        actual_actor={**actor, "profile_image_id": str(photo.id)}, view_angle=photo.view_angle,
        is_primary=True, is_view_default=photo.view_angle != "UNKNOWN",
    ))
    db.add(FileUsage(file_id=body.file_id, project_id=role.project_id,
                     usage_kind="character_look", source_ref=image_id))
    await db.flush()
    return next(saved for saved in await list_looks(db, role.id) if saved.id == look.id)
