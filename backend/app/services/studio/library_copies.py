"""项目专属对象的独立入库副本。"""

from contextlib import AsyncExitStack
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL
import json

from fastapi import HTTPException

from app.models.studio_assets import needs_detail_confirmation
from app.services.studio.asset_access import require_asset_scope, verify_actor_member
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.storage import StorageFailure
from app.schemas.studio.cast import ActorCopyFields, ActorLibraryUpdate
from app.schemas.studio.profile_images import ReviewedProfileImage
from app.services.studio.entity_crud import flush_resource, get_entity
from app.services.studio.entity_specs import entity_spec, normalize_entity_type


async def publish_to_library(
    db: AsyncSession, *, entity_type: str, entity_id: str, name: str | None,
    request_id: UUID | None = None,
    expected_actor_fields: ActorCopyFields | None = None,
    expected_profile_images: list[ReviewedProfileImage] | None = None,
) -> dict:
    """锁定来源并记录副本身份，使重复入库返回同一独立资产。"""
    entity_type = normalize_entity_type(entity_type)
    spec = entity_spec(entity_type)
    source = await db.scalar(select(spec.model).where(spec.model.id == entity_id).with_for_update())
    if source is None:
        raise HTTPException(404, "项目对象不存在")
    if source.project_id is None:
        raise HTTPException(400, "共享资产无需再次入库")
    await require_asset_scope(db, source.project_id, "update")
    await require_asset_scope(db, None, "create")
    if entity_type == "character":
        raise HTTPException(409, "制作角色不能直接入库，请从项目演员入库")
    target_id = None
    reviewed = expected_actor_fields is not None or expected_profile_images is not None
    if entity_type == "actor" and (request_id or reviewed):
        from app.services.studio.person_receipts import claim_person_request
        from app.core.tenant_access import request_initiator

        inputs = [
            entity_id, name,
            expected_actor_fields.model_dump(mode="json", exclude_unset=True) if expected_actor_fields else None,
            [image.model_dump(mode="json") for image in expected_profile_images]
            if expected_profile_images is not None else None,
        ]
        # 旧客户端没有提交标识，同一人同内容按重试处理。新决定由客户端显式换号。
        key = str(request_id) if request_id else "publish:" + uuid5(
            NAMESPACE_URL, json.dumps([request_initiator(db), inputs], sort_keys=True)).hex
        receipt, replay = await claim_person_request(db, key, "publish-actor", *inputs)
        # 从永久凭据推导原副本编号，删除后也不能把旧请求指向后来的副本。
        target_id = uuid5(NAMESPACE_URL, "publish-actor:" + receipt.fingerprint).hex
        if replay and source.library_copy_id != target_id:
            raise HTTPException(409, "原入库副本已不可用，请重新核对")
        if not replay and source.library_copy_id:
            raise HTTPException(409, "已有入库副本，请刷新查看")
    if source.library_copy_id:
        return await get_entity(db, entity_type=entity_type, entity_id=source.library_copy_id)
    if entity_type == "actor" and not reviewed:
        raise HTTPException(422, "请先核对演员入库资料")
    copy_name = (name if name is not None else source.name).strip()
    if not copy_name:
        raise HTTPException(422, "副本名称不能为空")
    duplicate = await db.scalar(select(spec.model.id).where(
        spec.model.project_id.is_(None), spec.model.name == copy_name,
    ))
    if duplicate:
        raise HTTPException(409, "资产库中已存在同名对象，请修改副本名称")
    from app.services.studio.image_sources import source_images, copy_images, reviewed_actor_fields, check_reviewed_images
    fields = {}
    if expected_actor_fields is not None:
        if entity_type != "actor":
            raise HTTPException(422, "仅项目演员支持复制外貌说明")
        fields = reviewed_actor_fields(source, expected_actor_fields, with_photos=bool(expected_profile_images))
    images = [] if expected_actor_fields is not None and expected_profile_images is None else await source_images(db, spec, source.id)
    if expected_profile_images is not None:
        if entity_type != "actor":
            raise HTTPException(422, "仅演员入库支持核对档案照")
        images = check_reviewed_images(images, expected_profile_images, partial=True)
    if not images and not fields:
        raise HTTPException(422, "入库前需要至少一张有效图片")
    target = spec.model(id=target_id or uuid4().hex, name=copy_name, project_id=None,
                               origin="project", source_kind=entity_type, source_id=source.id,
                               details_editable=reviewed, **fields)
    db.add(target)
    await flush_resource(db)
    async with AsyncExitStack() as cleanup:
        try:
            if images:
                await copy_images(db, source_rows=images, target_spec=spec, target_id=target.id,
                                  actor_source=source if entity_type == "actor" else None,
                                  cleanup=cleanup if entity_type == "actor" else None)
        except StorageFailure as exc:
            raise HTTPException(503, "图片复制中断，请核对原图后重试入库") from exc
        if entity_type == "actor":
            await verify_actor_member(db)
        await require_asset_scope(db, source.project_id, "update")
        await require_asset_scope(db, None, "create")
        source.library_copy_id = target.id
        await db.flush()
        await db.refresh(target)
        result = await get_entity(db, entity_type=entity_type, entity_id=target.id)
        cleanup.pop_all()
        return result


async def update_actor_library_copy(db: AsyncSession, entity_id: str, body: ActorLibraryUpdate) -> dict:
    """双方按标识顺序加锁，允许直接入库或导入关系双向分次更新。锁内核对双方原值，重放仅返回原决定。"""
    from app.models.studio import Actor
    from app.services.studio.person_receipts import claim_person_request

    rows = await db.scalars(select(Actor).where(Actor.id.in_([entity_id, body.target_id]))
                            .order_by(Actor.id).with_for_update().execution_options(populate_existing=True))
    actors = {row.id: row for row in rows}
    source, target = actors.get(entity_id), actors.get(body.target_id)
    if not source or not target or bool(source.project_id) == bool(target.project_id):
        raise HTTPException(409, "请重新核对直接关联演员")
    project, library = (source, target) if source.project_id else (target, source)
    library_action = "update" if source.project_id else "read"
    await require_asset_scope(db, project.project_id, "update")
    await require_asset_scope(db, None, library_action)
    published = project.library_copy_id == library.id and (
        library.origin, library.source_kind, library.source_id) == ("project", "actor", project.id)
    imported = (project.origin, project.source_kind, project.source_id) == ("library", "actor", library.id)
    if not (published or imported) or any(
            needs_detail_confirmation(actor.origin, actor.details_editable) for actor in (source, target)):
        raise HTTPException(409, "请重新核对直接关联及演员资料")
    _, replay = await claim_person_request(
        db, str(body.request_id), "actor-library-update", source.id, body.model_dump(mode="json", exclude_unset=True),
    )
    appended_ids = {}
    if not replay:
        for actor, expected in ((source, body.expected_source), (target, body.expected_target)):
            if any(getattr(actor, key) != value for key, value in expected.model_dump(exclude_unset=True).items()):
                raise HTTPException(409, "演员资料已变化，请重新核对")
        if target.origin == "created" and {"style", "visual_style"}.intersection(body.clear):
            raise HTTPException(422, "设定创建对象需要保留风格")
        changes = body.values.model_dump(exclude_unset=True)
        empty = {"tags": [], "supplementary_info": ""}
        changes.update({key: empty.get(key) for key in body.clear})
        if any(getattr(target, key) == value for key, value in changes.items()):
            raise HTTPException(409, "请仅提交有变化的字段")
        async with AsyncExitStack() as cleanup:
            if body.append_images:
                appended_ids = await _append_photos(db, source, target, body, cleanup)
            elif body.display_choices:
                await _update_display_choices(db, target, body.display_choices)
            await verify_actor_member(db)
            await require_asset_scope(db, project.project_id, "update")
            await require_asset_scope(db, None, library_action)
            for key, value in changes.items():
                setattr(target, key, value)
            await flush_resource(db)
            cleanup.pop_all()
    return {"request_id": str(body.request_id), "target_id": target.id, "appended_ids": appended_ids}


async def _append_photos(db, source, target, body, cleanup):
    """仅在双方锁内按预览追加，保留全部目标成员。"""
    from app.services.studio.entity_images import maintain_primary_image, maintain_view_defaults, require_image_writable
    from app.services.studio.image_sources import source_images, check_reviewed_images, copy_images

    require_image_writable("actor")
    spec = entity_spec("actor")
    # 未出现在预览中的其他视角补图不会改变本轮补缺。主图和已核对的成员仍需逐一匹配。
    retained = {row.id for row in body.retained_images}
    angles = {row.view_angle for row in body.append_images}
    current = await source_images(db, spec, target.id)
    check_reviewed_images(
        [row for row in current if row.id in retained or row.is_primary or row.view_angle in angles],
        body.retained_images,
    )
    selected = check_reviewed_images(await source_images(db, spec, source.id), body.append_images, partial=True)
    try:
        appended = await copy_images(db, source_rows=selected, target_spec=spec, target_id=target.id,
                                     project_id=target.project_id, actor_source=source, cleanup=cleanup, append=True)
    except StorageFailure as exc:
        raise HTTPException(503, "图片复制中断，请重新核对原图") from exc

    # 先核对用户看到的旧位置，最后仅为没有明确选择的位置补缺。
    if body.display_choices:
        await _update_display_choices(db, target, body.display_choices, appended)
        await db.flush()
    await maintain_primary_image(db, spec, target.id)
    await maintain_view_defaults(db, spec, target.id, angles={row.view_angle for row in selected})
    return {str(source_id): member.id for source_id, member in appended.items()}


async def _update_display_choices(db, target, choices, appended=None):
    """在目标演员锁内仅核对并更改指定位置。文件摘要不参与成员匹配。"""
    from app.services.studio.entity_images import checked_asset_file_id, require_image_writable
    from app.services.studio.image_sources import source_images

    require_image_writable("actor")
    rows = await source_images(db, entity_spec("actor"), target.id)
    members = {row.id: row for row in rows}
    for choice in choices:
        if choice.appended:
            # 来源快照已由请求校验及锁内重读核实，只接受本次生成的对应副本。
            selected = (appended or {}).get(choice.id)
        else:
            selected = members.get(choice.id)
            if selected and (selected.file_id, selected.view_angle) != (choice.file_id, choice.view_angle):
                selected = None
        if not selected:
            raise HTTPException(409, "档案照已变化，请重新核对")
        primary = choice.position == "primary"
        field = "is_primary" if primary else "is_view_default"
        current = [row.id for row in rows if getattr(row, field) and (primary or row.view_angle == choice.view_angle)]
        if choice.id == choice.previous_id or current != ([choice.previous_id] if choice.previous_id else []):
            raise HTTPException(409, "档案照选择已变化，请重新核对")
        await checked_asset_file_id(db, "actor", target.project_id, selected.file_id)
        if current:
            setattr(members[current[0]], field, False)
        setattr(selected, field, True)
