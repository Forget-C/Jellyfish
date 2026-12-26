"""Studio 实体图片 CRUD。"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from app.services.studio.person_receipts import claim_person_request

from app.services.studio.image_upload import require_readable_image

from app.services.studio.asset_access import require_asset_image, require_asset_scope
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.utils import apply_order, paginate
from app.models.studio import Actor, ActorImage, FileItem
from app.schemas.studio.cast_images import ActorAngleCorrection, ActorImageChoice
from app.services.common import entity_not_found
from app.services.studio.files import require_available_file
from app.services.studio.entity_specs import entity_spec, normalize_entity_type

from app.services.studio.resource_references import require_no_saved_references

IMAGE_ORDER_FIELDS = {"id", "quality_level", "view_angle", "created_at", "updated_at"}


async def list_entity_images_paginated(
    db: AsyncSession,
    *,
    entity_type: str,
    entity_id: str,
    order: str | None,
    is_desc: bool,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], int]:
    spec = entity_spec(entity_type)
    parent = await db.scalar(select(spec.model).where(spec.model.id == entity_id))
    if parent is None:
        raise HTTPException(status_code=404, detail=entity_not_found(spec.model.__name__))

    await require_asset_scope(db, parent.project_id, "read")
    id_field = getattr(spec.image_model, spec.id_field)
    stmt = select(spec.image_model).where(id_field == entity_id)
    stmt = apply_order(
        stmt,
        model=spec.image_model,
        order=order,
        is_desc=is_desc,
        allow_fields=IMAGE_ORDER_FIELDS,
        default="id",
    )
    # 同一时间入档的成员跨页保持稳定，升序与演员更新时的补缺顺序一致。
    if order == "created_at":
        stmt = stmt.order_by(spec.image_model.id)
    items, total = await paginate(db, stmt=stmt, page=page, page_size=page_size)
    payload = [spec.image_read_model.model_validate(x).model_dump() for x in items]
    return payload, total


async def checked_asset_file_id(db, kind, project_id, file_id):
    """归档类型来自扩展名。演员入档还须核对实际文件和可读图片内容。"""
    item = await require_asset_image(db, project_id, file_id)
    if kind == "actor":
        await require_readable_image(db.access.storage, item, "档案照")
    return item.id


async def checked_new_asset_file_id(db, kind, project_id, file_id):
    """只限制新增绑定，不使既有成员或合法参考失效。库演员入项目必须独立复制。"""
    canonical_id = await checked_asset_file_id(db, kind, project_id, file_id)
    if kind == "actor" and project_id is not None:
        library_photo = select(ActorImage.id).join(Actor, Actor.id == ActorImage.actor_id).where(
            ActorImage.file_id == canonical_id, Actor.project_id.is_(None),
        )
        if await db.scalar(library_photo.limit(1)) is not None:
            raise HTTPException(403, "库演员档案照须通过独立导入加入项目")
    return canonical_id


def require_image_writable(entity_type: str) -> None:
    """旧角色档案保留读取和既有使用，不接受成员或默认选择变更。"""
    if normalize_entity_type(entity_type) == "character":
        raise HTTPException(409, "角色档案照已停写，请维护演员档案照、保存长期参考或管理定妆照")


async def create_entity_image(
    db: AsyncSession,
    *,
    entity_type: str,
    entity_id: str,
    body: dict[str, Any],
) -> dict[str, Any]:
    """保存实体图片，锁定新增文件引用以避免采用正在删除的内容。"""
    entity_type_norm = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type_norm)
    parent = await db.scalar(select(spec.model).where(spec.model.id == entity_id).with_for_update())
    if parent is None:
        raise HTTPException(status_code=404, detail=entity_not_found(spec.model.__name__))

    await require_asset_scope(db, parent.project_id, "update")
    require_image_writable(entity_type)
    parsed = _parse_image_body(spec.image_create_model, body).model_dump()
    if entity_type_norm == "actor" and not parsed.get("file_id") and (parsed["is_primary"] or parsed["is_view_default"]):
        raise HTTPException(422, "请选择已有档案照")
    if parsed.get("view_angle") == "UNKNOWN" and parsed.get("is_view_default"):
        raise HTTPException(422, "角度未定的档案照不能设为视角默认图")
    if parsed.get("file_id") is not None:
        parsed["file_id"] = await checked_new_asset_file_id(db, entity_type_norm, parent.project_id, parsed["file_id"])
    return await _insert_image(db, spec, entity_id, parsed)


async def append_archived_portrait(db, actor, file_id, angle, request_id):
    """交付已在存储层核验且锁定原件的任务输出。持有原演员锁，事务内不再读存储。"""
    spec = entity_spec("actor")
    await require_asset_scope(db, actor.project_id, "update")
    item = await require_asset_image(db, actor.project_id, file_id)
    parsed = spec.image_create_model(file_id=item.id, view_angle=angle, request_id=request_id).model_dump()
    return await _insert_image(db, spec, actor.id, parsed, preserve_defaults=True)


async def _insert_image(db, spec, entity_id, parsed, *, preserve_defaults=False):
    """普通追加和任务交付共用成员、回执和缺省选择，调用方已核实父对象和原件。"""
    actor = spec.id_field == "actor_id"
    request_id = parsed.pop("request_id", None)
    receipt = None
    if actor and request_id:
        receipt, replay = await claim_person_request(db, str(request_id), "portrait", entity_id, parsed)
        if replay:
            member = await db.get(spec.image_model, receipt.member_id)
            if member is None or member.actor_id != entity_id or member.file_id != parsed["file_id"]:
                raise HTTPException(409, "原档案照已移除或变更，请重新核对")
            return spec.image_read_model.model_validate(member).model_dump()
    if actor:
        # 追加只补空缺，改选须单独提交预览时看到的原选择。
        parsed.update(is_primary=False, is_view_default=False)
    obj = spec.image_model(**{spec.id_field: entity_id, **parsed})
    db.add(obj)
    await db.flush()
    await db.refresh(obj)
    if receipt is not None:
        receipt.member_id = obj.id

    await maintain_primary_image(db, spec, entity_id, obj)
    await maintain_view_defaults(db, spec, entity_id, obj, preserve_defaults=preserve_defaults)

    return spec.image_read_model.model_validate(obj).model_dump()


async def _correct_actor_angle(db, spec, parent, obj, body):
    """在演员锁内核对两侧选择，仅重算受影响视角，不触碰主图与固定使用。"""
    correction = _parse_image_body(ActorAngleCorrection, body)
    expected = correction.expected
    if not obj.file_id or correction.view_angle == expected.view_angle:
        raise HTTPException(422, "请选择已有档案照和新的视角")
    angles = (expected.view_angle, correction.view_angle)
    model = spec.image_model
    defaults = dict((await db.execute(select(model.view_angle, model.id).where(
        model.actor_id == parent.id, model.view_angle.in_(angles), model.is_view_default.is_(True)
    ))).all())
    if (obj.file_id != expected.file_id or obj.view_angle != expected.view_angle
            or defaults.get(expected.view_angle) != expected.source_default
            or defaults.get(correction.view_angle) != expected.target_default):
        raise HTTPException(409, "档案照或视角默认图已变化，请重新核对")
    await checked_asset_file_id(db, "actor", parent.project_id, obj.file_id)
    obj.view_angle = correction.view_angle
    obj.is_view_default = False
    await db.flush()
    await maintain_view_defaults(db, spec, parent.id, angles=angles)
    return spec.image_read_model.model_validate(obj).model_dump()


async def _check_actor_choice(db, obj, body):
    """演员锁内仅核对本次会覆盖的选择，不因无关角度或文字编辑失效。"""
    expected = _parse_image_body(ActorImageChoice, body.get("expected_choice"))
    model = type(obj)
    if not obj.file_id or set(body) - {"is_primary", "is_view_default", "expected_choice"}:
        raise HTTPException(422, "请选择已有档案照并单独提交选择")
    if expected.file_id != obj.file_id or expected.view_angle != obj.view_angle:
        raise HTTPException(409, "档案照已变化，请重新核对")
    for field in ("primary", "view_default"):
        if not body.get("is_" + field):
            continue
        if field not in expected.model_fields_set:
            raise HTTPException(422, "请提供原选择")
        query = select(model.id).where(model.actor_id == obj.actor_id, getattr(model, "is_" + field).is_(True))
        if field == "view_default":
            query = query.where(model.view_angle == obj.view_angle)
        if await db.scalar(query) != getattr(expected, field):
            raise HTTPException(409, "档案照选择已变化，请重新核对")


async def update_entity_image(
    db: AsyncSession,
    *,
    entity_type: str,
    entity_id: str,
    image_id: int,
    body: dict[str, Any],
) -> dict[str, Any]:
    """保存实体图片，锁定新增文件引用以避免采用正在删除的内容。"""
    entity_type_norm = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type_norm)
    parent = await db.scalar(select(spec.model).where(spec.model.id == entity_id).with_for_update())
    if parent is None:
        raise HTTPException(404, "对象不存在")
    await require_asset_scope(db, parent.project_id, "update")
    require_image_writable(entity_type)
    obj = await db.get(spec.image_model, image_id)
    if obj is None or getattr(obj, spec.id_field) != entity_id:
        raise HTTPException(status_code=404, detail=entity_not_found(spec.image_model.__name__))

    if entity_type_norm == "actor" and ("expected" in body or body.get("view_angle", obj.view_angle) != obj.view_angle):
        return await _correct_actor_angle(db, spec, parent, obj, body)
    if "view_angle" in body and body["view_angle"] != obj.view_angle:
        raise HTTPException(422, "图片视角创建后不可修改")
    if "is_view_default" in body and body["is_view_default"] is not True:
        raise HTTPException(422, "请选择另一张图片作为视角默认图")
    if body.get("is_view_default") and not body.get("file_id", obj.file_id):
        raise HTTPException(422, "空图片不能设为视角默认图")
    if body.get("is_view_default") and obj.view_angle == "UNKNOWN":
        raise HTTPException(422, "角度未定的档案照不能设为视角默认图")
    if entity_type_norm != "actor" and body.get("is_view_default"):
        await require_available_file(db, file_id=body.get("file_id", obj.file_id), expected_type="image")
    update_data = _parse_image_body(spec.image_update_model, body).model_dump(exclude_unset=True)
    if entity_type_norm == "actor" and "is_primary" in update_data and body["is_primary"] is not True:
        raise HTTPException(422, "请选择另一张图片作为主图")
    if entity_type_norm == "actor" and (update_data.get("is_primary") or update_data.get("is_view_default")):
        await _check_actor_choice(db, obj, body)
        await checked_asset_file_id(db, entity_type_norm, parent.project_id, obj.file_id)
    if entity_type_norm == "actor" and obj.file_id and update_data.get("file_id", obj.file_id) != obj.file_id:
        raise HTTPException(409, "已入档原件不能替换或清空，请先核对移除范围")
    if update_data.get("file_id") is not None:
        check_file = checked_new_asset_file_id if not obj.file_id else checked_asset_file_id
        update_data["file_id"] = await check_file(db, entity_type_norm, parent.project_id, update_data["file_id"])
    if obj.file_id and "file_id" in update_data and update_data["file_id"] != obj.file_id:
        await require_no_saved_references(db, {"source_kind": normalize_entity_type(entity_type), "source_id": getattr(obj, spec.id_field), "source_image_id": image_id},
                                          label="来源图片")
    if "file_id" in update_data:
        # 手动采用或清空使旧生成任务的自动采用失效。
        obj.version_id = spec.image_model.version_id + 1
    for key, value in update_data.items():
        setattr(obj, key, value)
    await db.flush()
    await db.refresh(obj)

    await maintain_primary_image(db, spec, entity_id, obj)
    await maintain_view_defaults(db, spec, entity_id, obj)

    return spec.image_read_model.model_validate(obj).model_dump()


async def delete_entity_image(
    db: AsyncSession,
    *,
    entity_type: str,
    entity_id: str,
    image_id: int,
    review: str | None = None,
) -> None:
    if normalize_entity_type(entity_type) == "actor":
        from app.services.studio.actor_photo_removal import remove_photo
        await remove_photo(db, entity_id, image_id, review)
        return
    spec = entity_spec(entity_type)
    parent = await db.scalar(select(spec.model).where(spec.model.id == entity_id).with_for_update())
    if parent is None:
        raise HTTPException(404, "对象不存在")
    await require_asset_scope(db, parent.project_id, "update")
    require_image_writable(entity_type)
    obj = await db.get(spec.image_model, image_id)
    if obj is None or getattr(obj, spec.id_field) != entity_id:
        return
    if obj.file_id:
        await require_no_saved_references(db, {"source_kind": normalize_entity_type(entity_type), "source_id": getattr(obj, spec.id_field), "source_image_id": image_id},
                                          label="来源图片")
    from app.services.studio.task_retirement import retire_asset_tasks
    await retire_asset_tasks(db, normalize_entity_type(entity_type), entity_id, image_id)
    await db.delete(obj)
    await db.flush()
    await maintain_primary_image(db, spec, entity_id, None)
    await maintain_view_defaults(db, spec, entity_id)


async def maintain_primary_image(db, spec, entity_id, image=None):
    """在所属对象锁内维护主图，首张有效图片自动成为主图。"""
    model = spec.image_model
    owner = getattr(model, spec.id_field)
    if image is None or not image.file_id:
        if image is not None:
            image.is_primary = False
        existing = await db.scalar(select(model.id).where(owner == entity_id, model.is_primary.is_(True), model.file_id.is_not(None)))
        if existing is None:
            replacement = await db.scalar(select(model).where(owner == entity_id, model.file_id.is_not(None)).order_by(model.id).limit(1))
            if replacement is not None:
                replacement.is_primary = True
        await db.flush()
        return
    if image.file_id and not image.is_primary:
        existing = await db.scalar(select(model.id).where(
            owner == entity_id, model.is_primary.is_(True), model.id != image.id,
            model.file_id.is_not(None),
        ).with_for_update())
        if existing is None:
            image.is_primary = True
    if image.is_primary:
        await db.execute(update(model).where(owner == entity_id, model.id != image.id).values(is_primary=False))
    await db.flush()
    await db.refresh(image)


def _parse_image_body(schema, body):
    """动态类别图片接口也将字段校验失败返回为可修正的输入错误。"""
    try:
        return schema.model_validate(body)
    except ValidationError as error:
        details = [{"loc": ["body", *item["loc"]], "msg": item["msg"], "type": item["type"]}
                   for item in error.errors(include_context=False)]
        raise HTTPException(422, details) from error


async def maintain_view_defaults(db, spec, entity_id, image=None, *, angles=None, preserve_defaults=False):
    """在父对象锁内维护每个视角的默认图；仅首次入图或明确设置时改变选择。"""
    model = spec.image_model
    owner = getattr(model, spec.id_field)
    query = select(model).where(owner == entity_id)
    if preserve_defaults:
        # 补图不重选既有默认。锁定读取以看见并行交付在等待演员锁时提交的选择。
        if image.view_angle != "UNKNOWN":
            existing = await db.scalar(query.where(model.view_angle == image.view_angle,
                                                   model.is_view_default.is_(True)).with_for_update())
            image.is_view_default = existing is None
            await db.flush()
        return
    if angles is None and image is not None and spec.id_field == "actor_id":
        angles = [image.view_angle]
    if angles:
        query = query.where(model.view_angle.in_(angles))
    rows = list(await db.scalars(query.order_by(model.created_at, model.id)))
    available = set(await db.scalars(select(FileItem.id).where(
        FileItem.id.in_([row.file_id for row in rows if row.file_id]),
        FileItem.type == "image", FileItem.delete_requested_at.is_(None), FileItem.deleted_at.is_(None),
    )))
    defaults = {}
    # 同一视角按明确选择、原默认、入档顺序依次核验，原件失效不能占位。
    for row in sorted(rows, key=lambda item: (not item.is_view_default, item is not image and item.is_view_default)):
        if row.file_id not in available or row.view_angle in defaults or row.view_angle == "UNKNOWN":
            continue
        if spec.id_field == "actor_id":
            actor = await db.get(spec.model, entity_id)
            try:
                await checked_asset_file_id(db, "actor", actor.project_id, row.file_id)
            except HTTPException as error:
                if error.status_code not in (403, 404, 409, 410, 413, 422):
                    raise
                continue
        defaults[row.view_angle] = row
    # 未定档案照可以是主图，但没有可供取用的默认视角。
    defaults.pop("UNKNOWN", None)
    for row in rows:
        row.is_view_default = defaults.get(row.view_angle) is row
    await db.flush()
