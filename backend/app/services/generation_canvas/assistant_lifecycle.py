"""Assistant records that share the canvas deletion transaction."""

from collections.abc import Sequence

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.approval import ApprovalDecision, ApprovalSubject
from app.models.canvas_assistant import CanvasAssistantGeneration, CanvasAssistantPreview, CanvasAssistantSession, CanvasAssistantTurn
from app.models.canvas_edit_approval import CanvasEditApprovalExecution, CanvasEditApprovalSnapshot
from app.models.canvas_generation_approval import CanvasGenerationApproval
from app.services.chat.conversation import require_conversation_generation
from app.services.generation_canvas.assistant_checkpoint import assistant_lease_now
from app.services.generation_canvas.errors import diagnostic


async def require_canvas_conversation(db: AsyncSession, canvas_id: str, generation: int) -> None:
    """Validate an assistant command after its service has locked the owning canvas."""
    current = await db.scalar(select(CanvasAssistantSession.conversation_generation).where(
        CanvasAssistantSession.canvas_id == canvas_id))
    require_conversation_generation(current or 0, generation)


async def require_assistant_idle(db: AsyncSession, canvas_id: str, *, action: str = 'delete') -> None:
    """Check active assistant work while the caller holds the canvas lock."""
    lease = await db.scalar(select(CanvasAssistantSession.pending_until).where(
        CanvasAssistantSession.canvas_id == canvas_id,
    ).with_for_update())
    if lease and lease > assistant_lease_now():
        raise diagnostic('CANVAS_ASSISTANT_REPLY_ACTIVE', '画布助手仍在回复，请先停止回复或等待结束',
                         {'canvas_id': canvas_id}, status=409, blocks=[action])
    receipts = select(func.count()).select_from(CanvasEditApprovalExecution).where(
        CanvasEditApprovalExecution.decision_id == ApprovalDecision.id,
    ).scalar_subquery()
    approved_edits = await db.execute(select(ApprovalDecision.group_ids, receipts)
        .join(CanvasEditApprovalSnapshot, CanvasEditApprovalSnapshot.request_id == ApprovalDecision.request_id)
        .where(CanvasEditApprovalSnapshot.canvas_id == canvas_id,
               CanvasEditApprovalSnapshot.next_scan_at.is_not(None), ApprovalDecision.action == 'approve'))
    if any(received < len(groups) for groups, received in approved_edits):
        raise diagnostic('CANVAS_APPROVED_EDIT_PENDING', '画布仍有已批准的修改待执行，请等待处理结束',
                         {'canvas_id': canvas_id}, status=409, blocks=[action])
    queued_variants = select(CanvasAssistantGeneration.source_id).where(
        CanvasAssistantGeneration.canvas_id == canvas_id, CanvasAssistantGeneration.state == 'queued',
    ).limit(1)
    approved_generation = (select(CanvasGenerationApproval.request_id)
        .join(ApprovalDecision, ApprovalDecision.request_id == CanvasGenerationApproval.request_id)
        .where(CanvasGenerationApproval.canvas_id == canvas_id, CanvasGenerationApproval.state == 'pending',
               CanvasGenerationApproval.next_scan_at.is_not(None), ApprovalDecision.action == 'approve').limit(1))
    if await db.scalar(queued_variants) or await db.scalar(approved_generation):
        raise diagnostic('CANVAS_APPROVED_GENERATION_PENDING', '画布仍有已批准的生成版本待处理，请等待处理结束',
                         {'canvas_id': canvas_id}, status=409, blocks=[action])
    # A signed automatic layout can still be proposed if projection was interrupted.
    signed = select(ApprovalDecision.id).where(
        ApprovalDecision.request_id == CanvasAssistantTurn.approval_requests['layout'].as_string(),
        ApprovalDecision.action == 'approve',
    ).exists()
    state = CanvasAssistantTurn.layout['state'].as_string()
    approved_layout = await db.scalar(select(CanvasAssistantTurn.request_id).where(
        CanvasAssistantTurn.canvas_id == canvas_id,
        state.in_(('waiting', 'executing')) | ((state == 'proposed') & signed)).limit(1))
    if approved_layout:
        raise diagnostic('CANVAS_APPROVED_EDIT_PENDING', '画布仍有已批准的布局待执行，请等待处理结束',
                         {'canvas_id': canvas_id}, status=409, blocks=[action])


async def delete_assistant_previews(db: AsyncSession, project_id: str | None, canvas_ids: Sequence[str]) -> None:
    """Delete previews for saved canvases only, including their original draft previews."""
    if canvas_ids:
        await db.execute(delete(CanvasAssistantPreview).where(
            CanvasAssistantPreview.project_id == project_id, CanvasAssistantPreview.canvas_id.in_(canvas_ids),
        ))


async def clear_removed_canvas_assistant_records(db: AsyncSession, project_id: str | None,
                                                 canvas_ids: Sequence[str]) -> None:
    """Clear previews and retire pending approvals, retaining decisions and business receipts."""
    if not canvas_ids:
        return
    await delete_assistant_previews(db, project_id, canvas_ids)
    await db.execute(update(ApprovalSubject).where(
        ApprovalSubject.scope_kind == 'canvas', ApprovalSubject.scope_id.in_(canvas_ids),
        ApprovalSubject.active_request_id.is_not(None),
    ).values(active_request_id=None))
