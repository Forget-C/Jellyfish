"""将来源图片采用为独立主图，不保留可变文件身份。"""

from copy import deepcopy
from hashlib import sha256
import logging
from pathlib import Path
from uuid import NAMESPACE_URL, uuid4, uuid5

from fastapi import HTTPException

from app.services.studio.asset_access import require_asset_scope
from sqlalchemy import select

from app.core.contracts.storage import StorageFailure
from app.core.tenant_access import TenantAsyncSession
from app.models.studio import FileItem, FileUsage
from app.services.studio.entity_specs import entity_spec, normalize_entity_type
from app.services.studio.entity_images import maintain_primary_image, maintain_view_defaults, require_image_writable
from app.services.studio.files import require_available_file
from app.services.studio.person_receipts import claim_person_request
from app.services.studio.resource_references import validate_resource_references


logger = logging.getLogger(__name__)


async def _discard_copy(backend, key):
    """补偿失败时保留原业务异常，未登记的对象由租户孤儿扫描兜底。"""
    try:
        await backend.delete_file(key=key)
    except StorageFailure as error:
        logger.warning("image copy cleanup failed: error=%s", type(error).__name__)


async def copy_image_file(db: TenantAsyncSession, *, file_id, copy_id=None, project_id=None, cleanup=None):
    """复制文件身份、信息与实际内容；稳定 copy_id 支持重试复用。"""
    original = await require_available_file(db, file_id=file_id, expected_type="image")
    target_id = copy_id or uuid4().hex
    existing = await db.get(FileItem, target_id)
    if existing is not None:
        return await require_available_file(db, file_id=target_id, expected_type="image")
    key = f"files/{target_id}{Path(original.storage_key).suffix}"
    backend = db.access.storage
    contents = await backend.download_file(key=original.storage_key)
    if original.size_bytes is not None and len(contents) != original.size_bytes:
        raise StorageFailure("来源图片长度不一致")
    digest = sha256(contents).hexdigest()
    if original.content_hash and digest != original.content_hash:
        raise StorageFailure("来源图片校验失败")
    await backend.upload_file(key=key, data=contents, content_type=original.content_type)
    if cleanup is not None:
        cleanup.push_async_callback(_discard_copy, backend, key)
    target = FileItem(id=target_id, type=original.type, name=original.display_name, tags=deepcopy(original.tags),
        storage_key=key, content_type=original.content_type, size_bytes=len(contents),
        width=original.width, height=original.height, content_hash=digest)
    db.add(target)
    if project_id:
        target.usages.append(FileUsage(project_id=project_id, usage_kind="upload", source_ref=""))
    await db.flush()
    return target


async def adopt_reference_main(db, *, entity_type, entity_id, reference):
    """在对象锁内采用独立文件主图；重复采用相同来源不增加图片。"""
    entity_type = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type)
    target = await db.scalar(select(spec.model).where(spec.model.id == entity_id).with_for_update())
    if target is None:
        raise HTTPException(404, "对象不存在")
    await require_asset_scope(db, target.project_id, "update")
    require_image_writable(entity_type)
    entity_id = target.id
    actor = entity_type == "actor"
    await validate_resource_references(db, entity_type, target.project_id, [reference],
                                       saving=actor, saved_references=[] if actor else None)
    copy_id = uuid5(NAMESPACE_URL, f"object-main:{entity_type}:{entity_id}:{reference['file_id']}").hex
    angle = reference.get("view_angle") or ("UNKNOWN" if actor else "FRONT")
    if reference.get("source_kind"):
        source_spec = entity_spec(reference["source_kind"])
        query = select(source_spec.image_model.view_angle).where(
                getattr(source_spec.image_model, source_spec.id_field) == reference["source_id"],
                source_spec.image_model.file_id == reference["file_id"],
        )
        if reference.get("source_image_id") is not None:
            query = query.where(source_spec.image_model.id == reference["source_image_id"])
        if reference.get("view_angle") is not None:
            query = query.where(source_spec.image_model.view_angle == reference["view_angle"])
        angle = await db.scalar(query.order_by(source_spec.image_model.is_primary.desc(), source_spec.image_model.id).limit(1))
    receipt = None
    if actor:
        # 旧入口按目标和来源文件幂等。改选已有照片走带原值核对的选择入口。
        receipt, replay = await claim_person_request(db, f"adopt:{copy_id}", entity_id, reference, angle)
        if replay or await db.get(FileItem, copy_id) is not None:
            member = await db.scalar(select(spec.image_model).where(
                spec.image_model.actor_id == entity_id, spec.image_model.file_id == copy_id,
                spec.image_model.view_angle == angle, spec.image_model.is_primary.is_(True),
            ))
            if member is None or (replay and member.id != receipt.member_id):
                raise HTTPException(409, "档案照或主图已变化，请重新核对")
            receipt.member_id = member.id
            return spec.image_read_model.model_validate(member).model_dump()
    file = await copy_image_file(db, file_id=reference["file_id"], copy_id=copy_id, project_id=target.project_id)
    image = await db.scalar(select(spec.image_model).where(
        getattr(spec.image_model, spec.id_field) == entity_id, spec.image_model.file_id == file.id,
        spec.image_model.view_angle == angle,
    ))
    if image is None:
        image = spec.image_model(**{spec.id_field: entity_id, "file_id": file.id, "view_angle": angle})
        db.add(image)
        await db.flush()
    if receipt is not None:
        receipt.member_id = image.id
    image.is_primary = True
    await maintain_primary_image(db, spec, entity_id, image)
    await maintain_view_defaults(db, spec, entity_id, image)
    return spec.image_read_model.model_validate(image).model_dump()
