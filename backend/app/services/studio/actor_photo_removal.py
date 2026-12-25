"""持有演员锁时预览和复核单张档案照的移除。"""

import json
from hashlib import sha256

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.task import TERMINAL_TASK_STATUSES
from app.models.studio import Actor, ActorImage
from app.models.task import Task, TaskInput, TaskOutput
from app.schemas.studio.cast_images import ActorPhotoRemoval
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.entity_images import checked_asset_file_id
from app.services.studio.resource_references import require_no_saved_references
from app.services.studio.task_retirement import asset_task_condition, retire_asset_tasks


async def _blockers(db, photo):
    reasons = []
    try:
        await require_no_saved_references(db, {
            "source_kind": "actor", "source_id": photo.actor_id, "source_image_id": photo.id,
        }, label="档案照")
    except HTTPException as error:
        if error.status_code != 409:
            raise
        reasons.append(error.detail)
    active = select(Task.id).where(Task.status.not_in(TERMINAL_TASK_STATUSES)).limit(1)
    target = asset_task_condition("actor", photo.actor_id, photo.id)
    if await db.scalar(active.where(target, Task.target_removed.is_(False))):
        reasons.append("档案照正在处理，请等待任务结束")
    if await active_photo_files(db, [photo.file_id]):
        reasons.append("原件仍被在途任务使用，请等待任务结束")
    return reasons


async def active_photo_files(db, file_ids):
    """核对整档或单张移除涉及的原件，不暴露使用方详情。"""
    if not file_ids:
        return False
    active = select(Task.id).where(Task.status.not_in(TERMINAL_TASK_STATUSES)).limit(1)
    for relation in (TaskInput, TaskOutput):
        if await db.scalar(active.join(relation, relation.task_id == Task.id).where(relation.file_id.in_(file_ids))):
            return True
    return False


async def _scope(db, entity_id, image_id):
    actor = await db.get(Actor, entity_id, with_for_update=True, populate_existing=True)
    if not actor or actor.id != entity_id:
        raise HTTPException(404, "演员不存在")
    await require_asset_scope(db, actor.project_id, "read")
    await require_asset_scope(db, actor.project_id, "update")
    rows = list(await db.scalars(select(ActorImage).where(
        ActorImage.actor_id == entity_id, ActorImage.file_id.is_not(None),
    ).order_by(ActorImage.id).with_for_update().execution_options(populate_existing=True)))
    photo = next((row for row in rows if row.id == image_id), None)
    if not photo:
        raise HTTPException(404, "档案照不存在")
    # 只核对会变化的选择和末图状态，不让无关补图使确认失效。
    first = same = None
    for row in rows:
        if row is photo:
            continue
        if first and (not photo.is_view_default or same):
            break
        if first and row.view_angle != photo.view_angle:
            continue
        try:
            await checked_asset_file_id(db, "actor", actor.project_id, row.file_id)
        except HTTPException as error:
            if error.status_code not in (403, 404, 409, 410, 413, 422):
                raise
            continue
        first = first or row
        if row.view_angle == photo.view_angle:
            same = row
    primary = first if photo.is_primary else None
    default = same if photo.is_view_default else None
    scope = [actor.id, actor.project_id, photo.id, photo.file_id, photo.view_angle, photo.is_primary,
             photo.is_view_default, first is None, [(r.id, r.file_id) if r else None for r in (primary, default)]]
    review = sha256(json.dumps(scope).encode()).hexdigest()
    result = ActorPhotoRemoval(
        review=review, file_id=photo.file_id, view_angle=photo.view_angle, last=first is None,
        primary=photo.is_primary, view_default=photo.is_view_default,
        next_primary=primary.id if primary else None, next_default=default.id if default else None,
        blockers=await _blockers(db, photo),
    )
    return result, photo, primary, default


async def inspect_photo(db, entity_id, image_id):
    """仅披露有权查看的影响范围。"""
    return (await _scope(db, entity_id, image_id))[0]


async def remove_photo(db, entity_id, image_id, review):
    """只解除指定成员，保留原件、其他使用和非相关选择。"""
    result, photo, primary, default = await _scope(db, entity_id, image_id)
    if result.blockers:
        raise HTTPException(409, result.blockers[0])
    if not review or result.review != review:
        raise HTTPException(409, "请重新核对档案照移除范围")
    await retire_asset_tasks(db, "actor", entity_id, image_id)
    await db.delete(photo)
    await db.flush()
    if primary:
        primary.is_primary = True
    if default:
        default.is_view_default = True
    await db.flush()
