"""补图只向冻结的原演员交付。目标失效时保留归档供核实。"""

from uuid import UUID, uuid5

from fastapi import HTTPException

from app.models.task import Task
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
