"""逐张上传的项目文件在确认前不参与定妆照选择。"""
import json
from hashlib import sha256
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import HTTPException, UploadFile
from sqlalchemy import select

from app.core.contracts.storage import StorageFailure
from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.models.studio import Character, FileUsage
from app.schemas.studio.character_looks import CharacterLookRead, ConfirmLookUploads, LookUploadBatch
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.character_looks import list_looks, require_character, validated_upload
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


async def _publish(db: TenantAsyncSession, role: Character, look_id: str, batch: LookUploadBatch,
                   existing: CharacterLookRead | None = None):
    """在同一事务将上传保留转为正式使用，不以存储完成时间排序。"""
    defaults = {row.view_angle.value for row in existing.images if row.is_view_default} if existing else set()
    for index, row in enumerate(batch.images):
        file_id = _file_id(db, role, row.upload_id)
        item = await require_available_file(db, file_id=file_id, expected_type="image")
        image_id = str(row.upload_id)
        usage = await db.scalar(select(FileUsage).where(
            FileUsage.file_id == item.id, FileUsage.project_id == role.project_id,
            FileUsage.usage_kind == "generation_upload", FileUsage.source_ref == image_id,
        ).with_for_update())
        if usage is None:
            raise HTTPException(409, "请重新核对上传图片")
        try:
            info = await db.access.storage.get_file_info(key=item.storage_key)
        except StorageFailure as exc:
            raise HTTPException(409, "上传文件不可用，请重新核对") from exc
        if not info.size or info.size != item.size_bytes:
            raise HTTPException(409, "上传文件不完整，请重新核对")
        usage.usage_kind = "character_look"
        db.add(CharacterLookImage(id=image_id, look_id=look_id, file_id=item.id,
                                  source="upload", view_angle=row.view_angle, is_primary=not existing and index == 0,
                                  is_view_default=row.view_angle not in defaults))
        defaults.add(row.view_angle)
    await db.flush()


async def confirm_uploads(db: TenantAsyncSession, character_id: str, batch: ConfirmLookUploads) -> CharacterLookRead:
    """锁定角色后一次确认全部成员，重试只返回当前已保存的选择。"""
    role = await require_character(db, character_id, write=True)
    fingerprint = sha256(batch.model_dump_json().encode()).hexdigest()
    request_id = str(batch.request_id)
    look = await db.scalar(select(CharacterLook).where(
        CharacterLook.character_id == role.id, CharacterLook.request_id == request_id))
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
        raise HTTPException(404, "定妆照不存在")
    members = {image.id: image for image in current.images}
    if any(str(row.upload_id) in members for row in batch.images):
        for row in batch.images:
            image = members.get(str(row.upload_id))
            if not image or image.file_id != _file_id(db, role, row.upload_id) or image.view_angle != row.view_angle:
                raise HTTPException(409, "追加内容已变更，请重新核对")
        return current
    await _publish(db, role, look_id, batch, current)
    return next(look for look in await list_looks(db, role.id) if look.id == look_id)
