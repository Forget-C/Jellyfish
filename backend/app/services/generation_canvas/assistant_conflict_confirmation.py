"""Submit one user's conflict choices, preserving each original execution receipt."""

from fastapi import HTTPException

from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.schemas.canvas_assistant import CanvasAssistantConflictRetry, CanvasAssistantExchange, CanvasAssistantMessage
from app.schemas.canvas_assistant_edit import (
    CanvasAssistantConfirmationIssue, CanvasAssistantProposal, CanvasAssistantProposalDecision,
    CanvasAssistantProposalResult,
)
from app.services.approval import ApprovalError
from app.services.generation_canvas.assistant_events import publish_events
from app.services.generation_canvas.assistant_versioned_approval import (
    _http_error, _keep_current, _locked_turn, _revision_slot_occupied, confirmation_action_key, record_confirmation_submission,
)
from app.services.generation_canvas.store import CanvasStore


def _conflict_identity(choice):
    return choice.source_id, choice.group_id, choice.decision_id


async def _belongs_to_proposal(db, source, root_id):
    visited = set()
    while source and source.request_id not in visited:
        if source.request_id == root_id:
            return True
        visited.add(source.request_id)
        parent = (source.conflict_retry or {}).get('source_id') or source.revises
        source = await db.get(CanvasAssistantTurn, (source.canvas_id, parent)) if parent else None
    return False


async def resolve_conflict_choice(db, project_id, canvas_id, choice, request_id):
    """Handle one selected group without granting approval to any new differences."""
    from app.services.generation_canvas.assistant import CanvasAssistant

    if choice.action == 'keep_current':
        canvas, session, source = await _locked_turn(db, project_id, canvas_id, choice.source_id)
        await _keep_current(db, session, source, CanvasAssistantProposalDecision(
            action='keep_current', expected_revision=canvas.revision,
            group_ids=[choice.group_id], decision_id=choice.decision_id,
        ))
        return None

    reference = CanvasAssistantConflictRetry(source_id=choice.source_id, group_id=choice.group_id,
                                              decision_id=choice.decision_id, card_id=choice.card_id)
    previous = await db.get(CanvasAssistantTurn, (canvas_id, request_id))
    if previous:
        if not previous.confirmation_child or previous.conflict_retry != reference.model_dump(mode='json'):
            raise HTTPException(409, '原确认批次的选择已变化')
        return CanvasAssistantExchange.model_validate(previous)

    session = await db.get(CanvasAssistantSession, canvas_id, populate_existing=True)
    if _revision_slot_occupied(session):
        raise HTTPException(409, '确认批次正在处理，请稍后重试。')
    pending = (session.pending_request or {}).get('command') if session else None
    if pending and pending.get('request_id') == request_id:
        command = CanvasAssistantMessage.model_validate(pending)
    else:
        current = await CanvasStore(db, project_id).read(canvas_id)
        command = CanvasAssistantMessage(
            request_id=request_id, text=choice.feedback or '重新预演', conflict_retry=reference,
            context={'scope': 'canvas', 'revision': current.revision, 'draft': current.document.model_dump(mode='json')},
        )
    await db.rollback()
    return await CanvasAssistant(db, project_id).send(canvas_id, command, confirmation_child=True, resume_interrupted=True)


async def _conflict_group_titles(db, root, choices):
    titles = {}
    for choice in choices:
        source = await db.get(CanvasAssistantTurn, (root.canvas_id, choice.source_id))
        if not source or not source.proposal or not await _belongs_to_proposal(db, source, root.request_id):
            raise HTTPException(422, '请选择此提案所见的写入冲突')
        proposal = CanvasAssistantProposal.model_validate(source.proposal)
        group = next((item for item in proposal.groups or () if item.id == choice.group_id), None)
        if not group or (choice.card_id and choice.card_id not in group.review_cards):
            raise HTTPException(422, '请选择此改动组所见的卡片')
        titles[_conflict_identity(choice)] = group.title
    return titles


async def decide_conflict_confirmation(db, project_id, canvas_id, source_id, body):
    """Persist the submission once, then finish independent conflict choices separately."""
    choices = body.conflict_choices or ()
    if (not choices or not body.decision_id or not body.confirmation_text or body.approval_mode != 'manual'
            or body.approve_layout or body.review_card_id or body.group_ids or body.confirmation_choices is not None
            or len({_conflict_identity(choice) for choice in choices}) != len(choices)):
        raise HTTPException(422, '请提交本轮明确核对的写入冲突')
    if any((choice.action == 'revise') != bool(choice.card_id and choice.feedback)
           or (choice.action != 'revise' and (choice.card_id or choice.feedback)) for choice in choices):
        raise HTTPException(422, '修订需要所选卡片及修订意见')
    canvas, session, root = await _locked_turn(db, project_id, canvas_id, source_id)
    if body.expected_revision > canvas.revision or root.stopped:
        raise HTTPException(409, '这项写入冲突已不可用，请核对最新对话。')
    titles = await _conflict_group_titles(db, root, choices)
    try:
        submission_id = record_confirmation_submission(db, session, root, batch_id=body.decision_id,
            text=body.confirmation_text, digest=CanvasStore.command_digest(body.model_dump(mode='json')))
    except ApprovalError as error:
        raise _http_error(error) from error
    await db.commit()

    in_progress = False
    for choice in choices:
        identity = _conflict_identity(choice)
        request_id = confirmation_action_key(source_id, body.decision_id, identity)
        message = await db.get(CanvasAssistantTurn, (canvas_id, submission_id), populate_existing=True)
        completed = (message.proposal_receipt or {}).get('_conflict_confirmation_results', {})
        if request_id in completed:
            await db.rollback()
            continue
        reason = None
        version_id = None
        try:
            version = await resolve_conflict_choice(db, project_id, canvas_id, choice, request_id)
            if version and version.proposal:
                version_id = version.request_id
            elif version and version.question:
                in_progress = True
                await db.commit()
                break
            elif version:
                reason = next((issue.message for issue in version.proposal_issues or ()), '未生成可审批的新差异')
        except HTTPException as error:
            await db.rollback()
            waiting = await db.get(CanvasAssistantSession, canvas_id, populate_existing=True)
            if choice.action != 'keep_current' and _revision_slot_occupied(waiting):
                in_progress = True
                await db.rollback()
                break
            reason = error.detail if isinstance(error.detail, str) else '暂时无法处理该组写入冲突'

        _, session, _ = await _locked_turn(db, project_id, canvas_id, source_id)
        message = await db.get(CanvasAssistantTurn, (canvas_id, submission_id), populate_existing=True)
        receipt = message.proposal_receipt or {}
        completed = receipt.get('_conflict_confirmation_results', {})
        if request_id not in completed:
            outcome = {'source_id': choice.source_id, 'group_id': choice.group_id, 'decision_id': choice.decision_id,
                       'action': choice.action, 'version_id': version_id, 'reason': reason}
            issues = list(message.confirmation_issues)
            if reason:
                issues.append(CanvasAssistantConfirmationIssue(
                    source_id=choice.source_id, group_id=choice.group_id, decision_id=choice.decision_id,
                    title=titles[identity], reason=reason,
                ).model_dump(mode='json'))
            message.proposal_receipt = {**receipt, '_conflict_confirmation_results': {**completed, request_id: outcome},
                                        '_confirmation_issues': issues}
            if reason:
                publish_events(db, session, CanvasAssistantExchange.model_validate(message), 'turn.completed')
        await db.commit()

    root = await db.get(CanvasAssistantTurn, (canvas_id, source_id), populate_existing=True)
    return CanvasAssistantProposalResult(proposal=CanvasAssistantProposal.model_validate(root.proposal),
                                         canvas=await CanvasStore(db, project_id).read(canvas_id),
                                         confirmation_in_progress=in_progress)
