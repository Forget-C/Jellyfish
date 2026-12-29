"""Validate layout advice against the locked canvas and retain its execution state."""

import re
from typing import Annotated
from uuid import uuid4

from fastapi import HTTPException
from langchain_core.tools import ToolException, tool
from pydantic import Field, StringConstraints

from app import tool_tracing
from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.schemas.canvas_assistant_layout import (
    CanvasAssistantGrouping, CanvasAssistantLayout, CanvasAssistantPlacement, CardId, MoveCanvasCards,
)
from app.schemas.canvas_assistant import CanvasAssistantExchange
from app.schemas.canvas_assistant_edit import CanvasAssistantApprovalAudit, CanvasAssistantIndependentReview
from app.services.approval import ApprovalAccess, ApprovalError, ApprovalScope, ApprovalService, ApprovalSubmission
from app.services.generation_canvas.approval_upgrade import expired_approval, require_unexpired_approval
from app.services.generation_canvas.assistant_events import publish_events
from app.services.generation_canvas.assistant_lifecycle import require_canvas_conversation
from app.schemas.generation_canvas import CanvasDocument
from app.services.generation_canvas.store import CanvasStore

_LAYOUT_GROUP = 'layout'


def automatic_layout_allowed(turn, layout):
    """Only submit explicitly scoped, fully previewed translations for independent review."""
    context = turn.context or {}
    if (not layout or layout.state != 'proposed' or not isinstance(layout.placement, MoveCanvasCards)
            or turn.proposal or turn.stopped or turn.instructions or turn.canvas_references or turn.revises_card_id
            or turn.conflict_retry or context.get('check_issue') or context.get('scope') != 'selection'
            or set(context.get('target_card_ids', [])) != set(layout.before)
            or not (turn.approval_requests or {}).get('layout') or turn.approval_audit):
        return False
    scope = {1: '这张卡', 2: '这两张卡'}.get(len(layout.before), '所选卡片')
    grouping = '分组为' + re.escape(layout.group.name) + '并' if layout.group else ''
    match = re.fullmatch(r'(?:请)?(?:把|将)(?:所选卡片|' + scope + ')' + grouping
                         + r'向([左右上下])移动([1-9][0-9]{0,5})(?:像素)?[。！]?', turn.text.strip())
    if not match or set(layout.placement.positions) != set(layout.before):
        return False
    distance = int(match[2])
    delta = {'左': (-distance, 0), '右': (distance, 0), '上': (0, -distance), '下': (0, distance)}[match[1]]
    return all((point.x - layout.before[key].x, point.y - layout.before[key].y) == delta
               for key, point in layout.placement.positions.items())


def _layout_access(canvas_id):
    return ApprovalAccess(scope=ApprovalScope(kind='canvas', id=canvas_id), actor_id='canvas-operator',
                          permissions=frozenset({'read', 'submit', 'decide'}))


def layout_basis(layout):
    return 'canvas-layout:' + CanvasStore.command_digest(layout.model_dump(mode='json', exclude={'state'}))


async def signed_layout_audit(db, turn, layout, request=None):
    """Recover a committed decision without invoking a reviewer or modifying a read snapshot."""
    if not automatic_layout_allowed(turn, layout) or 'layout' in (turn.expired_approval_kinds or ()):
        return None
    service = ApprovalService(db)
    access = _layout_access(turn.canvas_id)
    try:
        if request is None:
            request_id = turn.approval_requests['layout']
            await service.require_initiator(request_id)
            request = await service.read(access, request_id)
        if (not request.active or request.object_type != 'canvas-layout' or request.object_id != turn.request_id
                or request.version != turn.request_id or request.snapshot_ref != layout_basis(layout)
                or request.group_states.get(_LAYOUT_GROUP) != 'approved'):
            return None
        decisions = await service.list_decisions(access, request.id)
    except ApprovalError:
        return None
    for decision in decisions:
        if (decision.source == 'automatic' and decision.actor_id == access.actor_id and decision.action == 'approve'
                and decision.version == request.version and decision.group_ids == (_LAYOUT_GROUP,)):
            return CanvasAssistantApprovalAudit(
                source_id=turn.request_id, mode='automatic', action='approve', group_ids=[_LAYOUT_GROUP],
                outcome='approved', decision_id=decision.id,
                review=CanvasAssistantIndependentReview(status='approved', reviewer_model_id=turn.model_id,
                                                        reason='已查回此组的原决定'),
            )
    return None


async def issue_canvas_layout_approval(db, turn: CanvasAssistantTurn) -> None:
    """Record the browser-owned plan for review without projecting positions or saving a group."""
    layout = CanvasAssistantLayout.model_validate(turn.layout)
    request = await ApprovalService(db).submit(_layout_access(turn.canvas_id), ApprovalSubmission(
        object_type='canvas-layout', object_id=turn.request_id, version=turn.request_id,
        group_ids=(_LAYOUT_GROUP,), snapshot_ref=layout_basis(layout),
    ), idempotency_key=turn.request_id)
    turn.approval_requests = {**(turn.approval_requests or {}), 'layout': request.id}


class CanvasAssistantLayoutDraft:
    """Build at most one arrangement using positioned cards from the request scope."""

    def __init__(self, context, visible_document):
        self.positions = context.layout_positions or {}
        self.memberships = {member: group.id for group in visible_document.groups for member in group.card_ids}
        self.proposal: CanvasAssistantLayout | None = None

    def tool(self):
        @tool
        def preview_canvas_layout(
            card_ids: Annotated[list[CardId], Field(min_length=1, max_length=100)],
            group_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)] | None = None,
            placement: CanvasAssistantPlacement | None = None,
        ) -> str:
            """Preview a new group, absolute card moves, or browser arrangement for positioned cards in scope."""
            chosen = set(card_ids)
            if self.proposal or len(chosen) != len(card_ids) or not chosen.issubset(self.positions):
                raise ToolException('Choose distinct positioned cards in the locked canvas scope')
            if not group_name and placement is None:
                raise ToolException('Choose grouping, a move, or arrangement')
            if group_name and (len(chosen) < 2 or chosen.intersection(self.memberships)):
                raise ToolException('Choose at least two ungrouped cards to create a group')
            if isinstance(placement, MoveCanvasCards) and set(placement.positions) != chosen:
                raise ToolException('Provide one destination for each chosen card')
            self.proposal = CanvasAssistantLayout(
                before={card_id: self.positions[card_id] for card_id in card_ids},
                group_membership={card_id: self.memberships.get(card_id) for card_id in card_ids},
                placement=placement,
                group=CanvasAssistantGrouping(id=uuid4().hex, name=group_name, card_ids=card_ids) if group_name else None,
            )
            return self.proposal.preview_json()

        preview_canvas_layout.handle_tool_error = True
        preview_canvas_layout.handle_validation_error = True
        return preview_canvas_layout


async def decide_assistant_layout(db, project_id, canvas_id, source_id, action, *,
                                  conversation_generation: int | None = None, review=None) -> tuple[CanvasAssistantLayout, bool]:
    """Return the original layout and whether this request acquired the sole execution claim."""
    canvas = await CanvasStore(db, project_id).get(canvas_id, lock=True)
    if conversation_generation is not None:
        await require_canvas_conversation(db, canvas_id, conversation_generation)
    turn = await db.get(CanvasAssistantTurn, (canvas_id, source_id), with_for_update=True, populate_existing=True)
    if turn is None or turn.layout is None:
        raise HTTPException(404, 'Canvas assistant layout proposal not found')
    require_unexpired_approval(turn, 'layout')
    result = CanvasAssistantLayout.model_validate(turn.layout)
    request_id = (turn.approval_requests or {}).get('layout')
    # The editor may replay its existing claim and report the result after stop.
    starts_execution = action == 'claim' and result.state != 'executing'
    if not request_id or (turn.stopped and (action == 'approve' or starts_execution)):
        raise expired_approval()
    service = ApprovalService(db)
    access = _layout_access(canvas_id)
    try:
        await service.require_initiator(request_id)
        request = await service.read(access, request_id)
        if (not request.active or request.object_type != 'canvas-layout'
                or request.snapshot_ref != layout_basis(result)):
            raise expired_approval()
    except ApprovalError as error:
        raise expired_approval() from error
    if audit := await signed_layout_audit(db, turn, result, request):
        result.state = 'waiting'
        turn.layout = result.model_dump(mode='json')
        turn.approval_audit = [audit.model_dump(mode='json')]
        if action == 'automatic':
            return result, False
    if action == 'automatic':
        if review is None:
            raise expired_approval()
        with tool_tracing.approval_call(source_id, True):
            return await _automatic_layout(db, project_id, turn, request, conversation_generation, review), False
    expected, target = {
        'approve': ('proposed', 'waiting'), 'reject': ('proposed', 'rejected'),
        'claim': ('waiting', 'executing'),
        'applied': ('executing', 'applied'), 'stale': ('executing', 'stale'),
    }[action]
    if result.state == target or action == 'approve' and result.state in ('executing', 'applied', 'stale'):
        return result, False
    if result.state != expected:
        raise HTTPException(409, 'Canvas assistant layout has already been decided')
    if action in ('approve', 'reject'):
        try:
            await service.decide(access, request.id, version=request.version, group_ids=(_LAYOUT_GROUP,),
                                 action=action, idempotency_key=f'layout:{source_id}:{action}')
        except ApprovalError as error:
            raise HTTPException(409, str(error)) from error
    elif request.group_states[_LAYOUT_GROUP] != 'approved':
        raise HTTPException(409, '此布局尚未获得批准')
    document = CanvasDocument.model_validate(canvas.document)
    if action == 'applied':
        if set(result.before) - {card.id for card in document.cards}:
            target = 'stale'
        elif result.group and not any(
            group.id == result.group.id and group.name == result.group.name and group.card_ids == result.group.card_ids
            for group in document.groups
        ):
            raise HTTPException(409, 'Canvas assistant group has not been saved')
    if target in ('applied', 'stale') and turn.approval_audit:
        turn.approval_audit = [
            {**entry, 'executor': 'canvas-editor', 'outcome': 'applied' if target == 'applied' else 'blocked'}
            if entry.get('group_ids') == [_LAYOUT_GROUP] and entry['outcome'] == 'approved' else entry
            for entry in turn.approval_audit
        ]
    result.state = target
    turn.layout = result.model_dump(mode='json')
    session = await db.get(CanvasAssistantSession, canvas_id, with_for_update=True, populate_existing=True)
    if session:
        kind = {'applied': 'execution.succeeded', 'stale': 'execution.blocked', 'waiting': 'approval.decided',
                'rejected': 'approval.decided'}.get(target, 'layout.updated')
        publish_events(db, session, CanvasAssistantExchange.model_validate(turn), kind, subject='layout')
    return result, starts_execution


async def _automatic_layout(db, project_id, turn, request, generation, automatic_decisions):
    """Reacquire the canvas after review and publish a waiting layout only for a signed group."""
    canvas_id, source_id = turn.canvas_id, turn.request_id
    if not automatic_layout_allowed(turn, CanvasAssistantLayout.model_validate(turn.layout)):
        raise expired_approval()
    registered: set[str] = set()
    choices, review = await automatic_decisions(db, db.access.sessions(), project_id, turn, request,
                                                (_LAYOUT_GROUP,), registered=registered)
    await CanvasStore(db, project_id).get(canvas_id, lock=True)
    if generation is not None:
        await require_canvas_conversation(db, canvas_id, generation)
    session = await db.get(CanvasAssistantSession, canvas_id, with_for_update=True, populate_existing=True)
    turn = await db.get(CanvasAssistantTurn, (canvas_id, source_id), with_for_update=True, populate_existing=True)
    if not turn or not turn.layout or (turn.approval_requests or {}).get('layout') != request.id:
        raise expired_approval()
    layout = CanvasAssistantLayout.model_validate(turn.layout)
    if not automatic_layout_allowed(turn, layout) or request.snapshot_ref != layout_basis(layout):
        raise expired_approval()
    decision, opinion = choices[0] if choices else (None, review)
    # 若本请求在登记前已失败，持锁核对另一端是否已开始复核，不能代其转人工。
    if not decision and _LAYOUT_GROUP not in registered and any(
        call.get('approval') == request.id and call.get('group') == _LAYOUT_GROUP
        for call in (turn.execution_progress or {}).get('requests', {}).values()
    ):
        raise expired_approval()
    # 转人工前持锁查回已签决定，避免迟到的复核失败覆盖另一端已签发的同版批准。
    if not decision and await signed_layout_audit(db, turn, layout):
        raise expired_approval()
    if decision:
        layout.state = 'waiting'
        turn.layout = layout.model_dump(mode='json')
    turn.approval_audit = [CanvasAssistantApprovalAudit(
        source_id=source_id, mode='automatic', action='approve', group_ids=[_LAYOUT_GROUP],
        outcome='approved' if decision else 'manual_required', decision_id=decision.id if decision else None,
        review=opinion,
    ).model_dump(mode='json')]
    publish_events(db, session, CanvasAssistantExchange.model_validate(turn),
                   'approval.decided' if decision else 'layout.updated', subject='layout')
    return layout
