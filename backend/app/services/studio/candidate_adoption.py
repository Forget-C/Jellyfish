"""把一组明确选中的已归档输出作为档案照追加到原范围的演员。"""
from uuid import uuid5

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.task import TERMINAL_TASK_STATUSES
from app.models.studio import Actor, ActorImage
from app.models.task import Task, TaskOutput
from app.schemas.studio.image_sources import CandidateAdoption
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.entity_images import create_entity_image
from app.services.studio.person_receipts import claim_person_request
from app.services.task_visibility import PORTRAIT_SLOTS, TARGET_COLUMNS, TaskRead, task_reads


async def adopt_candidate_photos(db, actor_id: str, request: CandidateAdoption):
    """锁定演员后复用逐图追加规则。整组和各成员的回执与正式写入一起提交。"""
    actor = await db.scalar(select(Actor).where(Actor.id == actor_id).with_for_update())
    if actor is None or actor.id != actor_id or actor.project_id != request.project_id:
        raise HTTPException(404, "请重新选择当前范围的演员")
    await require_asset_scope(db, actor.project_id, "update")
    # 相册更新与原任务读取分别核权。用真实编号构建索引，避免排序规则把大小写变体视作原任务。
    rows = (await db.execute(select(*TARGET_COLUMNS, Task.status, TaskOutput.ordinal, TaskOutput.file_id)
        .join(TaskOutput, TaskOutput.task_id == Task.id)
        .where(Task.id.in_({photo.task_id for photo in request.images})))).all()
    reads = await task_reads(db, rows)
    outputs = {(row.id, row.ordinal): row for row in rows
               if reads.get(row.id) == TaskRead.PRIVATE and _adoptable(db, row, actor)}
    _, replay = await claim_person_request(db, str(request.request_id), "candidate-photos", actor.id, request.model_dump(mode="json"))
    members = []
    for position, photo in enumerate(request.images, 1):
        source = outputs.get((photo.task_id, photo.ordinal))
        if not source or source.file_id != photo.file_id:
            raise HTTPException(409, f"档案照 {position} 的候选结果不可用，请重新核对")
        if not replay and source.target_type in PORTRAIT_SLOTS | {"actor_portrait"} and await db.scalar(select(ActorImage.id).where(
                ActorImage.actor_id == actor.id, ActorImage.file_id == photo.file_id).limit(1)):
            raise HTTPException(409, "该演员已有此档案照，请重新核对")
        try:
            members.append(await create_entity_image(db, entity_type="actor", entity_id=actor.id, body={
                "file_id": photo.file_id, "view_angle": photo.view_angle,
                "request_id": uuid5(request.request_id, f"candidate-photo:{position}"),
            }))
        except HTTPException as exc:
            raise HTTPException(exc.status_code, f"档案照 {position} 无法采用，本次未补入。{exc.detail}") from exc
    return members


def _adoptable(db, row, actor):
    """改投是另一位演员的新采用，不代替原任务补交，也不能跨项目或库。"""
    if row.project_id != actor.project_id:
        return False
    if row.target_type in PORTRAIT_SLOTS:
        # 同范围旧任务可明确采用为新档案照，补入原演员须走原槽位交付。
        return row.status in TERMINAL_TASK_STATUSES and (
            row.target_type == "character_image_slot" or row.target_parent_id != actor.id
        )
    if row.target_type == "actor_portrait":
        return row.status in TERMINAL_TASK_STATUSES and row.target_id != actor.id
    target = "appearance_candidate" if actor.project_id else "library_appearance_candidate"
    return row.target_type == target and row.target_id == (actor.project_id or db.access.principal.membership.tenant_id)
