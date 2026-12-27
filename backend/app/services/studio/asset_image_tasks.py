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
from app.services.task_visibility import TARGET_COLUMNS, TaskRead, task_reads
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
        digest = sha256(json.dumps(body.model_dump(mode="json"), sort_keys=True).encode()).hexdigest()
        if target.asset_type in {"actor", "character"}:
            retired = await _retired_receipt(db, target, request_id, digest)
            if retired:
                return retired
        if not await gate.lock_asset_slot(db, slot_id=target.slot_id, entity_id=target.entity_id, asset_type=target.asset_type):
            raise HTTPException(404, detail="target_not_found")
        existing = await db.scalar(select(Task).where(
            Task.kind == command.operation.value, Task.target_type == f"{target.asset_type}_image_slot",
            Task.target_id == target.slot_id, Task.input_snapshot["asset_image_request"]["id"].as_string() == request_id,
        ))
        if existing is not None:
            require_task_initiator(db, existing)
            await require_task_access(db, existing.project_id, task_id=existing.id)
            if (existing.input_snapshot["asset_image_request"]["digest"] != digest
                    or existing.input_snapshot["asset_image_request"]["id"] != request_id):
                raise HTTPException(409, detail="task_request_conflict")
            return TaskCreatedRead(task_id=existing.id, status=TaskStatus(existing.status), reused=True)
        receipt = {"id": request_id, "digest": digest}

    accepted = await GenerationSubmitter(entity_gate=gate).submit_async(db, command, receipt=receipt)
    return TaskCreatedRead(task_id=accepted.task_id, status=accepted.status)


async def _retired_receipt(db, target, request_id, digest):
    """不依赖现存槽位核实已退出目标，路径和请求身份都要精确匹配。"""
    rows = await db.execute(select(
        *TARGET_COLUMNS, Task.status, Task.input_snapshot["asset_image_request"].label("receipt"),
    ).where(
        Task.target_removed.is_(True), Task.kind == "image_generation",
        Task.target_type == f"{target.asset_type}_image_slot", Task.target_id == target.slot_id,
        Task.input_snapshot["asset_image_request"]["id"].as_string() == request_id,
    ))
    matched = [row for row in rows if row.target_parent_id == target.entity_id and row.receipt.get("id") == request_id]
    if not matched:
        return None
    row = matched[0]
    reads = await task_reads(db, matched, portrait_history=True)
    if len(matched) != 1 or reads.get(row.id) != TaskRead.PRIVATE:
        raise HTTPException(404, detail="target_not_found")
    if row.receipt.get("digest") != digest:
        raise HTTPException(409, detail="task_request_conflict")
    return TaskCreatedRead(task_id=row.id, status=TaskStatus(row.status), reused=True)
