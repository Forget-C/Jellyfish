"""Submit one user's conflict choices, preserving each original execution receipt."""

from fastapi import HTTPException

from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.schemas.canvas_assistant import CanvasAssistantConflictRetry, CanvasAssistantExchange, CanvasAssistantMessage
from app.schemas.canvas_assistant_edit import (
    CanvasAssistantConfirmationIssue, CanvasAssistantProposal, CanvasAssistantProposalDecision,
    CanvasAssistantProposalResult,
)
from app.schemas.canvas_assistant_structure import ConnectCardsTarget
from app.services.approval import ApprovalError, ApprovalService
from app.services.generation_canvas.assistant_events import publish_events
from app.services.generation_canvas.assistant_versioned_approval import (
    _http_error, _keep_current, _locked_turn, _resume_confirmation_revisions, _revision_slot_occupied,
    canvas_operator_access, close_pending_conflict_version, confirmation_action_key, confirmation_card_ids, confirmation_outcome,
    confirmation_write_result,
    conflict_group_snapshot,
    conflict_retry_basis, conflict_retry_versions, decide_canvas_assistant_proposal, displayed_conflicts, preview_conflict_group,
    preview_original_conflict, publish_conflict_preview, record_abandoned_conflict, record_confirmation_outcomes, record_confirmation_submission,
    record_satisfied_conflict,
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


async def _repreview_conflict_choice(db, project_id, canvas_id, choice, request_id):
    canvas, session, _ = await _locked_turn(db, project_id, canvas_id, choice.source_id)
    if session.pending_request:
        raise HTTPException(409, '画布或对话已变化，请重新读取后预演。')
    reference = CanvasAssistantConflictRetry(source_id=choice.source_id, group_id=choice.group_id,
                                             decision_id=choice.decision_id)
    source, group, _ = await conflict_retry_basis(db, canvas_id, reference, allow_existing=True)
    retries = await conflict_retry_versions(db, source, reference)
    prior = retries[0] if retries else None
    original = None
    if prior:
        approval_id = (prior.approval_requests or {}).get('edit')
        access = canvas_operator_access(canvas_id)
        status = await ApprovalService(db).read(access, approval_id) if approval_id else None
        if len(retries) != 1 or not status or not status.active or status.group_states.get(group.id) != 'pending':
            raise HTTPException(409, '这项写入冲突已不可用，请核对最新对话。')
        presented = CanvasAssistantProposal.model_validate(prior.proposal)
        pending_group = next((item for item in presented.groups or () if item.id == group.id), None)
        if pending_group is None:
            raise HTTPException(409, '这项写入冲突已不可用，请核对最新对话。')
        group = _repreview_pending_group(group, pending_group)
        original = await conflict_group_snapshot(db, prior, group.id)

    failure = None
    try:
        preview = (await preview_conflict_group(db, project_id, canvas_id, group, original=original) if prior
                   else await preview_original_conflict(db, project_id, canvas_id, source, group))
    except HTTPException as error:
        preview = None
        failure = error.detail if isinstance(error.detail, str) else '暂时无法处理该组写入冲突'
    if prior and preview is not None and _matches_preview_basis(preview.plan.groups[0], original):
        return CanvasAssistantExchange.model_validate(prior), None
    if prior and not await close_pending_conflict_version(db, session, prior, group.id, decision_key='repreview:' + request_id):
        raise HTTPException(409, '这项写入冲突已不可用，请核对最新对话。')
    if failure:
        return None, failure
    if preview is None:
        record_satisfied_conflict(db, session, source, reference)
        return None, None
    if await db.get(CanvasAssistantTurn, (canvas_id, request_id)):
        raise HTTPException(409, '原确认批次的选择已变化')
    command = CanvasAssistantMessage(request_id=request_id, text='重新预演', conflict_retry=reference,
                                     context={'scope': 'canvas', 'revision': canvas.revision, 'draft': canvas.document})
    version = await publish_conflict_preview(db, project_id, session, source, command, preview, confirmation_child=True)
    return version, None


async def _abandon_conflict_choice(db, project_id, canvas_id, choice, request_id):
    _, session, _ = await _locked_turn(db, project_id, canvas_id, choice.source_id)
    reference = CanvasAssistantConflictRetry(source_id=choice.source_id, group_id=choice.group_id,
                                             decision_id=choice.decision_id)
    source, group, _ = await conflict_retry_basis(db, canvas_id, reference, allow_existing=True)
    access = canvas_operator_access(canvas_id)
    shown = set(choice.pending_version_ids)
    pending = []
    service = ApprovalService(db)
    for version in await conflict_retry_versions(db, source, reference):
        approval_id = (version.approval_requests or {}).get('edit')
        status = await service.read(access, approval_id) if approval_id else None
        state = status.group_states.get(group.id) if status else None
        if state == 'approved':
            if version.request_id in shown:
                return False
            raise HTTPException(409, '待审批版本已变化，请重新核对放弃范围。')
        if state == 'rejected' or (status and not status.active):
            continue
        if state != 'pending':
            raise HTTPException(409, '无法关闭该组的待审批版本，请核对最新对话。')
        pending.append(version)

    if {version.request_id for version in pending} != shown:
        raise HTTPException(409, '待审批版本已变化，请重新核对放弃范围。')
    for version in pending:
        key = confirmation_action_key(version.request_id, request_id, 'abandon')
        if not await close_pending_conflict_version(db, session, version, group.id, decision_key=key):
            raise HTTPException(409, '无法关闭该组的待审批版本，请核对最新对话。')
    record_abandoned_conflict(db, session, source, reference)
    return True


def _repreview_pending_group(original, pending):
    """Keep revised values and recheck previously satisfied members of the original group."""
    def operation(edit):
        if isinstance(edit.target, ConnectCardsTarget):
            return ('connection', edit.target.connection_id)
        return (edit.card_id, edit.target.model_dump_json())

    replacements = {operation(edit): edit for edit in pending.edits}
    edits = [replacements.pop(operation(edit), edit) for edit in original.edits]
    return pending.model_copy(update={'edits': [*edits, *replacements.values()]})


def _matches_preview_basis(fresh, previous):
    return (fresh.depends_on == previous.depends_on and fresh.differences == previous.differences
            and {guard.path: guard for guard in fresh.source_guards}
            == {guard.path: guard for guard in previous.source_guards})


async def _conflict_groups(db, root, choices):
    groups = {}
    for choice in choices:
        source = await db.get(CanvasAssistantTurn, (root.canvas_id, choice.source_id))
        if not source or not source.proposal or not await _belongs_to_proposal(db, source, root.request_id):
            raise HTTPException(422, '请选择此提案所见的写入冲突')
        proposal = CanvasAssistantProposal.model_validate(source.proposal)
        group = next((item for item in proposal.groups or () if item.id == choice.group_id), None)
        fields = displayed_conflicts(source, choice.group_id, choice.decision_id) if choice.card_id else ()
        if not group or (choice.card_id and (not fields or choice.card_id not in confirmation_card_ids(group, fields))):
            raise HTTPException(422, '请选择此改动组所见的卡片')
        groups[_conflict_identity(choice)] = group
    return groups


async def decide_conflict_confirmation(db, project_id, canvas_id, source_id, body):
    """Persist the submission once, then finish independent conflict choices separately."""
    choices = body.conflict_choices or ()
    preview_all = body.action == 'repreview_conflicts'
    if (not choices or not body.decision_id or not body.confirmation_text or body.approval_mode != 'manual'
            or body.approve_layout or body.review_card_id or body.group_ids or body.confirmation_choices is not None
            or body.confirmation_version_choices is not None or (preview_all and any(choice.action != 'repreview' for choice in choices))
            or len({_conflict_identity(choice) for choice in choices}) != len(choices)):
        raise HTTPException(422, '请提交本轮明确核对的写入冲突')
    if any((choice.action == 'revise') != bool(choice.card_id and choice.feedback)
           or (choice.action != 'revise' and (choice.card_id or choice.feedback)) for choice in choices):
        raise HTTPException(422, '修订需要所选卡片及修订意见')
    if any((choice.action == 'abandon') != (choice.pending_version_ids is not None) for choice in choices):
        raise HTTPException(422, '请提供放弃时所见的待审批版本')
    canvas, session, root = await _locked_turn(db, project_id, canvas_id, source_id)
    if body.expected_revision > canvas.revision or root.stopped:
        raise HTTPException(409, '这项写入冲突已不可用，请核对最新对话。')
    groups = await _conflict_groups(db, root, choices)
    try:
        submission_id = record_confirmation_submission(db, session, root, batch_id=body.decision_id,
            text=body.confirmation_text, digest=CanvasStore.command_digest(body.model_dump(mode='json')))
    except ApprovalError as error:
        raise _http_error(error) from error
    if any(choice.action in ('repreview', 'revise') for choice in choices):
        message = await db.get(CanvasAssistantTurn, (canvas_id, submission_id))
        message.proposal_receipt = {**message.proposal_receipt, '_conflict_preview_root': source_id}
    await db.commit()

    in_progress = False
    for choice in choices:
        identity = _conflict_identity(choice)
        request_id = confirmation_action_key(source_id, body.decision_id, identity)
        if choice.action in ('repreview', 'abandon'):
            # Serialize the durable result check with revalidation and replacement of the selected group.
            await _locked_turn(db, project_id, canvas_id, source_id)
        message = await db.get(CanvasAssistantTurn, (canvas_id, submission_id), populate_existing=True)
        completed = (message.proposal_receipt or {}).get('_conflict_confirmation_results', {})
        if request_id in completed:
            await db.rollback()
            continue
        reason = None
        version_id = None
        already_satisfied = False
        abandoned = False
        try:
            if choice.action == 'abandon':
                version = None
                abandoned = await _abandon_conflict_choice(db, project_id, canvas_id, choice, request_id)
            elif choice.action == 'repreview':
                version, reason = await _repreview_conflict_choice(db, project_id, canvas_id, choice, request_id)
                already_satisfied = version is None and reason is None
            else:
                version = await resolve_conflict_choice(db, project_id, canvas_id, choice, request_id)
            if version and version.proposal:
                version_id = version.request_id
            elif version and version.question:
                in_progress = True
                await db.commit()
                break
            elif version:
                reason = next((issue.message for issue in version.proposal_issues or ()), '未生成可审批的新差异')
        except (HTTPException, ApprovalError) as error:
            await db.rollback()
            waiting = await db.get(CanvasAssistantSession, canvas_id, populate_existing=True)
            if choice.action in ('repreview', 'revise') and _revision_slot_occupied(waiting):
                in_progress = True
                await db.rollback()
                break
            detail = error.detail if isinstance(error, HTTPException) else str(error)
            reason = detail if isinstance(detail, str) else '暂时无法处理该组写入冲突'

        _, session, _ = await _locked_turn(db, project_id, canvas_id, source_id)
        message = await db.get(CanvasAssistantTurn, (canvas_id, submission_id), populate_existing=True)
        receipt = message.proposal_receipt or {}
        completed = receipt.get('_conflict_confirmation_results', {})
        if request_id not in completed:
            outcome = {'source_id': choice.source_id, 'group_id': choice.group_id, 'decision_id': choice.decision_id,
                       'action': choice.action, 'version_id': version_id, 'reason': reason,
                       'already_satisfied': already_satisfied, 'abandoned': abandoned}
            issues = list(message.confirmation_issues)
            if reason:
                issues.append(CanvasAssistantConfirmationIssue(
                    source_id=choice.source_id, group_id=choice.group_id, decision_id=choice.decision_id,
                    title=groups[identity].title, reason=reason,
                ).model_dump(mode='json'))
            message.proposal_receipt = {**receipt, '_conflict_confirmation_results': {**completed, request_id: outcome},
                                        '_confirmation_issues': issues}
            summary = []
            for item in choices:
                item_group = _conflict_identity(item)
                returned = message.proposal_receipt['_conflict_confirmation_results'].get(
                    confirmation_action_key(source_id, body.decision_id, item_group),
                )
                if returned is None:
                    status, explanation = 'processing', None
                else:
                    explanation = returned['reason']
                    if explanation:
                        status = 'failed'
                    elif returned['version_id']:
                        status = 'pending_confirmation'
                    elif returned['already_satisfied']:
                        status = 'already_satisfied'
                    elif item.action == 'keep_current' or returned['abandoned']:
                        status = 'retained'
                    else:
                        status = 'processing'
                summary.append(confirmation_outcome(item.source_id, groups[item_group], status, explanation))
            record_confirmation_outcomes(db, session, message, summary)
        await db.commit()

    root = await db.get(CanvasAssistantTurn, (canvas_id, source_id), populate_existing=True)
    return CanvasAssistantProposalResult(proposal=CanvasAssistantProposal.model_validate(root.proposal),
                                         canvas=await CanvasStore(db, project_id).read(canvas_id),
                                         confirmation_in_progress=in_progress)


async def approve_conflict_versions(db, project_id, canvas_id, summary_id, body):
    """Submit one explicit set of choices for the versions presented together."""
    choices = body.confirmation_version_choices or ()
    keys = {(choice.source_id, choice.group_id) for choice in choices}
    if (not choices or len(keys) != len(choices) or not body.decision_id or not body.confirmation_text
            or body.approval_mode != 'manual' or body.approve_layout or body.review_card_id or body.group_ids
            or body.confirmation_choices is not None or body.conflict_choices is not None):
        raise HTTPException(422, '请选择此批次所见的重新预演版本')
    await CanvasStore(db, project_id).get(canvas_id)
    summary = await db.get(CanvasAssistantTurn, (canvas_id, summary_id))
    root_id = (summary.proposal_receipt or {}).get('_conflict_preview_root') if summary else None
    if not root_id:
        raise HTTPException(404, '重新预演批次不存在')
    canvas, session, root = await _locked_turn(db, project_id, canvas_id, root_id)
    if body.expected_revision > canvas.revision or root.stopped:
        raise HTTPException(409, '这项写入冲突已不可用，请核对最新对话。')
    summary = await db.get(CanvasAssistantTurn, (canvas_id, summary_id), populate_existing=True)
    if {choice.source_id for choice in choices} - set(summary.conflict_preview_versions):
        raise HTTPException(422, '请选择此批次所见的重新预演版本')
    groups = {}
    for choice in choices:
        child = await db.get(CanvasAssistantTurn, (canvas_id, choice.source_id))
        proposal = CanvasAssistantProposal.model_validate(child.proposal) if child and child.proposal else None
        group = next((item for item in (proposal.groups or ()) if item.id == choice.group_id), None) if proposal else None
        if not group or (choice.action == 'revise' and (not choice.feedback or choice.card_id not in group.review_cards)):
            raise HTTPException(422, '请选择此批次所见的重新预演改动组')
        if choice.action != 'revise' and (choice.card_id or choice.feedback):
            raise HTTPException(422, '修订需要所选卡片及修订意见')
        groups[choice.source_id, choice.group_id] = group

    try:
        submission_id = record_confirmation_submission(db, session, summary, batch_id=body.decision_id,
            text=body.confirmation_text, digest=CanvasStore.command_digest(body.model_dump(mode='json')))
    except ApprovalError as error:
        raise _http_error(error) from error
    await db.commit()

    receipt = None
    applied = []
    conflicts = []
    issues = []
    outcomes = []
    in_progress = False
    for choice in choices:
        group = groups[choice.source_id, choice.group_id]
        child_key = confirmation_action_key(summary_id, body.decision_id, (choice.source_id, choice.group_id))
        command = CanvasAssistantProposalDecision(action='approve' if choice.action == 'revise' else choice.action,
            expected_revision=body.expected_revision, decision_id=child_key, group_ids=[choice.group_id])
        try:
            if choice.action == 'revise':
                failures, busy = await _resume_confirmation_revisions(db, project_id, canvas_id, choice.source_id, command, [choice])
                if failures:
                    raise HTTPException(409, failures[choice.group_id])
                in_progress |= busy
                outcomes.append(confirmation_outcome(
                    choice.source_id, group, 'processing' if busy else 'pending_confirmation',
                ))
                continue
            result = await decide_canvas_assistant_proposal(db, project_id, canvas_id, choice.source_id, command)
            conflicts.extend(result.conflicts)
            status, reason = ('rejected', None) if choice.action == 'reject' else confirmation_write_result(result, choice.group_id)
            if result.receipt and choice.action == 'approve':
                if receipt is None or result.receipt.revision > receipt.revision:
                    receipt = result.receipt
                if status == 'applied':
                    applied.append(f'{choice.source_id}:{choice.group_id}')
            outcomes.append(confirmation_outcome(choice.source_id, group, status, reason))
            await db.rollback()
        except HTTPException as error:
            await db.rollback()
            reason = error.detail if isinstance(error.detail, str) else '暂时无法处理该组重新预演改动'
            issues.append(CanvasAssistantConfirmationIssue(
                source_id=choice.source_id, group_id=choice.group_id, title=group.title, reason=reason,
            ).model_dump(mode='json'))
            outcomes.append(confirmation_outcome(choice.source_id, group, 'failed', reason))

    _, session, root = await _locked_turn(db, project_id, canvas_id, root_id)
    message = await db.get(CanvasAssistantTurn, (canvas_id, submission_id), populate_existing=True)
    if issues != message.confirmation_issues:
        message.proposal_receipt = {**message.proposal_receipt, '_confirmation_issues': issues}
    record_confirmation_outcomes(db, session, message, outcomes)
    proposal = CanvasAssistantProposal.model_validate(root.proposal)
    reopened = await CanvasStore(db, project_id).read(canvas_id)
    await db.commit()
    return CanvasAssistantProposalResult(proposal=proposal, canvas=reopened, receipt=receipt,
                                         conflicts=conflicts, confirmation_applied_groups=applied,
                                         confirmation_in_progress=in_progress)
