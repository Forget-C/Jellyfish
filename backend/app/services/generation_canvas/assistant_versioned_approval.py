"""Sign and execute versioned canvas assistant approvals."""

import re
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app import tool_tracing
from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.schemas.canvas_assistant import CanvasAssistantConflictRetry, CanvasAssistantExchange, CanvasAssistantMessage
from app.schemas.canvas_assistant_edit import (
    CanvasAssistantApprovalAudit, CanvasAssistantConfirmationIssue,
    CanvasAssistantEditGroup, CanvasAssistantIndependentReview, CanvasAssistantProposal,
    CanvasAssistantProposalDecision,
    CanvasAssistantProposalResult,
)
from app.schemas.canvas_assistant_layout import CanvasAssistantLayout
from app.schemas.canvas_edit_intents import CanvasEditIntent
from app.schemas.generation_canvas import CanvasDocument
from app.services.approval import ApprovalAccess, ApprovalError, ApprovalScope, ApprovalService
from app.services.automatic_approval import ApprovalEffect, AutomaticApprovalBasis, AutomaticApprovalService
from app.services.chat.admission import command_digest
from app.services.chat.conversation import require_conversation_generation
from app.services.generation_canvas.approval_tools import (
    CanvasApprovalDecisionTool, CanvasApprovalTools, ConfirmedCanvasApproval, DecideCanvasApproval,
    StagedCanvasApproval, SubmitCanvasApproval,
)
from app.services.generation_canvas.approval_upgrade import expired_approval, require_unexpired_approval
from app.services.generation_canvas.approved_edits import CanvasEditApprovals, execute_assistant_edit_request
from app.services.generation_canvas.assistant_edits import whole_prompt_key
from app.services.generation_canvas.assistant_approval import automatic_approval_allowed
from app.services.generation_canvas.assistant_access import CanvasAgentAccess, reusable_history
from app.services.studio.project_access import require_project
from app.services.generation_canvas.assistant_auto_review import canvas_approval_reviewer
from app.services.generation_canvas.assistant_checkpoint import assistant_lease_now
from app.services.generation_canvas.assistant_confirmation_receipts import (
    confirmation_action_key, confirmation_outcome, confirmation_write_result, has_confirmation_submission,
    record_confirmation_outcomes, record_confirmation_submission,
)
from app.services.generation_canvas.assistant_edit_projection import assistant_edit_result, record_assistant_edit_decision
from app.services.generation_canvas.assistant_events import publish_events
from app.services.generation_canvas.assistant_layout import automatic_layout_allowed, decide_assistant_layout, layout_basis
from app.services.generation_canvas.assistant_skills import planning_request
from app.services.generation_canvas.edits import (
    CanvasEditGroupPreview, CanvasEditPreview, canvas_edit_group_satisfied, project_canvas_edit_group, rebase_canvas_edit_group,
)
from app.services.generation_canvas.errors import CanvasDomainError
from app.services.generation_canvas.planning_tools import CanvasPlanningPreview
from app.services.generation_canvas.store import CanvasStore

_CONSULTATION = re.compile(r'[？?]|如何|怎么|是否|能否|例如|比如|\b(?:how|should|could|example)\b', re.I)
_PLAN_ONLY = re.compile(
    r'只(?:给|看|做|要|展示)(?:一份)?方案|只(?:做)?预演|仅(?:给|做|展示)?(?:方案|预演)|'
    r'(?:不要|不需要|无需|不用|暂不|先不|禁止)(?:直接)?(?:写入|送审|修改画布)|不写入|'
    r'\b(?:plan only|preview only|do not (?:submit|write))\b', re.I,
)


def can_submit_canvas_edit(text: str) -> bool:
    """User requests to plan or consult alone cannot authorize submission."""
    return not (planning_request(text) or _PLAN_ONLY.search(text) or _CONSULTATION.search(text))


def canvas_operator_access(canvas_id: str, *, permissions=frozenset({'read', 'submit', 'decide'}),
                           source='human') -> ApprovalAccess:
    """The existing local canvas operator is bound by the verified canvas host."""
    return ApprovalAccess(scope=ApprovalScope(kind='canvas', id=canvas_id), actor_id='canvas-operator',
                          permissions=permissions, source=source)


async def issue_canvas_edit_approval(
    db: AsyncSession, project_id: str | None, turn: CanvasAssistantTurn, preview, *, revises: CanvasAssistantTurn | None,
) -> None:
    """Issue a server-held preview in the same transaction as the linked visible turn."""
    access = canvas_operator_access(turn.canvas_id, permissions=frozenset({'submit', 'read'}))
    prior = (revises.approval_requests or {}).get('edit') if revises else None
    if revises and not prior:
        raise expired_approval()
    object_id = (await ApprovalService(db).read(access, prior)).object_id if prior else turn.request_id
    tools = CanvasApprovalTools(db, access, project_id, allow_submit=True)
    scope = StagedCanvasApproval(
        preview_id=preview.preview_id, preview=preview.plan, object_id=object_id,
        version=turn.request_id, idempotency_key=turn.request_id, supersedes_request_id=prior,
    )
    tools.stage(scope)
    request = await tools.submit(SubmitCanvasApproval(preview_id=scope.preview_id, version=scope.version))
    turn.approval_requests = {**(turn.approval_requests or {}), 'edit': request.id}


async def withdraw_canvas_edit(db, turn, *, groups=None, decision_key=None):
    """Stop remaining pending groups through the same authoritative decision service."""
    request_id = (turn.approval_requests or {}).get('edit')
    if not request_id:
        return
    access = canvas_operator_access(turn.canvas_id)
    service = ApprovalService(db)
    request = await service.read(access, request_id)
    pending = tuple(group_id for group_id in request.group_ids if request.group_states[group_id] == 'pending'
                    and (groups is None or group_id in groups))
    if request.active and pending:
        return await service.decide(access, request.id, version=request.version, group_ids=pending,
                                    action='reject', idempotency_key=decision_key or f'stop:{turn.request_id}')
    return None


async def close_pending_conflict_version(db, session, turn, group_id, *, decision_key):
    """Close one pending group while the caller holds the canvas and session locks."""
    decision = await withdraw_canvas_edit(db, turn, groups={group_id}, decision_key=decision_key)
    if decision is None:
        return False
    proposal = CanvasAssistantProposal.model_validate(turn.proposal)
    for group in proposal.groups or ():
        if group.id == group_id:
            group.state = 'superseded'
    states = {group.state for group in proposal.groups or ()}
    proposal.state = 'pending' if 'pending' in states else 'applied' if 'applied' in states else 'superseded'
    turn.proposal = proposal.model_dump(mode='json')
    publish_events(db, session, CanvasAssistantExchange.model_validate(turn), 'proposal.superseded',
                   subject='edit', group_ids=[group_id])
    return True


def _effects(group: CanvasEditGroupPreview) -> tuple[ApprovalEffect, ...]:
    changes = set()
    for diff in group.differences:
        path = diff.path
        if path[0] != 'cards':
            changes.add(ApprovalEffect(kind='edit', target_id='canvas:' + '/'.join(path)))
            continue
        card_id = path[1]
        if len(path) == 2 and not diff.after.exists:
            changes.add(ApprovalEffect(kind='delete_card', target_id=card_id))
        elif len(path) > 2 and path[2] == 'input_bindings':
            before = {item['id']: item for item in diff.before.value or ()}
            after = {item['id']: item for item in diff.after.value or ()}
            changes.update(ApprovalEffect(kind='release_binding', target_id=card_id, binding_id=key)
                           for key in before.keys() - after.keys())
            if any(before.get(key) != value for key, value in after.items()):
                changes.add(ApprovalEffect(kind='edit', target_id=card_id))
        else:
            changes.add(ApprovalEffect(kind='edit', target_id=card_id))
    return tuple(sorted(changes, key=lambda effect: (effect.target_id, effect.kind, effect.binding_id or '')))


class _CanvasAutomaticPolicy:
    def __init__(self, guard: CanvasAgentAccess, source_id: str):
        self.guard = guard
        self.project_id, self.canvas_id, self.source_id = guard.project_id, guard.canvas_id, source_id

    async def load_basis(self, db, request, group_id, *, lock):
        store = CanvasStore(db, self.project_id)
        canvas = await store.get(self.canvas_id, lock=lock)
        await ApprovalService(db).require_initiator(request.id)
        if self.project_id:
            await require_project(db, self.project_id, 'update')
        await self.guard.verify()
        session = await db.get(CanvasAssistantSession, self.canvas_id, with_for_update=lock, populate_existing=True)
        turn = await db.get(CanvasAssistantTurn, (self.canvas_id, self.source_id), with_for_update=lock,
                            populate_existing=True)
        layout = request.object_type == 'canvas-layout'
        if (not session or session.approval_mode != 'automatic' or not turn or turn.stopped or turn.instructions
                or turn.canvas_references or not turn.context or turn.context.get('check_issue') or
                (turn.approval_requests or {}).get('layout' if layout else 'edit') != request.id):
            return None
        # 同操作的待答或中断轮持有最新余额，不能从旧提案另发自动复核。
        pending = (session.pending_request or {}).get('execution_progress') or {}
        if pending.get('operation_id') and pending['operation_id'] == (turn.execution_progress or {}).get('operation_id'):
            return None
        history, _, _ = await reusable_history(store, [turn])
        if not history:
            return None
        document = CanvasDocument.model_validate(canvas.document)
        access = canvas_operator_access(self.canvas_id)
        if layout:
            preview = CanvasAssistantLayout.model_validate(turn.layout)
            if (not automatic_layout_allowed(turn, preview) or request.snapshot_ref != layout_basis(preview)
                    or turn.context.get('revision') != canvas.revision
                    or set(preview.before) - {card.id for card in document.cards}):
                return None
            effects = tuple(ApprovalEffect(kind='edit', target_id=key) for key in sorted(preview.before))
            return AutomaticApprovalBasis(
                authority_revision=f'{session.approval_revision}:{canvas.revision}', actor_id=access.actor_id,
                user_request=turn.text, effects=effects, allowed_effects=frozenset(effects),
                evidence={'diff': preview.model_dump(mode='json'), 'authority': 'canvas_layout'},
            )
        if not turn.proposal:
            return None
        plan = await CanvasEditApprovals(db).read_snapshot(access, request.id)
        group = next(item for item in plan.groups if item.id == group_id)
        # Recheck the exact approved operation values and adopted source cards.
        try:
            project_canvas_edit_group(document, group)
        except HTTPException:
            return None
        proposal = CanvasAssistantProposal.model_validate(turn.proposal)
        effects = _effects(group)
        if not effects or not can_submit_canvas_edit(turn.text):
            return None
        if (any(effect.kind != 'edit' for effect in effects)
                or not automatic_approval_allowed(turn.text, turn.context, proposal, document, (group_id,))):
            return None
        return AutomaticApprovalBasis(
            authority_revision=f'{session.approval_revision}:{canvas.revision}', actor_id=access.actor_id,
            user_request=turn.text, effects=effects, allowed_effects=frozenset(effects),
            evidence={'diff': group.model_dump(mode='json'), 'authority': 'canvas_edit',
                      'targets': sorted({effect.target_id for effect in effects})},
        )


async def _require_edit_member(db):
    # 锁等待和跨事务执行均可能跨过撤权，不能沿用入口身份签发或回传画布。
    try:
        await db.access.verify_member()
    except (InvalidMembership, MissingIdentity, UnknownUser) as error:
        raise HTTPException(403, 'Canvas assistant access denied') from error
    except IdentityUnavailable as error:
        raise HTTPException(503, 'Canvas assistant access unavailable') from error


async def _locked_turn(db, project_id, canvas_id, source_id):
    canvas = await CanvasStore(db, project_id).get(canvas_id, lock=True)
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(CanvasAssistantSession).where(CanvasAssistantSession.canvas_id == canvas_id)
                         .values(sequence=CanvasAssistantSession.sequence))
    session = await db.get(CanvasAssistantSession, canvas_id, with_for_update=True, populate_existing=True)
    turn = await db.get(CanvasAssistantTurn, (canvas_id, source_id), with_for_update=True, populate_existing=True)
    if not session or not turn or not turn.proposal:
        raise HTTPException(404, 'Canvas assistant proposal not found')
    await _require_edit_member(db)
    require_unexpired_approval(turn, 'edit')
    if not (turn.approval_requests or {}).get('edit'):
        raise expired_approval()
    try:
        await ApprovalService(db).require_initiator(turn.approval_requests['edit'])
    except ApprovalError as error:
        raise _http_error(error) from error
    return canvas, session, turn


def _http_error(error: ApprovalError):
    status = {'invalid_groups': 422, 'invalid_decision': 422, 'forbidden': 403, 'request_not_found': 404}
    return HTTPException(status.get(error.code, 409), str(error))


async def automatic_decisions(db, sessions, project_id, turn, request, groups, *, registered=None):
    """Review the stored edit or layout without holding the original canvas transaction."""
    canvas_id, source_id, model_id = turn.canvas_id, turn.request_id, turn.model_id
    await db.rollback()
    guard = CanvasAgentAccess(db.access, project_id or None, canvas_id, None, (), ())
    policy = _CanvasAutomaticPolicy(guard, source_id)
    access = canvas_operator_access(canvas_id, source='automatic')

    duplicate_layout = False

    async def validate(current_db, evidence, *, lock=False):
        """每次实际外发前复查本组是否仍待决定，且没有新决定改变审看依据。"""
        nonlocal duplicate_layout
        # 人工拒绝其他组不会改变画布修订。发送前先等画布与轮次锁，再读分组状态和决定。
        basis = await policy.load_basis(current_db, request, evidence.group_id, lock=lock)
        if not basis or basis.evidence != evidence.evidence:
            raise HTTPException(409, '审批依据已变化')
        approvals = ApprovalService(current_db)
        current = await approvals.read(access, request.id)
        if (not current.active or current.version != evidence.version
                or current.group_states.get(evidence.group_id) != 'pending'
                or await approvals.list_decisions(access, request.id) != evidence.previous_decisions):
            raise HTTPException(409, '审批状态已变化')
        if lock and request.object_type == 'canvas-layout':
            # load_basis 已锁定同一轮。另一请求已登记外发时，不能再复核或代它写入转人工。
            current_turn = await current_db.get(CanvasAssistantTurn, (canvas_id, source_id))
            calls = (current_turn.execution_progress or {}).get('requests', {})
            if any(call.get('approval') == request.id and call.get('group') == evidence.group_id
                   for call in calls.values()):
                duplicate_layout = True
                raise HTTPException(409, '此布局已发起复核')
        return basis.authority_revision

    reviewer = canvas_approval_reviewer(sessions, model_id, guard, validate,
                                        registered if registered is not None else set())
    service = AutomaticApprovalService(sessions, policy, reviewer)
    for group in groups:
        tool_tracing.approval_group(group)
    returns = await service.approve(access, request.id, version=request.version, group_ids=groups)
    if duplicate_layout:
        raise HTTPException(409, '此布局已发起复核')
    for result in returns:
        tool_tracing.approval_group(result.group_id, results=result.status)
    # 复核器会把发送失败转为人工确认。失权时不得借这个兜底结果继续写入对话。
    await guard.verify()
    choices = [(result.decision, CanvasAssistantIndependentReview(status='approved', reviewer_model_id=model_id,
                reason=result.reason)) for result in returns if result.decision is not None]
    if choices:
        return choices, None
    first = next((result for result in returns if result.status in ('manual_required', 'unavailable')), None)
    if first:
        return [], CanvasAssistantIndependentReview(status=first.status, reviewer_model_id=model_id, reason=first.reason)
    raise HTTPException(409, 'Automatic approval requires an explicit user request for this change')


def _review_card(turn, request, groups, body):
    """Record one visible card review and return only the newly completed groups."""
    state = turn.proposal_receipt or {}
    reviews = state.get('_card_review_decisions', {})
    requested = list(groups)
    prior = reviews.get(body.decision_id)
    if prior:
        if prior['card_id'] != body.review_card_id or prior['groups'] != requested:
            raise ApprovalError('idempotency_conflict', '逐卡核对的原决定范围已变化')
        return tuple(prior['completed']), False
    proposal = CanvasAssistantProposal.model_validate(turn.proposal)
    selected = [group for group in proposal.groups or [] if group.id in groups]
    if len(selected) != len(groups) or any(body.review_card_id not in group.review_cards for group in selected):
        raise ApprovalError('invalid_groups', '请选择改动组内待核对的卡片')
    if not request.active or any(request.group_states[group.id] != 'pending' for group in selected):
        raise expired_approval()
    completed = []
    changed = False
    for group in selected:
        if body.review_card_id in group.reviewed_cards:
            continue
        changed = True
        group.reviewed_cards.append(body.review_card_id)
        if set(group.review_cards).issubset(group.reviewed_cards):
            completed.append(group.id)
    if changed:
        turn.proposal = proposal.model_dump(mode='json')
        turn.proposal_receipt = {**state, '_card_review_decisions': {
            **reviews, body.decision_id: {'card_id': body.review_card_id, 'groups': requested, 'completed': completed},
        }}
    return tuple(completed), changed


async def conflict_retry_versions(db, turn, reference):
    """Find versions which still occupy this exact original conflict."""
    retries = await db.scalars(select(CanvasAssistantTurn).where(
        CanvasAssistantTurn.canvas_id == turn.canvas_id,
        CanvasAssistantTurn.proposal_receipt['_conflict_retry']['source_id'].as_string() == reference.source_id,
        CanvasAssistantTurn.proposal_receipt['_conflict_retry']['group_id'].as_string() == reference.group_id,
        CanvasAssistantTurn.proposal_receipt['_conflict_retry']['decision_id'].as_string() == reference.decision_id,
    ))
    active = []
    for child in retries:
        outcomes = {entry['outcome'] for entry in child.approval_audit or ()}
        if not child.proposal or child.stopped or outcomes.intersection({'rejected', 'failed', 'blocked'}):
            continue
        if child.proposal.get('state') != 'superseded' or 'conflict' in outcomes:
            active.append(child)
    return active


def displayed_conflicts(source, group_id, decision_id):
    """Return the conflict fields shown for this exact decision and group."""
    return [field for entry in source.approval_audit or () if entry.get('outcome') == 'conflict'
            and entry.get('decision_id') == decision_id and group_id in (entry.get('group_ids') or ())
            for field in entry.get('conflicts') or () if field['group_id'] == group_id]


def confirmation_card_ids(group, conflicts):
    """Keep confirmation scoped to the group's review cards and recorded conflict cards."""
    return {*group.review_cards, *(field['card_id'] for field in conflicts)}


async def conflict_retry_basis(db, canvas_id, reference, *, allow_existing=False):
    """Return the visible conflict's source, proposal group and execution receipt."""
    turn = await db.get(CanvasAssistantTurn, (canvas_id, reference.source_id), populate_existing=True)
    entry = next((item for item in (turn.approval_audit or ()) if item['outcome'] == 'conflict'
                  and item.get('decision_id') == reference.decision_id and item.get('group_ids') == [reference.group_id]
                  and not (item.get('kept_current') or item.get('already_satisfied') or item.get('abandoned'))), None) if turn else None
    if (not entry or not turn.proposal or turn.stopped
            or (not allow_existing and await conflict_retry_versions(db, turn, reference))):
        raise HTTPException(409, '这项写入冲突已不可用，请核对最新对话。')
    approvals = CanvasEditApprovals(db)
    access = canvas_operator_access(canvas_id)
    request_id = (turn.approval_requests or {}).get('edit')
    try:
        receipts = await approvals.read_receipts(access, reference.decision_id)
    except ApprovalError as error:
        raise _http_error(error) from error
    group = next((item for item in turn.proposal.get('groups') or () if item['id'] == reference.group_id), None)
    receipt = next((item for item in receipts if item.request_id == request_id and item.group_id == reference.group_id
                    and item.state == 'conflict'), None)
    if group is None or receipt is None:
        raise HTTPException(409, '这项写入冲突已不可用，请核对最新对话。')
    selected = CanvasAssistantEditGroup.model_validate(group).model_copy(update={'state': 'pending', 'reviewed_cards': []})
    conflicts = displayed_conflicts(turn, reference.group_id, reference.decision_id)
    if reference.card_id and reference.card_id not in confirmation_card_ids(selected, conflicts):
        raise HTTPException(422, '请选择冲突组中所见的卡片。')
    return turn, selected, receipt


async def preview_conflict_group(db, project_id, canvas_id, group, *, original=None):
    """Generate a new preview using canonical saved values and the scoped suggested values."""
    current = await CanvasStore(db, project_id).read(canvas_id)
    if original is not None and canvas_edit_group_satisfied(current.document, original):
        return None
    intents = [CanvasEditIntent(edit.card_id, edit.target, edit.before, edit.after, edit.copy_of, edit.impact_fingerprint)
               for edit in group.edits]
    try:
        rebased, checked = await rebase_canvas_edit_group(
            db, project_id, current, group.id, intents, original=original,
        )
    except CanvasDomainError as error:
        raise HTTPException(409, error.detail['message']) from error
    if not checked.differences:
        if original is not None:
            return None
        raise HTTPException(409, '画布当前值已符合建议，请选择保留当前值。')
    edits = [edit.model_copy(update={'before': intent.before, 'impact_fingerprint': intent.impact_fingerprint})
             for edit, intent in zip(group.edits, rebased, strict=True) if intent is not None]
    proposal = CanvasAssistantProposal(**edits[0].model_dump(), groups=[group.model_copy(update={'edits': edits})])
    return CanvasPlanningPreview(preview_id=uuid4().hex, proposal=proposal,
                                 plan=CanvasEditPreview(canvas_id=canvas_id, revision=current.revision, groups=(checked,)))


async def preview_original_conflict(db, project_id, canvas_id, source, group):
    """Rebase one original approval group and detect its already-realized effects."""
    original = await conflict_group_snapshot(db, source, group.id)
    return await preview_conflict_group(db, project_id, canvas_id, group, original=original)


async def conflict_group_snapshot(db, turn, group_id):
    """Load the group's immutable approval evidence, independently of canvas revision."""
    plan = await CanvasEditApprovals(db).read_snapshot(canvas_operator_access(turn.canvas_id), turn.approval_requests['edit'])
    return next(group for group in plan.groups if group.id == group_id)


async def publish_conflict_preview(db, project_id, session, source, command, preview, *, confirmation_child=False):
    """Persist one reviewable version and issue its immutable approval together."""
    session.sequence += 1
    turn = CanvasAssistantTurn(
        canvas_id=session.canvas_id, request_id=command.request_id, sequence=session.sequence, model_id=source.model_id,
        text=command.text, reply='已按当前画布重新预演，请核对新差异。',
        proposal=preview.proposal.model_dump(mode='json'),
        proposal_receipt={
            '_conflict_retry': command.conflict_retry.model_dump(mode='json'),
            **({'_confirmation_child': True} if confirmation_child else {}),
        },
    )
    db.add(turn)
    await issue_canvas_edit_approval(db, project_id, turn, preview, revises=None)
    exchange = CanvasAssistantExchange.model_validate(turn)
    publish_events(db, session, exchange, 'turn.completed', command_digest=command_digest(command))
    publish_events(db, session, exchange, 'proposal.created')
    return exchange


def record_satisfied_conflict(db, session, source, reference):
    """Resolve the original audit projection without making a canvas write."""
    _record_conflict_resolution(db, session, source, reference, 'already_satisfied')


def record_abandoned_conflict(db, session, source, reference):
    """Preserve the conflict receipt after withdrawing its pending versions."""
    _record_conflict_resolution(db, session, source, reference, 'abandoned')


async def _close_rejected_retry_conflict(db, session, turn, group_ids):
    """Rejecting a reviewed retry closes only its original conflict."""
    value = turn.conflict_retry
    if not value:
        return
    reference = CanvasAssistantConflictRetry.model_validate(value)
    if reference.group_id not in group_ids:
        return
    source = await db.get(CanvasAssistantTurn, (turn.canvas_id, reference.source_id), populate_existing=True)
    if source is None or any(child.request_id != turn.request_id
                             for child in await conflict_retry_versions(db, source, reference)):
        return
    if any(entry.get('outcome') == 'conflict' and entry.get('decision_id') == reference.decision_id
           and entry.get('group_ids') == [reference.group_id]
           and not (entry.get('kept_current') or entry.get('already_satisfied') or entry.get('abandoned'))
           for entry in source.approval_audit or ()):
        record_abandoned_conflict(db, session, source, reference)


def _record_conflict_resolution(db, session, source, reference, resolution):
    source.approval_audit = [
        {**item, resolution: True} if item['outcome'] == 'conflict'
        and item.get('group_ids') == [reference.group_id] and item.get('decision_id') == reference.decision_id else item
        for item in source.approval_audit or ()
    ]
    publish_events(db, session, CanvasAssistantExchange.model_validate(source), 'conflict.resolved',
                   subject='edit', group_ids=[reference.group_id])


async def _keep_current(db, session, turn, body):
    """Acknowledge an execution conflict without altering its original approval or receipt."""
    if (body.approval_mode != 'manual' or body.approve_layout or body.review_card_id
            or not body.decision_id or len(body.group_ids or ()) != 1):
        raise HTTPException(422, '请选择一项写入冲突')
    entries = list(turn.approval_audit or ())
    for index, entry in enumerate(entries):
        if (entry['outcome'] == 'conflict' and entry.get('decision_id') == body.decision_id
                and entry.get('group_ids') == body.group_ids):
            if entry.get('abandoned'):
                break
            if not entry.get('kept_current'):
                reference = CanvasAssistantConflictRetry(source_id=turn.request_id, group_id=body.group_ids[0],
                                                         decision_id=body.decision_id)
                if await conflict_retry_versions(db, turn, reference):
                    raise HTTPException(409, '请先处理这项冲突的最新预演。')
                entries[index] = {**entry, 'kept_current': True}
                turn.approval_audit = entries
                publish_events(db, session, CanvasAssistantExchange.model_validate(turn), 'conflict.resolved',
                               subject='edit', group_ids=body.group_ids)
                await db.commit()
            return CanvasAssistantProposalResult(proposal=CanvasAssistantProposal.model_validate(turn.proposal))
    raise HTTPException(409, '这项写入冲突已不可用')


def _revision_slot_occupied(session):
    if not session or not session.pending_request:
        return False
    return bool(session.pending_request.get('question')
                or session.pending_until and session.pending_until > assistant_lease_now())


async def _resume_confirmation_revisions(db, project_id, canvas_id, source_id, body, revisions):
    from app.services.generation_canvas.assistant import CanvasAssistant

    assistant = CanvasAssistant(db, project_id)
    failures = {}
    for choice in revisions:
        request_id = confirmation_action_key(source_id, body.decision_id, choice.group_id)
        prior_turn = await db.get(CanvasAssistantTurn, (canvas_id, request_id))
        if prior_turn:
            if prior_turn.proposal is None:
                failures[choice.group_id] = '修订未生成可审批的新差异'
            await db.rollback()
            continue
        session = await db.get(CanvasAssistantSession, canvas_id, populate_existing=True)
        if _revision_slot_occupied(session):
            await db.rollback()
            return failures, True
        prior = (session.pending_request or {}).get('command') if session else None
        if prior and prior.get('request_id') == request_id:
            command = CanvasAssistantMessage.model_validate(prior)
        else:
            current = await CanvasStore(db, project_id).read(canvas_id)
            # 修订验收要求只读取当前验收卡与直连依据，不能扩大到整张画布。
            check = any(card.id == choice.card_id and card.type == 'review.check' for card in current.document.cards)
            scope = {'scope': 'selection', 'card_ids': [choice.card_id]} if check else {'scope': 'canvas'}
            command = CanvasAssistantMessage(
                request_id=request_id, text=choice.feedback, revises=source_id,
                revises_card_id=choice.card_id, revises_group_id=choice.group_id,
                context={**scope, 'revision': current.revision,
                         'draft': current.document.model_dump(mode='json')},
            )
        await db.rollback()
        try:
            result = await assistant.send(canvas_id, command, resume_interrupted=True)
            await db.commit()
            if result.proposal:
                continue
            if result.question:
                # The user can answer through the existing conversation question flow.
                continue
        except HTTPException as error:
            await db.rollback()
            reason = error.detail if isinstance(error.detail, str) else '暂时无法修订该组'
        else:
            reason = next((issue.message for issue in result.proposal_issues or ()), '修订未生成可审批的新差异')
        # A concurrent replay can enter between the first lease read and send.
        completed = await db.get(CanvasAssistantTurn, (canvas_id, request_id), populate_existing=True)
        session = await db.get(CanvasAssistantSession, canvas_id, populate_existing=True)
        occupied = completed is None and _revision_slot_occupied(session)
        succeeded = completed is not None and completed.proposal is not None
        await db.rollback()
        if occupied:
            return failures, True
        if not succeeded:
            failures[choice.group_id] = reason
    return failures, False


def _record_confirmation_issues(db, session, message, groups, failures):
    prior = {issue['group_id']: issue for issue in message.confirmation_issues}
    updated = {**prior, **{group_id: CanvasAssistantConfirmationIssue(
        group_id=group_id, title=groups[group_id].title, reason=reason,
    ).model_dump(mode='json') for group_id, reason in failures.items()}}
    if updated != prior:
        message.proposal_receipt = {**message.proposal_receipt, '_confirmation_issues': list(updated.values())}
        publish_events(db, session, CanvasAssistantExchange.model_validate(message), 'turn.completed')


def _require_prompt_choice(groups, actions):
    """A full draft may only win with an explicit disposition of every sibling."""
    candidates = {}
    for group in groups:
        if len(group.edits) == 1 and (key := whole_prompt_key(group.edits[0])):
            # New empty prompts may be proposed with different initial segment IDs.
            identity = key if group.edits[0].before else (key[0], None)
            candidates.setdefault(identity, set()).add(group.id)
    for siblings in candidates.values():
        if len(siblings) < 2 or not siblings.intersection(actions):
            continue
        if not siblings.issubset(actions) or sum(actions[item] != 'reject' for item in siblings) > 1:
            raise HTTPException(422, '同一卡正文候选只能选择一份，请同时核对其余候选')


async def decide_confirmation_choices(db, project_id, canvas_id, source_id, body):
    """Record the user's choices once and apply exactly the chosen groups."""
    from app.services.generation_canvas.assistant_generation import advance_waiting_assistant_generation, read_generation

    sessions = db.access.sessions()
    canvas, session, turn = await _locked_turn(db, project_id, canvas_id, source_id)
    actions = {choice.group_id: choice for choice in body.confirmation_choices}
    if (body.action != 'approve' or body.approval_mode != 'manual' or not body.decision_id
            or not body.confirmation_text or body.approve_layout or body.review_card_id
            or len(actions) != len(body.confirmation_choices)
            or set(body.group_ids or ()) != set(actions) or len(body.group_ids or ()) != len(actions)):
        raise HTTPException(422, '请提交本轮明确核对的改动组')
    if body.expected_revision > canvas.revision or turn.stopped:
        raise expired_approval()
    if any((choice.action == 'revise') != bool(choice.card_id and choice.feedback)
           or (choice.action != 'revise' and (choice.card_id or choice.feedback)) for choice in actions.values()):
        raise HTTPException(422, '修订需要所选卡片及修订意见')
    access = canvas_operator_access(canvas_id)
    service = ApprovalService(db)
    request = await service.read(access, turn.approval_requests['edit'])
    proposal_groups = {group.id: group for group in CanvasAssistantProposal.model_validate(turn.proposal).groups or ()}
    _require_prompt_choice(proposal_groups.values(), {key: choice.action for key, choice in actions.items()})
    if set(actions) - (set(request.group_ids) & set(proposal_groups)):
        raise HTTPException(422, '请选择此审批卡上明确的改动组')
    revisions = [choice for choice in actions.values() if choice.action == 'revise']
    if any(choice.card_id not in proposal_groups[choice.group_id].review_cards for choice in revisions):
        raise HTTPException(422, '请选择本组所见的修订卡片')

    replay = has_confirmation_submission(turn, body.decision_id)
    if not replay and not request.active:
        raise expired_approval()
    decisions = {}
    try:
        identity = record_confirmation_submission(db, session, turn, body, batch_id=body.decision_id)
        await db.flush()
        message = await db.get(CanvasAssistantTurn, (canvas_id, identity))
        failed = {issue['group_id']: issue['reason'] for issue in message.confirmation_issues}
        for group_id in request.group_ids:
            if group_id not in actions or group_id in failed:
                continue
            action = actions[group_id].action
            if not replay and request.group_states[group_id] != 'pending':
                failed[group_id] = '所见改动组已作出其他决定，请重新核对'
                continue
            if action == 'revise':
                continue
            choice = DecideCanvasApproval(request_id=request.id, version=request.version, group_ids=(group_id,), action=action)
            key = confirmation_action_key(source_id, body.decision_id, group_id)
            tool = CanvasApprovalDecisionTool(db, access, confirmed=ConfirmedCanvasApproval(choice=choice, idempotency_key=key))
            decision = await tool.decide(choice)
            decisions[group_id] = decision
            record_assistant_edit_decision(db, session, turn, decision, None)
            if action == 'reject':
                await _close_rejected_retry_conflict(db, session, turn, [group_id])
                await advance_waiting_assistant_generation(db, project_id, canvas_id, source_id,
                    assistant_edit_result(turn, decision, ()), [group_id])
        _record_confirmation_issues(db, session, message, proposal_groups, failed)
    except ApprovalError as error:
        raise _http_error(error) from error
    await db.commit()
    approved = [decision for decision in decisions.values() if decision.action == 'approve']
    if approved:
        await execute_assistant_edit_request(sessions, request.id, canvas_id, project_id, len(request.group_ids))
        await _require_edit_member(db)
    revision_failures, in_progress = await _resume_confirmation_revisions(db, project_id, canvas_id, source_id, body,
        [choice for choice in revisions if choice.group_id not in failed])
    if revision_failures:
        _, session, _ = await _locked_turn(db, project_id, canvas_id, source_id)
        message = await db.get(CanvasAssistantTurn, (canvas_id, identity), populate_existing=True)
        _record_confirmation_issues(db, session, message, proposal_groups, revision_failures)
        await db.commit()
    db.expire_all()
    turn = await db.get(CanvasAssistantTurn, (canvas_id, source_id), populate_existing=True)
    reopened = await CanvasStore(db, project_id).read(canvas_id)
    receipts = []
    if approved:
        for decision in approved:
            receipts.extend(await CanvasEditApprovals(db).read_receipts(access, decision.id))
        result = assistant_edit_result(turn, approved[0], tuple(receipts), reopened)
        result.confirmation_applied_groups = [receipt.group_id for receipt in receipts if receipt.state == 'applied']
    else:
        result = CanvasAssistantProposalResult(proposal=CanvasAssistantProposal.model_validate(turn.proposal),
                                               canvas=reopened, confirmation_applied_groups=[])
    result.confirmation_in_progress = in_progress
    result.generation = await read_generation(db, canvas_id, source_id)
    _, session, _ = await _locked_turn(db, project_id, canvas_id, source_id)
    message = await db.get(CanvasAssistantTurn, (canvas_id, identity), populate_existing=True)
    issues = {issue['group_id']: issue['reason'] for issue in message.confirmation_issues}
    summary = []
    for group_id, choice in actions.items():
        reason = issues.get(group_id)
        if reason:
            status = 'failed'
        elif choice.action == 'reject':
            status = 'rejected'
        elif choice.action == 'revise':
            status = 'processing' if in_progress else 'pending_confirmation'
        else:
            status, reason = confirmation_write_result(result, group_id)
        summary.append(confirmation_outcome(source_id, proposal_groups[group_id], status, reason))
    record_confirmation_outcomes(db, session, message, summary)
    await db.commit()
    return result


async def decide_proposal_version(
    db: AsyncSession, project_id: str | None, canvas_id: str, source_id: str, body: CanvasAssistantProposalDecision,
    *, conversation_generation: int | None = None,
) -> CanvasAssistantProposalResult:
    """Sign a decision for one linked version and execute it through the Worker receipt path."""
    from app.services.generation_canvas.assistant_generation import advance_waiting_assistant_generation, read_generation

    sessions = db.access.sessions()
    canvas, session, turn = await _locked_turn(db, project_id, canvas_id, source_id)
    if body.expected_revision > canvas.revision:
        raise expired_approval()
    if body.confirmation_text is not None and (body.action != 'approve' or body.approval_mode != 'manual'
            or not body.decision_id or not body.group_ids or body.review_card_id or body.approve_layout):
        raise HTTPException(422, '请提交本轮明确核对的改动组')
    if body.action == 'keep_current':
        return await _keep_current(db, session, turn, body)
    if turn.stopped:
        raise expired_approval()
    access = canvas_operator_access(canvas_id)
    service = ApprovalService(db)
    request = await service.read(access, turn.approval_requests['edit'])
    groups = tuple(body.group_ids or (() if len(request.group_ids) != 1 else request.group_ids))
    if not groups or len(set(groups)) != len(groups) or set(groups) - set(request.group_ids):
        raise HTTPException(422, '请选择此审批卡上明确的改动组')
    groups = tuple(group_id for group_id in request.group_ids if group_id in groups)
    _require_prompt_choice(CanvasAssistantProposal.model_validate(turn.proposal).groups or (),
                           dict.fromkeys(groups, body.action))
    if body.approve_layout and (body.action != 'approve' or not body.decision_id):
        raise HTTPException(422, '布局必须通过具有重试标识的人工批准')
    automatic = body.approval_mode == 'automatic'
    if automatic and (turn.revises_card_id or turn.conflict_retry):
        raise HTTPException(422, '请先核对新差异，再人工批准')
    review = None
    choices = []
    try:
        if body.review_card_id:
            if body.action != 'approve' or automatic or body.approve_layout or not body.decision_id:
                raise HTTPException(422, '逐卡核对需要具有重试标识的人工批准')
            original_groups = groups
            groups, changed = _review_card(turn, request, groups, body)
            if changed:
                publish_events(db, session, CanvasAssistantExchange.model_validate(turn), 'proposal.reviewed',
                               subject='edit', group_ids=list(original_groups))
        if automatic:
            if body.action != 'approve' or body.approve_layout:
                raise HTTPException(422, '自动审批仅能批准已明确授权的改动')
            # 已转人工的组保留原复核意见，重送不能再付费或覆盖人工决定。
            for entry in turn.approval_audit or ():
                if entry['mode'] != 'automatic' or entry['outcome'] != 'manual_required':
                    continue
                if body.decision_id and body.decision_id == entry.get('decision_id') and list(groups) != entry['group_ids']:
                    raise HTTPException(409, '原复核对应的改动组已变化')
                if set(groups).intersection(entry['group_ids']):
                    if list(groups) != entry['group_ids'] or any(request.group_states[g] != 'pending' for g in groups):
                        raise HTTPException(409, '请核对原组的人工审批状态')
                    review = CanvasAssistantIndependentReview.model_validate(entry['review'])
                    break
            if review:
                return CanvasAssistantProposalResult(
                    proposal=CanvasAssistantProposal.model_validate(turn.proposal),
                    canvas=await CanvasStore(db, project_id).read(canvas_id), automatic_review=review,
                    generation=await read_generation(db, canvas_id, source_id),
                )
            choices, review = await automatic_decisions(db, sessions, project_id, turn, request, groups)
            _, session, turn = await _locked_turn(db, project_id, canvas_id, source_id)
            require_conversation_generation(session.conversation_generation, conversation_generation)
        elif groups:
            choice = DecideCanvasApproval(request_id=request.id, version=request.version, group_ids=groups, action=body.action)
            key = body.decision_id or CanvasStore.command_digest({'source': source_id, 'decision': choice.model_dump(mode='json')})
            record_confirmation_submission(db, session, turn, body, batch_id=key)
            state = turn.proposal_receipt or {}
            layout_options = state.get('_decision_layout', {})
            if key in layout_options and layout_options[key] != body.approve_layout:
                raise ApprovalError('idempotency_conflict', '原审批决定对应的布局选择已变化')
            tool = CanvasApprovalDecisionTool(db, access, confirmed=ConfirmedCanvasApproval(choice=choice, idempotency_key=key))
            choices = [(await tool.decide(choice), None)]
            turn.proposal_receipt = {**state, '_decision_layout': {**layout_options, key: body.approve_layout}}
    except ApprovalError as error:
        raise _http_error(error) from error
    if body.approve_layout and body.action == 'approve':
        await decide_assistant_layout(db, project_id, canvas_id, source_id, 'approve')
    for decision, evidence in choices:
        record_assistant_edit_decision(db, session, turn, decision, evidence)
        if decision.action == 'reject':
            await _close_rejected_retry_conflict(db, session, turn, decision.group_ids)
            await advance_waiting_assistant_generation(db, project_id, canvas_id, source_id,
                assistant_edit_result(turn, decision, ()), list(decision.group_ids))
    if review:
        entry = CanvasAssistantApprovalAudit(source_id=source_id, mode='automatic', action='approve',
            outcome='manual_required', group_ids=list(groups), decision_id=body.decision_id, review=review).model_dump(mode='json')
        if entry not in (turn.approval_audit or ()):
            turn.approval_audit = [*(turn.approval_audit or []), entry]
            publish_events(db, session, CanvasAssistantExchange.model_validate(turn), 'proposal.reviewed', subject='edit',
                           group_ids=list(groups))
    await db.commit()
    if choices and body.action == 'approve':
        await execute_assistant_edit_request(sessions, request.id, canvas_id, project_id, len(request.group_ids))
        await _require_edit_member(db)
    # A new transaction sees the accepted decision and any Worker progress.
    db.expire_all()
    turn = await db.get(CanvasAssistantTurn, (canvas_id, source_id), populate_existing=True)
    reopened = await CanvasStore(db, project_id).read(canvas_id)
    if choices:
        approvals = CanvasEditApprovals(db)
        receipts = []
        for decision, _ in choices:
            receipts.extend(await approvals.read_receipts(access, decision.id))
        for receipt in receipts:
            tool_tracing.approval_group(receipt.group_id, receipts=receipt.state)
        result = assistant_edit_result(turn, choices[0][0], tuple(receipts), reopened)
    else:
        result = CanvasAssistantProposalResult(proposal=CanvasAssistantProposal.model_validate(turn.proposal), canvas=reopened)
    result.automatic_review = review or (choices[0][1] if choices else None)
    result.generation = await read_generation(db, canvas_id, source_id)
    return result
