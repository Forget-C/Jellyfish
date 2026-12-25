"""图片来源对象的创建与独立复制，不继承来源档案或任务历史。"""
from hashlib import sha256
import json

from fastapi import HTTPException
from app.services.studio.person_receipts import claim_person_request
from sqlalchemy import select

from app.models.studio import FileItem, FileUsage
from app.models.task import Task, TaskOutput
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.file_scope import project_private_file_ids
from app.services.studio.entity_images import checked_new_asset_file_id, require_image_writable
from app.services.studio.entity_specs import entity_spec, normalize_entity_type, LINK_MODEL_BY_ENTITY
from app.services.studio.entity_crud import flush_resource, get_entity
from app.services.studio.files import require_available_file
from app.services.studio.resource_image_copies import copy_image_file
from app.utils.project_links import upsert_project_link


async def source_images(db, spec, source_id):
    """仅复制仍有效的成员，排除空槽位、候选与已删除文件。"""
    return list(await db.scalars(select(spec.image_model).join(FileItem, FileItem.id == spec.image_model.file_id).where(
        getattr(spec.image_model, spec.id_field) == source_id, FileItem.type == "image",
        FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None),
    ).order_by(spec.image_model.created_at, spec.image_model.id)))


async def copy_images(db, *, source_rows, target_spec, target_id, project_id=None):
    """每次新建独立文件，重试由已提交的目标对象判重，避免同号重建继承旧图。"""
    for index, image in enumerate(source_rows):
        file = await copy_image_file(db, file_id=image.file_id, project_id=project_id)
        db.add(target_spec.image_model(**{target_spec.id_field: target_id, "file_id": file.id,
            "view_angle": image.view_angle, "is_primary": image.is_primary or (not any(row.is_primary for row in source_rows) and index == 0),
            "is_view_default": image.view_angle != "UNKNOWN" and (image.is_view_default or (not any(row.is_view_default and row.view_angle == image.view_angle for row in source_rows) and not any(row.view_angle == image.view_angle for row in source_rows[:index])))}))
    await db.flush()


async def read_retry(db, spec, kind, request_id, fingerprint):
    """核对已提交的创建结果；不以名称或来源猜测请求身份。"""
    existing = await db.get(spec.model, request_id, populate_existing=True)
    if existing is None:
        return None
    if existing.source_request_hash != fingerprint:
        raise HTTPException(409, "该创建请求已用于其他内容")
    return await get_entity(db, entity_type=kind, entity_id=existing.id)


async def image_source_origin(db, entity_type, request):
    """由同范围候选建档是自主创建，照片出处仍由原件和任务输出追溯。"""
    if request.source_id:
        return "library"
    if entity_type == "actor" and request.images:
        target = "appearance_candidate" if request.project_id else "library_appearance_candidate"
        files = {image.file_id for image in request.images}
        candidates = await db.scalars(select(TaskOutput.file_id).join(Task, Task.id == TaskOutput.task_id).where(
            Task.project_id == request.project_id, Task.target_type == target,
            Task.target_removed.is_(False), TaskOutput.file_id.in_(files),
        ))
        if files == set(candidates):
            return "created"
    return "upload"


async def create_image_source(db, *, entity_type, request):
    """按请求身份幂等创建上传资产或项目导入副本，并在同一事务写入成员。"""
    entity_type = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type)
    if request.project_id:
        await require_asset_scope(db, request.project_id, "create")
    if not request.project_id and not db.access.principal.membership.is_tenant_admin:
        for image in request.images:
            await require_available_file(db, file_id=image.file_id, expected_type="image")
        raise HTTPException(403, "仅租户管理员可创建库资源")
    if entity_type == "character" and not request.project_id:
        raise HTTPException(422, "角色上传需要项目")
    require_image_writable(entity_type)
    payload = request.model_dump(mode="json")
    # 保持已有创建请求的指纹不变。
    for field in ("primary_file_id", "supplementary_info"):
        if payload[field] is None:
            del payload[field]
    if entity_type != "actor" or request.source_id:
        if request.primary_file_id or request.supplementary_info is not None or any(
                image.view_angle == "UNKNOWN" for image in request.images):
            raise HTTPException(422, "仅演员上传支持档案照设置")
    elif request.primary_file_id and sum(image.file_id == request.primary_file_id for image in request.images) != 1:
        raise HTTPException(422, "请选择一张已上传的档案照作为主图")
    fingerprint = sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    if entity_type == "actor":
        _, replay = await claim_person_request(db, f"actor:{request.id}", "image-source", payload)
        if replay:
            return await get_entity(db, entity_type=entity_type, entity_id=request.id)
    previous = await read_retry(db, spec, entity_type, request.id, fingerprint)
    if previous is not None:
        return previous
    if request.source_id:
        if not request.project_id:
            raise HTTPException(422, "从资产库导入需要项目")
        source = await db.scalar(select(spec.model).where(spec.model.id == request.source_id).with_for_update())
        previous = await read_retry(db, spec, entity_type, request.id, fingerprint)
        if previous is not None:
            return previous
        if source is None or source.project_id is not None:
            raise HTTPException(404, "请选择资产库中的对应资源")
        await require_asset_scope(db, source.project_id, "read")
    elif request.project_id:
        if entity_type not in {"actor", "scene", "prop"}:
            raise HTTPException(422, "项目上传仅支持演员、场景和道具")
    rows = await source_images(db, spec, source.id) if request.source_id else []
    if request.source_id and not rows:
        raise HTTPException(422, "来源没有有效图片")
    if not request.source_id:
        for position, image in enumerate(request.images, 1):
            try:
                if entity_type == "actor":
                    await checked_new_asset_file_id(db, entity_type, request.project_id, image.file_id)
                    continue
                await require_available_file(db, file_id=image.file_id, expected_type="image")
                if not request.project_id and await project_private_file_ids(db, [image.file_id]):
                    raise HTTPException(403, "项目图片需要通过独立入库复制")
                if request.project_id and not await db.scalar(select(FileUsage.id).where(
                        FileUsage.file_id == image.file_id, FileUsage.project_id == request.project_id).limit(1)):
                    raise HTTPException(422, "上传图片不属于当前项目")
            except HTTPException as exc:
                previous = await read_retry(db, spec, entity_type, request.id, fingerprint)
                if previous is not None:
                    return previous
                if entity_type == "actor" and len(request.images) > 1:
                    # 仅回显本次提交中的位置，不能暴露其他范围的文件信息。
                    raise HTTPException(exc.status_code, f"档案照 {position} 无法采用，本次未建档。{exc.detail}") from exc
                raise
    # 相同请求可能在来源或文件锁上等待，取得锁后必须读取前一事务的结果。
    previous = await read_retry(db, spec, entity_type, request.id, fingerprint)
    if previous is not None:
        return previous
    target = spec.model(id=request.id, name=request.name, project_id=request.project_id,
        origin=await image_source_origin(db, entity_type, request), source_kind=entity_type if request.source_id else None,
        source_id=request.source_id, source_request_hash=fingerprint)
    if request.supplementary_info is not None:
        target.supplementary_info = request.supplementary_info.strip()
    db.add(target)
    await flush_resource(db)
    if request.source_id:
        await copy_images(db, source_rows=rows, target_spec=spec, target_id=target.id,
                          project_id=target.project_id)
    else:
        seen = set()
        for index, image in enumerate(request.images):
            db.add(spec.image_model(**{spec.id_field: target.id, "file_id": image.file_id,
                "view_angle": image.view_angle, "is_primary": image.file_id == request.primary_file_id if request.primary_file_id else index == 0,
                "is_view_default": image.view_angle != "UNKNOWN" and image.view_angle not in seen}))
            seen.add(image.view_angle)
        await db.flush()
    if request.project_id and entity_type in LINK_MODEL_BY_ENTITY:
        model, field = LINK_MODEL_BY_ENTITY[entity_type]
        await upsert_project_link(db, model=model, asset_field=field, asset_id=target.id,
                                  project_id=request.project_id, chapter_id=None)
    if request.source_id:
        # 复制和关联可能等待存储或行锁，提交前重新核实写入资格。
        await require_asset_scope(db, target.project_id, "create")
    await db.refresh(target)
    return await get_entity(db, entity_type=entity_type, entity_id=target.id)
