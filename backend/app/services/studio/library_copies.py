"""项目专属对象的独立入库副本。"""

from uuid import uuid4

from fastapi import HTTPException

from app.services.studio.asset_access import require_asset_scope
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.storage import StorageFailure
from app.schemas.studio.asset_fields import ActorFields
from app.schemas.studio.profile_images import ReviewedProfileImage
from app.services.studio.entity_crud import flush_resource, get_entity
from app.services.studio.entity_specs import entity_spec, normalize_entity_type


async def publish_to_library(
    db: AsyncSession, *, entity_type: str, entity_id: str, name: str | None,
    expected_actor_fields: ActorFields | None = None,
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
    target_type = "actor" if entity_type == "character" else entity_type
    target_spec = entity_spec(target_type)
    if source.library_copy_id:
        return await get_entity(db, entity_type=target_type, entity_id=source.library_copy_id)
    if entity_type == "character" and expected_profile_images is None:
        raise HTTPException(422, "请先核对档案照后再入库")
    copy_name = (name if name is not None else source.name).strip()
    if not copy_name:
        raise HTTPException(422, "副本名称不能为空")
    duplicate = await db.scalar(select(target_spec.model.id).where(
        target_spec.model.project_id.is_(None), target_spec.model.name == copy_name,
    ))
    if duplicate:
        raise HTTPException(409, "资产库中已存在同名对象，请修改副本名称")
    from app.services.studio.image_sources import source_images, copy_images
    fields = {}
    if expected_actor_fields is not None:
        if entity_type != "actor" or expected_profile_images is not None:
            raise HTTPException(422, "仅项目演员支持单独复制外貌说明")
        fields = expected_actor_fields.model_dump(exclude_unset=True)
        if not fields or not all(value and value.strip() for value in fields.values()):
            raise HTTPException(422, "请补充有效的外貌说明或档案照。")
        if any(getattr(source, key) != value for key, value in fields.items()):
            raise HTTPException(409, "演员外貌说明已变化，请重新核对")
    images = [] if fields else await source_images(db, spec, source.id)
    if expected_profile_images is not None:
        if entity_type != "character":
            raise HTTPException(422, "仅角色入库支持核对档案照")
        # 预览顺序不决定主图。父对象锁与图片编辑共用，核对后直接复制同一批成员。
        current = [ReviewedProfileImage.model_validate(row) for row in images]
        if sorted(current, key=lambda row: row.id) != sorted(expected_profile_images, key=lambda row: row.id):
            raise HTTPException(409, "档案照已变化，请重新核对后入库")
    if not images and not fields:
        raise HTTPException(422, "入库前需要至少一张有效图片")
    target = target_spec.model(id=uuid4().hex, name=copy_name, project_id=None,
                               origin="project", source_kind=entity_type, source_id=source.id,
                               details_editable=bool(fields), **fields)
    db.add(target)
    await flush_resource(db)
    try:
        if images:
            await copy_images(db, source_rows=images, target_spec=target_spec, target_id=target.id)
    except StorageFailure as exc:
        raise HTTPException(503, "图片复制中断，请核对原图后重试入库") from exc
    # 复制期间可能失去项目操作资格，最后再回写原对象。
    await require_asset_scope(db, source.project_id, "update")
    await require_asset_scope(db, None, "create")
    source.library_copy_id = target.id
    await db.flush()
    await db.refresh(target)
    return await get_entity(db, entity_type=target_type, entity_id=target.id)
