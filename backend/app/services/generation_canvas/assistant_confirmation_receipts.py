"""Persist confirmation batch identities and their independent group results."""

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.canvas_assistant import CanvasAssistantTurn
from app.schemas.canvas_assistant import CanvasAssistantExchange
from app.schemas.canvas_assistant_edit import CanvasAssistantConfirmationOutcome, CanvasAssistantProposalDecision
from app.services.approval import ApprovalError, ApprovalService
from app.services.generation_canvas.assistant_lifecycle import require_canvas_conversation
from app.services.generation_canvas.assistant_events import publish_events
from app.services.generation_canvas.store import CanvasStore


def _submission_id(source_id: str, batch_id: str) -> str:
    return 'confirmation:' + CanvasStore.command_digest({'source': source_id, 'batch': batch_id})[:48]


async def read_confirmation_receipt(db: AsyncSession, canvas_id: str, source_id: str,
                                    body: CanvasAssistantProposalDecision, generation: int) -> list[str] | None:
    """按原会话、送审人和提交正文核实，批次已提交与各组已生效分别处理。"""
    await require_canvas_conversation(db, canvas_id, generation)
    source = await db.get(CanvasAssistantTurn, (canvas_id, source_id))
    if not source or source.request_id != source_id or not body.decision_id:
        return None
    request_id = (source.approval_requests or {}).get('edit')
    if not request_id:
        return None
    try:
        await ApprovalService(db).require_initiator(request_id)
    except ApprovalError as error:
        raise HTTPException(403, '只能核实本人的审批') from error
    state = source.proposal_receipt or {}
    digest = state.get('_confirmation_batches', {}).get(body.decision_id)
    if digest:
        if digest != CanvasStore.command_digest(body.model_dump(mode='json')):
            raise HTTPException(409, '原确认批次的选择已变化')
        message = await db.get(CanvasAssistantTurn, (canvas_id, _submission_id(source.request_id, body.decision_id)))
        if not message:
            return None
        return [entry['group_id'] for entry in message.confirmation_outcomes if entry['status'] == 'applied']
    return None


def has_confirmation_submission(source: CanvasAssistantTurn, batch_id: str) -> bool:
    """Identify a recorded submission before checking the current proposal state."""
    return batch_id in (source.proposal_receipt or {}).get('_confirmation_batches', {})


def record_confirmation_submission(db, session, source, body: CanvasAssistantProposalDecision, *, batch_id: str) -> str | None:
    """Bind the batch to its full command and record its transcript message in the caller's transaction."""
    state = source.proposal_receipt or {}
    submissions = state.get('_confirmation_batches', {})
    text = body.confirmation_text
    digest = CanvasStore.command_digest(body.model_dump(mode='json'))
    identity = _submission_id(source.request_id, batch_id)
    if batch_id in submissions:
        if not text or submissions[batch_id] != digest:
            raise ApprovalError('idempotency_conflict', '原确认批次的选择已变化')
        return identity
    if text is None:
        return None
    if batch_id in state.get('_decision_layout', {}):
        raise ApprovalError('idempotency_conflict', '审批决定已用于其他提交')
    source.proposal_receipt = {**state, '_confirmation_batches': {**submissions, batch_id: digest}}
    session.sequence += 1
    message = CanvasAssistantTurn(
        canvas_id=session.canvas_id, request_id=identity, sequence=session.sequence,
        model_id=source.model_id, text=text, reply='', stopped=False,
        proposal_receipt={'_confirmation_submission': True, '_confirmation_source_id': source.request_id},
    )
    db.add(message)
    publish_events(db, session, CanvasAssistantExchange.model_validate(message), 'turn.completed')
    return identity


def confirmation_action_key(source_id, batch_id, action):
    """Give each action a stable, independent identity within the user's submission."""
    return 'choice-' + CanvasStore.command_digest([source_id, batch_id, action])[:52]


def confirmation_outcome(source_id, group, status, reason=None):
    """Use the cards and title from the submitted proposal version."""
    return CanvasAssistantConfirmationOutcome(
        source_id=source_id, group_id=group.id, card_ids=group.review_cards,
        title=group.title, status=status, reason=reason,
    )


def confirmation_write_result(result, group_id):
    """Describe the exact execution receipt, including writes that changed nothing."""
    state, reason = result.execution_result(group_id)
    statuses = {'applied': 'applied', 'no_change': 'already_satisfied',
                'conflict': 'pending_confirmation', 'failed': 'failed', 'blocked': 'failed'}
    return statuses.get(state, 'processing'), reason


def record_confirmation_outcomes(db, session, message, outcomes):
    """Update the result bubble only when the durable group results change."""
    values = [outcome.model_dump(mode='json') for outcome in outcomes]
    if values == message.confirmation_outcomes:
        return
    message.proposal_receipt = {**message.proposal_receipt, '_confirmation_outcomes': values}
    publish_events(db, session, CanvasAssistantExchange.model_validate(message), 'turn.completed')
