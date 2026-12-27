"""档案与定妆补图只向原目标交付。目标失效时保留归档供核实。"""

from uuid import UUID, uuid5

from fastapi import HTTPException

from app.core.contracts.storage import StorageFailure
from app.core.integrations.media_provider import ProviderDataError
from app.models.task import Task, TaskOutput
from app.schemas.task import TaskOutputRead
from app.models.studio import Actor
from app.models.studio_asset_images import ActorImage
from app.services.studio.entity_images import append_archived_portrait


def portrait_request_id(task_id, ordinal):
    """每个原任务输出固定一个人物追加回执，重放或接管不能另分配。"""
    return uuid5(UUID(task_id), f"portrait:{ordinal}")


async def original_actor(db, task, *, lock=False):
    """接收对象来自统一任务，禁止按角色当前人选、姓名或页面重定向。"""
    if origin := task.input_snapshot.get("archive_source"):
        # 取回发生在原生成之后，演员有效期仍以最初提交为准。
        task = await db.get(Task, origin)
        if not task:
            return None
    if task.target_removed or task.target_id != (task.input_snapshot.get("candidate_actor") or {}).get("id"):
        return None
    actor = await db.get(Actor, task.target_id, with_for_update=lock, populate_existing=True)
    if not actor or actor.id != task.target_id or actor.project_id != task.project_id or actor.created_at > task.created_at:
        return None
    return actor


async def portrait_input_available(db, task):
    """外发前重新核对局改成员，原件仍可读取也不得改用其他成员。"""
    actor = await original_actor(db, task)
    if actor is None:
        return False
    return await _edit_member_available(db, task, actor, lock=False)


async def _edit_member_available(db, task, actor, *, lock):
    """局改必须仍对应原成员、文件和角度，切换主图及默认项不影响交付。"""
    source = task.input_snapshot["candidate_view"].get("edit_source")
    if not source:
        return True
    photo = await db.get(ActorImage, source["image_id"], populate_existing=True, with_for_update=lock)
    return (photo is not None and photo.actor_id == actor.id
            and photo.file_id == source["file_id"] and photo.view_angle == source["view_angle"])


async def publish_portrait(db, task, output):
    """终态事务已锁定任务并复验存储版本。只追加此次输出，不改其他成员。"""
    if output.delivery_status is not None:
        return
    actor = await original_actor(db, task, lock=True)
    if actor is None:
        output.delivery_status = "conflicted"
        output.delivery_reason = "portrait_target_unavailable"
        return
    if not await _edit_member_available(db, task, actor, lock=True):
        output.delivery_status = "conflicted"
        output.delivery_reason = "portrait_source_unavailable"
        return
    try:
        async with db.begin_nested():
            await append_archived_portrait(
                db, actor, output.file_id, task.input_snapshot["candidate_view"]["angle"],
                portrait_request_id(task.id, output.ordinal),
            )
    except HTTPException as error:
        if error.status_code not in (403, 404, 409, 410, 422):
            raise
        output.delivery_status = "conflicted"
        output.delivery_reason = "portrait_delivery_unavailable"
        return
    output.delivery_status = "published"
    output.delivery_reason = "actor_portrait"


async def portrait_delivery_basis(db, task_id, *, lock, look):
    """核对原任务归属和本次操作权。补交不重启任务，也不会读取后来编辑的生成参数。"""
    from app.services.task_service import require_task_access
    from app.services.task_visibility import TaskRead, task_read

    task = await db.get(Task, task_id, with_for_update=lock, populate_existing=True)
    kinds = {"character_look_image_slot"} if look else {"actor_portrait", "actor_image_slot"}
    if (not task or task.id != task_id or task.target_type not in kinds
            or await task_read(db, task_id) != TaskRead.PRIVATE):
        raise HTTPException(404, "找不到对应的补图任务")
    if look and (task.input_snapshot["target_parent_id"], task.target_id) != look[:2]:
        raise HTTPException(404, "找不到对应的定妆照任务")
    await require_task_access(db, task.project_id, task_id=task_id)
    if task.target_type == "actor_image_slot":
        from app.services.studio.asset_access import require_portrait_access
        await require_portrait_access(db, task.project_id)
        operation = task.input_snapshot.get("operation_input") or {}
        if task.kind != "image_generation" or operation.get("count") != 1 or operation.get("save_as_candidate"):
            raise HTTPException(409, "没有可补交的归档图片")
    if task.status not in {"succeeded", "failed"} or task.cancel_requested_at:
        raise HTTPException(409, "当前任务不能恢复交付")
    output = await db.get(TaskOutput, (task_id, 0), with_for_update=lock, populate_existing=True)
    if not output or output.delivery_status == "skipped" or (look and output.file_id != look[2]):
        raise HTTPException(409, "没有可补交的归档图片")
    return task, output


async def recover_portrait(db, task_id: str, *, look: tuple[str, str, str] | None = None) -> TaskOutputRead:
    """先在无写锁时检查原件，持有任务锁后再核权和发布。同一输出只允许成功一次。"""
    from app.services.generation.media_execution import load_media_inputs, prepare_portrait_delivery
    from app.services.studio.appearance_receipts import archive_basis

    async with db.access.session() as reader:
        await portrait_delivery_basis(reader, task_id, lock=False, look=look)
    try:
        publish = await prepare_portrait_delivery(db.access, task_id)
        task, output = await portrait_delivery_basis(db, task_id, lock=True, look=look)
        if task.input_snapshot.get("archive_source"):
            await archive_basis(db, task)
        await load_media_inputs(db, task)
        if output.delivery_status != "published":
            previous = output.delivery_reason or "unfinished"
            output.delivery_status = None
            # 发布会按存储版本加锁重读输出。失败时随事务回滚到原冲突记录。
            await db.flush()
            await publish(db, task)
            if output.delivery_status != "published":
                raise HTTPException(409, "原目标或参考图不可用，请重新核对")
            output.delivery_reason = f"recovered:{previous}"
    except (ProviderDataError, StorageFailure) as error:
        raise HTTPException(409, "原目标、参考图或归档图片不可用，请重新核对") from error
    return TaskOutputRead(ordinal=output.ordinal, file_id=output.file_id, media_type="image",
                          delivery_status=output.delivery_status, delivery_reason=output.delivery_reason)
