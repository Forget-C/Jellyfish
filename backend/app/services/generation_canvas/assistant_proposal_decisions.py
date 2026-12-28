"""Dispatch assistant proposal decisions to their batch or version executor."""

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app import tool_tracing
from app.schemas.canvas_assistant_edit import CanvasAssistantProposalDecision, CanvasAssistantProposalResult
from app.services.generation_canvas.assistant_conflict_confirmation import approve_conflict_versions, decide_conflict_confirmation
from app.services.generation_canvas.assistant_lifecycle import require_canvas_conversation
from app.services.generation_canvas.assistant_versioned_approval import decide_confirmation_choices, decide_proposal_version
from app.services.generation_canvas.store import CanvasStore


async def decide_canvas_assistant_proposal(
    db: AsyncSession, project_id: str | None, canvas_id: str, source_id: str, body: CanvasAssistantProposalDecision,
    *, conversation_generation: int,
) -> CanvasAssistantProposalResult:
    """Route each command to the executor that owns its scope and transaction."""
    await CanvasStore(db, project_id).get(canvas_id, lock=True)
    await require_canvas_conversation(db, canvas_id, conversation_generation)
    if body.action == 'approve_conflict_versions':
        return await approve_conflict_versions(db, project_id, canvas_id, source_id, body)
    if body.action in ('resolve_conflicts', 'repreview_conflicts'):
        return await decide_conflict_confirmation(db, project_id, canvas_id, source_id, body)
    if body.conflict_choices is not None or body.confirmation_version_choices is not None:
        raise HTTPException(422, '写入冲突需要独立提交确认批次')
    if body.confirmation_choices is not None:
        return await decide_confirmation_choices(db, project_id, canvas_id, source_id, body)
    with tool_tracing.approval_call(source_id, body.approval_mode == "automatic"):
        return await decide_proposal_version(db, project_id, canvas_id, source_id, body,
                                             conversation_generation=conversation_generation)
