"""业务槽位受理图片任务，并重放同一提交身份。"""

from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.generation import GenerationCommand, GenerationTargetKind, ImageGenerationOperationInput
from app.core.contracts.media import ImageMediaInput
from app.core.contracts.task import TaskStatus
from app.models.task import Task
from app.services.task_service import require_task_access, require_task_initiator
from app.schemas.task import TaskCreatedRead
from app.services.generation.gate import GenerationEntityGate
from app.services.generation.submission import GenerationSubmitter


async def submit_asset_image_task(
    db: AsyncSession, command: GenerationCommand, request_id: str | None,
) -> TaskCreatedRead:
    """按路径校验新槽位，携带相同身份和参数时返回原任务。"""
    body, target = command.request, command.target
    if not isinstance(body.operation_input, ImageGenerationOperationInput):
        raise HTTPException(422, detail="operation_input_invalid")
    if body.media is not None and not isinstance(body.media, ImageMediaInput):
        raise HTTPException(422, detail="media_role_invalid")
    if target.kind is not GenerationTargetKind.asset_image_slot:
        raise ValueError("asset image tasks require an asset slot")

    gate = GenerationEntityGate()
    receipt = None
    if request_id is not None:
        if not await gate.lock_asset_slot(db, slot_id=target.slot_id, entity_id=target.entity_id, asset_type=target.asset_type):
            raise HTTPException(404, detail="target_not_found")
        digest = sha256(json.dumps(body.model_dump(mode="json"), sort_keys=True).encode()).hexdigest()
        existing = await db.scalar(select(Task).where(
            Task.kind == command.operation.value, Task.target_type == f"{target.asset_type}_image_slot",
            Task.target_id == target.slot_id, Task.input_snapshot["asset_image_request"]["id"].as_string() == request_id,
        ))
        if existing is not None:
            require_task_initiator(db, existing)
            await require_task_access(db, existing.project_id, task_id=existing.id)
            if existing.input_snapshot["asset_image_request"]["digest"] != digest:
                raise HTTPException(409, detail="task_request_conflict")
            return TaskCreatedRead(task_id=existing.id, status=TaskStatus(existing.status), reused=True)
        receipt = {"id": request_id, "digest": digest}

    accepted = await GenerationSubmitter(entity_gate=gate).submit_async(db, command, receipt=receipt)
    return TaskCreatedRead(task_id=accepted.task_id, status=accepted.status)
