"""Studio 实体主资源 CRUD。"""

from __future__ import annotations

from hashlib import sha256
import json
from typing import Any

from fastapi import HTTPException
from pydantic import ValidationError
from app.models.studio_assets import needs_detail_confirmation
from app.services.studio.person_receipts import claim_person_request

from app.services.studio.asset_access import require_asset_scope, verify_actor_member
from app.services.studio.project_access import require_project
from sqlalchemy import case, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from app.core.contracts.asset_prompts import AssetPromptReference
from app.core.permissions import PermissionUnavailable
from app.api.utils import apply_keyword_filter, apply_order, paginate
from app.schemas.studio.cast import ActorCopyFields
from app.schemas.studio.profile_images import ReviewedProfileImage
from app.models.studio import Actor, Character, Chapter, Project, PromptTemplate
from app.services.common import entity_already_exists, entity_not_found
from app.services.studio.entity_images import require_image_writable
from app.services.studio.entity_specs import DEFAULT_VIEW_ANGLES, LINK_MODEL_BY_ENTITY, entity_spec, normalize_entity_type
from app.services.studio.entity_thumbnails import actor_portrait_summary, resolve_thumbnails, role_covers
from app.services.studio.project_access import allows_project
from app.utils.project_links import upsert_project_link

ENTITY_ORDER_FIELDS = {"name", "style", "visual_style", "created_at", "updated_at"}


def _asset_read_payload(obj: Any, thumbnail: str) -> dict[str, Any]:
    """返回分类字段和派生摘要，供通用资产列表及编辑页复用。"""
    return {
        "id": obj.id,
        "origin": obj.origin, "source_kind": obj.source_kind, "source_id": obj.source_id,
        "details_editable": obj.details_editable,
        "created_at": obj.created_at,
        "project_id": obj.project_id,
        "library_copy_id": obj.library_copy_id,
        "references": obj.references,
        "name": obj.name,
        "description": obj.description,
        "supplementary_info": obj.supplementary_info,
        **{field: getattr(obj, field) for field, _ in obj.description_fields},
        "tags": obj.tags or [],
        "prompt_template_id": obj.prompt_template_id,
        "view_count": obj.view_count,
        "style": obj.style,
        "visual_style": obj.visual_style,
        "thumbnail": thumbnail,
    }


async def _filter_project_sources(db, rows: list[dict[str, Any]]) -> None:
    """库副本可独立读取，来源编号仅对仍能查看原项目的成员返回。"""
    sources = [row for row in rows if row["origin"] == "project" and row["source_id"]]
    if not sources:
        return
    visible = set()
    readable = {}
    for kind in {row["source_kind"] for row in sources} & {"actor", "character", "scene", "prop", "costume"}:
        model = entity_spec(kind).model
        ids = [row["source_id"] for row in sources if row["source_kind"] == kind]
        query = select(model.id, model.project_id, model.library_copy_id).where(model.id.in_(ids))
        for key, project_id, copy_id in await db.execute(query):
            if not project_id:
                continue
            if project_id not in readable:
                try:
                    readable[project_id] = await allows_project(db, project_id, "read")
                except PermissionUnavailable:
                    readable[project_id] = False
            if readable[project_id]:
                # 旧角色编号可被重新使用，只认可当时确实转化出的库演员。
                visible.add((kind, key, copy_id if kind == "character" else None))
    for row in sources:
        target = row["id"] if row["source_kind"] == "character" else None
        if (row["source_kind"], row["source_id"], target) not in visible:
            row["source_id"] = None
            if "source_character_id" in row:
                row["source_character_id"] = None


def direct_import_filter(source_id: str):
    """只按库演员直接导入关系识别副本，目标项目由调用方限定。"""
    return (Actor.origin == "library") & (Actor.source_kind == "actor") & (Actor.source_id == source_id)


async def list_entities_paginated(
    db: AsyncSession,
    *,
    entity_type: str,
    q: str | None,
    style: str | None,
    visual_style: str | None,
    order: str | None,
    is_desc: bool,
    page: int,
    page_size: int,
    project_id: str | None = None,
    exact_name: str | None = None,
    imported_actor_id: str | None = None,
    source: list[str] | None = None,
    has_cover: bool | None = None,
) -> tuple[list[dict[str, Any]], int]:
    entity_type_norm = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type_norm)
    await require_asset_scope(db, project_id, "read")
    stmt = select(spec.model)
    stmt = stmt.where(spec.model.project_id == project_id)
    if imported_actor_id is not None:
        if entity_type_norm != "actor" or not project_id:
            raise HTTPException(422, "查询直接导入副本需要指定项目和演员")
        if not await db.scalar(select(Actor.id).where(Actor.id == imported_actor_id, Actor.project_id.is_(None))):
            raise HTTPException(404, "请选择资产库中的对应资源")
        stmt = stmt.where(direct_import_filter(imported_actor_id))
    if exact_name is not None:
        stmt = stmt.where(spec.model.name == exact_name.strip())
    stmt = apply_keyword_filter(stmt, q=q, fields=[spec.model.name, spec.model.description])
    if source:
        # Match the source label on cards, where a converted actor has precedence over origin.
        card_source = spec.model.origin
        if entity_type_norm == "actor":
            card_source = case((spec.model.source_character_id.is_not(None), "role_conversion"), else_=card_source)
        stmt = stmt.where(card_source.in_(source))
    covers = {}
    if has_cover is not None and entity_type_norm == "character":
        covers = await role_covers(db, (await db.scalars(stmt)).all())
        stmt = stmt.where(Character.id.in_([key for key, cover in covers.items() if bool(cover.url) == has_cover]))
    elif has_cover is not None:
        image_parent = getattr(spec.image_model, spec.id_field)
        cover_exists = select(image_parent).where(
            image_parent == spec.model.id, spec.image_model.file_id != "",
        ).exists()
        stmt = stmt.where(cover_exists if has_cover else ~cover_exists)
    if style:
        stmt = stmt.where(spec.model.style == style)
    if visual_style:
        stmt = stmt.where(spec.model.visual_style == visual_style)
    stmt = apply_order(
        stmt,
        model=spec.model,
        order=order,
        is_desc=is_desc,
        allow_fields=ENTITY_ORDER_FIELDS,
        default="created_at",
    )
    library_order = project_id is None and entity_type_norm in {"actor", "scene", "prop", "costume"}
    project_resource_order = project_id is not None and order == "created_at" and is_desc
    if library_order or project_resource_order:
        stmt = stmt.order_by(spec.model.id)
    items, total = await paginate(db, stmt=stmt, page=page, page_size=page_size)

    if entity_type_norm == "actor":
        portraits = await actor_portrait_summary(db, [item.id for item in items])
        payload = [spec.read_model.model_validate(item).model_dump() | portraits[item.id] for item in items]
        await _filter_project_sources(db, payload)
        return payload, total

    if entity_type_norm == "character" and not covers:
        covers = await role_covers(db, items)
    thumbnails = await resolve_thumbnails(
        db,
        image_model=spec.image_model,
        parent_field_name=spec.id_field,
        parent_ids=[item.id for item in items],
    )
    payload: list[dict[str, Any]] = []
    for item in items:
        thumbnail = thumbnails.get(item.id, "")
        if entity_type_norm == "character":
            read_model = spec.read_model
            payload.append(read_model.model_validate(item).model_copy(update={"thumbnail": thumbnail, "role_cover": covers[item.id]}).model_dump())
        else:
            payload.append(_asset_read_payload(item, thumbnail))
    await _filter_project_sources(db, payload)
    return payload, total


async def _check_template(db: AsyncSession, kind: str, template_id: str | None) -> None:
    """先核实资产绑定的模板在本租户可用，预览时再按实际视角匹配。"""
    if template_id is None:
        return
    from app.services.studio.image_tasks import asset_prompt_category
    template = await db.get(PromptTemplate, template_id, with_for_update=True)
    categories = {asset_prompt_category(relation_type=f"{kind}_image", is_front_view=front) for front in (True, False)}
    if template is None or template.id != template_id or template.category not in categories:
        raise HTTPException(400, "所选模板不属于当前资产类别")


def _resource_name(value: object) -> str:
    name = value.strip() if isinstance(value, str) else ""
    if not name or len(name) > 255:
        raise HTTPException(422, "名称不能为空且不能超过255字符")
    return name


async def suggest_actor_name(
    db: AsyncSession, name: str, project_id: str | None, exclude_id: str | None,
) -> dict:
    """用目标库自身的排序规则逐个核对名称。编辑时排除本人，建议不预留。"""
    await require_asset_scope(db, project_id, "read")
    original = _resource_name(name)
    scope = select(Actor.id).where(Actor.project_id == project_id)
    if exclude_id is not None:
        scope = scope.where(Actor.id != exclude_id)
    conflict_id = await db.scalar(scope.where(Actor.name == original))
    candidate = original
    if conflict_id is not None:
        number = 2
        while True:
            suffix = f"（{number}）"
            candidate = original[:255 - len(suffix)] + suffix
            if await db.scalar(scope.where(Actor.name == candidate)) is None:
                break
            number += 1
    return {"suggestion": candidate, "conflict_id": conflict_id}


async def create_entity(
    db: AsyncSession,
    *,
    entity_type: str,
    body: dict[str, Any],
    derived_from: str | None = None,
    derived_fields: ActorCopyFields | None = None,
    derived_images: list[ReviewedProfileImage] | None = None,
) -> dict[str, Any]:
    entity_type_norm = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type_norm)
    # 通用入口允许库演员省略项目，制作角色必须在所属项目内建档。
    if entity_type_norm == "character" and not (body.get("project_id") or "").strip():
        raise HTTPException(422, "制作角色必须指定所属项目")
    parsed = spec.create_model.model_validate(body)
    data = parsed.model_dump()
    adopt_reference = data.pop("adopt_reference", None)

    link_project_id: str | None = None
    link_chapter_id: str | None = None
    if entity_type_norm in LINK_MODEL_BY_ENTITY:
        link_project_id = data.get("project_id")
        link_chapter_id = data.pop("chapter_id", None)
    elif entity_type_norm == "character":
        link_project_id = data.get("project_id")
        link_chapter_id = data.pop("chapter_id", None)

    # 带引用创建时先锁项目再锁原件，避免写入项目外键与移除归属互相等待。
    if link_project_id is not None and await db.get(
        Project, link_project_id, with_for_update=bool(data.get("references")),
    ) is None:
        raise HTTPException(status_code=400, detail=entity_not_found("Project"))
    if entity_type_norm in {"actor", "character"}:
        if link_project_id:
            await require_project(db, link_project_id, "create", lock=True)
        else:
            await require_asset_scope(db, link_project_id, "create")
        request = parsed.model_dump(mode="json")
        if derived_from is not None:
            await require_asset_scope(db, link_project_id, "read")
            request["derived_from_id"] = derived_from
            if derived_fields is not None:
                request["expected_actor_fields"] = derived_fields.model_dump(exclude_unset=True, mode="json")
            if derived_images:
                request["expected_profile_images"] = [row.model_dump(mode="json") for row in derived_images]
        _, replay = await claim_person_request(
            db, f"{entity_type_norm}:{data['id']}", "create", request,
        )
        if replay:
            return await get_entity(db, entity_type=entity_type_norm, entity_id=data["id"])
    if derived_from is not None:
        source = await db.get(Actor, derived_from, with_for_update=True, populate_existing=True)
        if source is None or source.id != derived_from or source.project_id != link_project_id:
            raise HTTPException(404, "当前范围内找不到来源演员")
        if derived_fields and derived_fields.model_fields_set and needs_detail_confirmation(source.origin, source.details_editable):
            raise HTTPException(422, "演员外貌说明尚未确认")
        if derived_fields is not None and any(
            getattr(source, key) != value for key, value in derived_fields.model_dump(exclude_unset=True).items()
        ):
            raise HTTPException(409, "演员资料已变化，请重新核对")
        data["derived_from_id"] = source.id
    if entity_type_norm == "character":
        # 建档身份由客户端分配。在项目锁内核对原始请求，重试只读当前资料，绝不重设选角。
        if adopt_reference is not None:
            require_image_writable(entity_type_norm)
        fingerprint = sha256(json.dumps(parsed.model_dump(mode="json"), sort_keys=True).encode()).hexdigest()
        existing = await db.get(Character, data["id"], with_for_update=True, populate_existing=True)
        if existing is not None:
            if existing.source_request_hash != fingerprint or existing.project_id != data["project_id"]:
                raise HTTPException(409, "该创建请求已用于其他内容")
            return await get_entity(db, entity_type="character", entity_id=existing.id)
        data["source_request_hash"] = fingerprint
    elif entity_type_norm != "actor":
        await require_asset_scope(db, link_project_id, "create")
    if entity_type_norm in {"actor", "character"}:
        data["name"] = _resource_name(data["name"])
    duplicate = await db.scalar(select(spec.model.id).where(
        spec.model.name == data["name"], spec.model.project_id == link_project_id,
    ))
    if duplicate is not None:
        raise HTTPException(status_code=409, detail="当前范围内已存在同名对象")
    exists = await db.get(spec.model, data["id"])
    if exists is not None:
        raise HTTPException(status_code=400, detail=entity_already_exists(spec.model.__name__))

    if entity_type_norm == "character":
        await _require_project_actor(db, data["project_id"], data["default_actor_id"])
        chapter: Chapter | None = None
        if link_chapter_id is not None:
            chapter = await db.get(Chapter, link_chapter_id)
            if chapter is None:
                raise HTTPException(status_code=400, detail=entity_not_found("Chapter"))
            if chapter.project_id != data["project_id"]:
                raise HTTPException(status_code=400, detail="Chapter does not belong to the same project")

    from app.services.studio.resource_references import validate_resource_references
    await validate_resource_references(db, entity_type_norm, link_project_id, data.get("references", []),
                                       saving=True, saved_references=())
    await _check_template(db, entity_type_norm, data.get("prompt_template_id"))
    obj = spec.model(**data)
    db.add(obj)
    await flush_resource(db)
    await db.refresh(obj)

    if derived_from and derived_images:
        from app.services.studio.image_sources import derive_actor_images
        await derive_actor_images(db, spec, source, obj, derived_images)
    elif entity_type_norm in {"actor", "scene", "prop", "costume"}:
        count = int(getattr(obj, "view_count", 1) or 1)
        angles = list(DEFAULT_VIEW_ANGLES[: min(max(count, 0), len(DEFAULT_VIEW_ANGLES))])
        for angle in angles:
            db.add(spec.image_model(**{spec.id_field: obj.id, "view_angle": angle}))
        if angles:
            await db.flush()

    if link_project_id is not None and entity_type_norm in LINK_MODEL_BY_ENTITY:
        link_model, asset_field = LINK_MODEL_BY_ENTITY[entity_type_norm]
        await upsert_project_link(
            db,
            model=link_model,
            asset_field=asset_field,  # type: ignore[arg-type]
            asset_id=obj.id,
            project_id=link_project_id,
            chapter_id=link_chapter_id,
        )

    if adopt_reference is not None:
        from app.services.studio.resource_image_copies import adopt_reference_main
        await adopt_reference_main(db, entity_type=entity_type_norm, entity_id=obj.id, reference=adopt_reference)
        return await get_entity(db, entity_type=entity_type_norm, entity_id=obj.id)

    if derived_from is not None:
        await verify_actor_member(db)
        await require_asset_scope(db, link_project_id, "create")
    if entity_type_norm == "actor" and (obj.project_id or derived_from is not None):
        return await get_entity(db, entity_type=entity_type_norm, entity_id=obj.id)
    if entity_type_norm in {"actor", "character"}:
        read_model = spec.read_model
        payload = read_model.model_validate(obj).model_dump()
        payload["thumbnail"] = ""
        return payload
    return _asset_read_payload(obj, "")


async def get_entity(
    db: AsyncSession,
    *,
    entity_type: str,
    entity_id: str,
) -> dict[str, Any]:
    entity_type_norm = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type_norm)
    obj = await db.get(spec.model, entity_id)
    if obj is None:
        raise HTTPException(status_code=404, detail=entity_not_found(spec.model.__name__))

    await require_asset_scope(db, obj.project_id, "read")
    thumbnails = await resolve_thumbnails(
        db,
        image_model=spec.image_model,
        parent_field_name=spec.id_field,
        parent_ids=[entity_id],
    )
    thumbnail = thumbnails.get(entity_id, "")
    if entity_type_norm in {"actor", "character"}:
        read_model = spec.read_model
        result = read_model.model_validate(obj).model_copy(update={"thumbnail": thumbnail}).model_dump()
    else:
        result = _asset_read_payload(obj, thumbnail)
    if entity_type_norm == "actor":
        result["can_derive_actor"] = (
            await allows_project(db, obj.project_id, "create") if obj.project_id
            else db.access.principal.membership.is_tenant_admin
        )
        if obj.derived_from_id:
            source = await db.get(Actor, obj.derived_from_id)
            if source and source.id == obj.derived_from_id and source.project_id == obj.project_id:
                result.update(derived_from_id=source.id, derived_from_name=source.name)
    if entity_type_norm == "actor" and obj.project_id:
        result["can_update_actor"] = await allows_project(db, obj.project_id, "update")
        result["can_publish_actor"] = db.access.principal.membership.is_tenant_admin and result["can_update_actor"]
    await _filter_project_sources(db, [result])
    return result


async def update_entity(
    db: AsyncSession,
    *,
    entity_type: str,
    entity_id: str,
    body: dict[str, Any],
) -> dict[str, Any]:
    entity_type_norm = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type_norm)
    person = entity_type_norm in {"actor", "character"}
    obj = await db.get(spec.model, entity_id, with_for_update=person, populate_existing=person)
    if obj is None:
        raise HTTPException(status_code=404, detail=entity_not_found(spec.model.__name__))

    await require_asset_scope(db, obj.project_id, "update")
    # 路由的联合类型可能接受另一类别的字段，仍需按实际资源校验。
    try:
        update_data = spec.update_model.model_validate(body).model_dump(exclude_unset=True)
    except ValidationError as exc:
        raise HTTPException(422, "更新字段不符合当前资源类别") from exc
    # 原值只用于并发核对，不计入图片来源对象的可编辑字段。
    expected = update_data.pop("expected_settings", {}) if person else {}
    original = update_data.pop("expected_references", None)
    opening = update_data.pop("details_editable", None)
    can_open = obj.origin == "upload" or (entity_type_norm == "actor" and obj.origin != "created")
    if opening is not None and (opening is not True or not can_open):
        raise HTTPException(422, "详情开放后不能重新锁定")
    if can_open and not obj.details_editable and opening is not True:
        raise HTTPException(403, "请先确认开放详情")
    if opening is True:
        if entity_type_norm == "actor" and not obj.details_editable:
            # 首次保存会一次性启用整份资料。未回传的历史文字既不默认采用，也不静默清空。
            fields = [key for key, _ in obj.description_fields]
            fields.extend(("supplementary_info", "style", "visual_style", "tags"))
            if any(getattr(obj, key) and key not in update_data for key in fields):
                raise HTTPException(409, "请核对所有已有的演员资料后再确认")
        obj.details_editable = True
    if needs_detail_confirmation(obj.origin, getattr(obj, "details_editable", False)) and set(update_data) - {"name"}:
        raise HTTPException(403, "图片来源对象仅允许修改名称")
    if "name" in update_data and (obj.origin != "created" or entity_type_norm in {"actor", "character"}):
        update_data["name"] = _resource_name(update_data["name"])
    if obj.origin == "created" and any(key in update_data and update_data[key] is None for key in ("style", "visual_style")):
        raise HTTPException(422, "设定创建对象需要保留风格")
    if person:
        # 参考与文字独立核对。旧数据可能省略空属性，按公开读模型比较。
        if ("references" in update_data) != (original is not None):
            raise HTTPException(422, "更新长期参考时请提供原列表")
        if original is not None:
            saved = [AssetPromptReference.model_validate(row) for row in obj.references or ()]
            if saved != [AssetPromptReference.model_validate(row) for row in original]:
                raise HTTPException(409, "长期参考已变化，请重新核对")
        keys = update_data.keys() - {"references", "view_count", "prompt_template_id"}
        if expected.keys() != keys:
            raise HTTPException(422, "请逐项提供本次修改设定的原值")
        if any(getattr(obj, key) != expected[key] for key in keys):
            raise HTTPException(409, "设定已变更，请核对最新资料")
    if "references" in update_data:
        from app.services.studio.resource_references import validate_resource_references
        await validate_resource_references(
            db, entity_type_norm, obj.project_id, update_data["references"], saving=True,
            saved_references=obj.references or (),
        )

    await _check_template(db, entity_type_norm, update_data.get("prompt_template_id"))
    for key, value in update_data.items():
        setattr(obj, key, value)
    await flush_resource(db)
    await db.refresh(obj)

    if entity_type_norm == "actor":
        return await get_entity(db, entity_type=entity_type_norm, entity_id=obj.id)
    if entity_type_norm in {"actor", "character"}:
        read_model = spec.read_model
        payload = read_model.model_validate(obj).model_dump()
        payload["thumbnail"] = ""
        return payload
    return _asset_read_payload(obj, "")


async def delete_entity(
    db: AsyncSession,
    *,
    entity_type: str,
    entity_id: str,
    review: str | None = None,
) -> None:
    entity_type = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type)
    obj = await db.get(spec.model, entity_id, with_for_update=True, populate_existing=True)
    if obj is None:
        return
    if obj.id != entity_id:
        raise HTTPException(404, "对象不存在")
    await require_asset_scope(db, obj.project_id, "delete")
    if entity_type in {"character", "actor"}:
        from app.services.studio.cast_removal import check_removal
        await check_removal(db, entity_type, obj, review)
    else:
        from app.services.studio.resource_references import require_no_saved_references
        await require_no_saved_references(db, {"source_kind": entity_type, "source_id": obj.id}, label=f"来源对象「{obj.name}」")
    if obj.project_id is None:
        if entity_type == "actor":
            # 仅在库演员确认删除的事务内断开导入关系，保留项目档案的导入标记。
            await db.execute(update(Actor).where(
                Actor.project_id.is_not(None), direct_import_filter(obj.id),
            ).values(source_id=None))
        # 删除独立副本后，原项目对象可再次明确入库。
        for kind in (("actor", "character") if entity_type == "actor" else (entity_type,)):
            model = entity_spec(kind).model
            await db.execute(update(model).where(model.library_copy_id == entity_id).values(library_copy_id=None))
    from app.services.studio.task_retirement import retire_asset_tasks
    await retire_asset_tasks(db, entity_type, obj.id)
    await db.delete(obj)
    await db.flush()


async def flush_resource(db: AsyncSession) -> None:
    """将唯一约束竞争转换为可修正的业务冲突。"""
    try:
        await db.flush()
    except IntegrityError as error:
        code = getattr(error.orig, "sqlite_errorcode", None)
        args = getattr(error.orig, "args", ())
        if code in {1555, 2067} or args and args[0] == 1062:
            raise HTTPException(409, "当前范围内已存在同名对象或重复身份") from error
        raise


async def _require_project_actor(db: AsyncSession, project_id: str, actor_id: str | None) -> None:
    """在建档和后续选角事务中锁定同一项目的演员。"""
    if actor_id is not None:
        actor = await db.get(Actor, actor_id, with_for_update=True, populate_existing=True)
        if actor is None or actor.project_id != project_id or actor.id != actor_id:
            raise HTTPException(422, "请选择有效的本项目演员")


async def set_default_actor(db: AsyncSession, character_id: str, actor_id: str | None,
                            expected_actor_id: str | None, request_id=None) -> None:
    """锁定角色与明确指定的项目演员，选角独立于图片来源的详情编辑权限。"""
    character = await db.get(Character, character_id, with_for_update=True, populate_existing=True)
    if character is None or character.id != character_id:
        raise HTTPException(404, "角色不存在")
    await require_asset_scope(db, character.project_id, "update")
    await _require_project_actor(db, character.project_id, actor_id)
    await require_asset_scope(db, character.project_id, "update")
    if request_id:
        _, replay = await claim_person_request(db, str(request_id), "cast", character_id, actor_id, expected_actor_id)
        if replay:
            return
    if character.default_actor_id != expected_actor_id:
        raise HTTPException(409, "当前选角已变化，请核对后重试。")
    character.default_actor_id = actor_id
    await db.flush()
