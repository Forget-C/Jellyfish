"""图片来源对象的创建与独立复制，演员可单独导入核对过的外貌文字。"""
from contextlib import AsyncExitStack
from hashlib import sha256
import json

from fastapi import HTTPException
from app.models.studio_assets import needs_detail_confirmation
from app.services.studio.person_receipts import claim_person_request
from sqlalchemy import select

from app.core.contracts.storage import StorageFailure
from app.schemas.studio.profile_images import ReviewedProfileImage
from app.schemas.studio.asset_fields import ActorFields
from app.schemas.studio.cast import ActorCopyFields
from app.models.studio import FileItem, FileUsage
from app.models.task import Task, TaskOutput
from app.services.studio.asset_access import require_asset_scope, verify_actor_member
from app.services.studio.file_scope import project_private_file_ids
from app.services.studio.entity_images import checked_asset_file_id, checked_new_asset_file_id, require_image_writable
from app.services.studio.entity_specs import entity_spec, normalize_entity_type, LINK_MODEL_BY_ENTITY
from app.services.studio.entity_crud import direct_import_filter, flush_resource, get_entity
from app.services.studio.files import require_available_file
from app.services.studio.resource_image_copies import copy_image_file
from app.utils.project_links import upsert_project_link


def reviewed_actor_fields(source, review: ActorCopyFields, *, with_photos=False) -> dict:
    """标签和自身风格不能单独满足跨范围复制要求。"""
    fields = review.model_dump(exclude_unset=True)
    if (not with_photos and not ActorFields.model_fields.keys() & fields.keys()) or any(
            not value or (isinstance(value, str) and not value.strip()) for value in fields.values()):
        raise HTTPException(422, "请补充有效的外貌说明或档案照。")
    if fields and needs_detail_confirmation(source.origin, source.details_editable):
        raise HTTPException(422, "演员外貌说明尚未确认")
    if any(getattr(source, key) != value for key, value in fields.items()):
        raise HTTPException(409, "演员资料已变化，请重新核对")
    return fields


async def source_images(db, spec, source_id):
    """仅复制仍有效的成员，排除空槽位、候选与已删除文件。"""
    return list(await db.scalars(select(spec.image_model).join(FileItem, FileItem.id == spec.image_model.file_id).where(
        getattr(spec.image_model, spec.id_field) == source_id, FileItem.type == "image",
        FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None),
    ).order_by(spec.image_model.created_at, spec.image_model.id)))


def check_reviewed_images(images, expected, *, partial=False):
    """预览顺序不决定主图，须在父对象锁内核对实际复制的成员。"""
    if partial:
        selected = {row.id for row in expected}
        images = [row for row in images if row.id in selected]
    current = [ReviewedProfileImage.model_validate(row) for row in images]
    snapshots = [row.model_copy(update={"copy_primary": None, "copy_view_default": None}) for row in expected]
    if sorted(current, key=lambda row: row.id) != sorted(snapshots, key=lambda row: row.id):
        raise HTTPException(409, "档案照已变化，请重新核对")
    if expected == snapshots:
        return images
    # 副本选择只附在已核实的成员上，不能引用未选图，也不改写来源 ORM 实例。
    if not partial or any(row.copy_primary is None or row.copy_view_default is None for row in expected):
        raise HTTPException(422, "请完整核对演员副本的主图与视角默认图")
    angles = {row.view_angle for row in expected if row.view_angle != "UNKNOWN"}
    defaults = [row.view_angle for row in expected if row.copy_view_default]
    if sum(row.copy_primary for row in expected) != 1 or len(defaults) != len(angles) or set(defaults) != angles:
        raise HTTPException(422, "请选择一张主图，并为每个明确视角选择一张对应默认图")
    choices = {row.id: row for row in expected}
    return [row.model_copy(update={"is_primary": choices[row.id].copy_primary,
                                   "is_view_default": choices[row.id].copy_view_default}) for row in current]


async def derive_actor_images(db, spec, source, target, expected):
    """在来源锁内重核选图和原件归属。同范围衍生仅新建成员，由文件使用登记保护每个位置。"""
    require_image_writable("actor")
    rows = check_reviewed_images(await source_images(db, spec, source.id), expected, partial=True)
    for index, image in enumerate(rows):
        file_id = await checked_new_asset_file_id(db, "actor", target.project_id, image.file_id)
        _add_member(db, spec, target.id, file_id, rows, index)
    await db.flush()


async def copy_images(db, *, source_rows, target_spec, target_id, project_id=None, actor_source=None,
                      cleanup=None, append=False):
    """每次新建独立文件，重试由已提交的目标对象判重，避免同号重建继承旧图。"""
    appended = {}
    for index, image in enumerate(source_rows):
        if actor_source:
            await checked_asset_file_id(db, "actor", actor_source.project_id, image.file_id)
        file = await copy_image_file(db, file_id=image.file_id, project_id=project_id, cleanup=cleanup)
        if actor_source:
            # 项目文件名和标签可能包含库成员不可见的项目或任务信息。
            file.name = f"portrait-{file.id}"
            file.tags = []
        if append:
            member = target_spec.image_model(actor_id=target_id, file_id=file.id, view_angle=image.view_angle,
                                             is_primary=False, is_view_default=False)
            db.add(member)
            appended[image.id] = member
        else:
            _add_member(db, target_spec, target_id, file.id, source_rows, index)
    await db.flush()
    return appended


def _add_member(db, spec, target_id, file_id, rows, index):
    """未指定副本选择时保留原有默认项，缺失的选择使用首个适用成员。"""
    image = rows[index]
    peers = [row for row in rows if row.view_angle == image.view_angle]
    primary = image.is_primary or (index == 0 and not any(row.is_primary for row in rows))
    default = image.is_view_default or (image is peers[0] and not any(row.is_view_default for row in peers))
    db.add(spec.image_model(**{
        spec.id_field: target_id, "file_id": file_id, "view_angle": image.view_angle,
        "is_primary": primary, "is_view_default": image.view_angle != "UNKNOWN" and default,
    }))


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


def primary_image(request):
    """已校验的上传请求未指定主图时采用第一张。"""
    if request.primary_file_id:
        return next(image for image in request.images if image.file_id == request.primary_file_id)
    return request.images[0]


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
    if not request.reimport_actor:
        del payload["reimport_actor"]
    elif entity_type != "actor" or not request.source_id:
        raise HTTPException(422, "仅从资产库导入演员时可确认再次导入")
    # 保持已有创建请求的指纹不变。
    for field in ("primary_file_id", "supplementary_info", "expected_actor_fields", "expected_profile_images"):
        if payload[field] is None:
            del payload[field]
    for member in payload.get("expected_profile_images", []):
        for key in ("copy_primary", "copy_view_default"):
            if member[key] is None:
                del member[key]
    photos = request.expected_profile_images
    if photos is not None and (entity_type != "actor" or not request.source_id):
        raise HTTPException(422, "仅从资产库导入演员时可核对档案照")
    review = request.expected_actor_fields
    if review is not None:
        # 旧文字导入请求的指纹没有可选的标签与风格键。
        for key in ("tags", "style", "visual_style"):
            if key not in review.model_fields_set:
                del payload["expected_actor_fields"][key]
    if review is not None and (entity_type != "actor" or not request.source_id):
        raise HTTPException(422, "仅从资产库导入演员时可核对外貌文字")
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
        if entity_type == "actor" and review is None and photos is None:
            raise HTTPException(422, "请先核对演员导入资料")
    elif request.project_id:
        if entity_type not in {"actor", "scene", "prop"}:
            raise HTTPException(422, "项目上传仅支持演员、场景和道具")
    fields = {}
    if review is not None:
        fields = reviewed_actor_fields(source, review, with_photos=bool(photos))
    rows = await source_images(db, spec, source.id) if request.source_id and (review is None or photos is not None) else []
    if photos is not None:
        rows = check_reviewed_images(rows, photos, partial=True)
    if request.source_id and not rows and not fields:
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
    if entity_type == "actor" and request.source_id:
        await require_asset_scope(db, request.project_id, "read")
        # 已锁定来源，用当前读检查并发完成的首次导入。原请求重试在此之前返回。
        if not request.reimport_actor and await db.scalar(select(spec.model.id).where(
                spec.model.project_id == request.project_id, direct_import_filter(request.source_id)
        ).limit(1).with_for_update()):
            raise HTTPException(409, "本项目已有该演员的副本，请查看已有演员或确认再次导入。")
    target = spec.model(id=request.id, name=request.name, project_id=request.project_id,
        origin=await image_source_origin(db, entity_type, request), source_kind=entity_type if request.source_id else None,
        source_id=request.source_id, source_request_hash=fingerprint, **fields)
    # 经核对的演员副本可独立编辑，包括只选择档案照的情况。
    if review is not None or photos is not None:
        target.details_editable = True
    if request.supplementary_info is not None:
        target.supplementary_info = request.supplementary_info.strip()
    db.add(target)
    await flush_resource(db)
    async with AsyncExitStack() as cleanup:
        if request.source_id:
            try:
                await copy_images(db, source_rows=rows, target_spec=spec, target_id=target.id,
                                  project_id=target.project_id, actor_source=source if entity_type == "actor" else None,
                                  cleanup=cleanup if entity_type == "actor" else None)
            except StorageFailure as exc:
                raise HTTPException(503, "图片复制中断，请核对原图后重试导入") from exc
        else:
            seen = set()
            primary = primary_image(request)
            for image in request.images:
                db.add(spec.image_model(**{spec.id_field: target.id, "file_id": image.file_id,
                    "view_angle": image.view_angle, "is_primary": image is primary,
                    "is_view_default": image.view_angle != "UNKNOWN" and image.view_angle not in seen}))
                seen.add(image.view_angle)
            await db.flush()
        if request.project_id and entity_type in LINK_MODEL_BY_ENTITY:
            model, field = LINK_MODEL_BY_ENTITY[entity_type]
            await upsert_project_link(db, model=model, asset_field=field, asset_id=target.id,
                                      project_id=request.project_id, chapter_id=None)
        if request.source_id:
            if entity_type == "actor":
                await verify_actor_member(db)
            await require_asset_scope(db, target.project_id, "create")
        await db.refresh(target)
        result = await get_entity(db, entity_type=entity_type, entity_id=target.id)
        cleanup.pop_all()
        return result
