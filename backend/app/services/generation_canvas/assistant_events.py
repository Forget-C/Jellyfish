"""Append canvas assistant events atomically with their business state."""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from datetime import UTC, datetime

from sqlalchemy import select

from app.models.canvas_assistant import CanvasAssistantEvent, CanvasAssistantSession, CanvasAssistantTurn
from app.schemas.interaction import ChatToolCall, ConversationReset, InteractionEvent
from app.schemas.canvas_assistant import (
    CanvasAssistantCardsRead, CanvasAssistantEventPayload, CanvasAssistantExchange, CanvasAssistantQueueItem, CanvasAssistantSkillLoad,
)
from app.services.chat.tool_calls import TOOL_EVENTS


CARDS_READ = 'canvas.cards_read'
CUSTOM_EVENTS = {CARDS_READ: CanvasAssistantCardsRead}
TOOL_HISTORY_EVENTS = (*TOOL_EVENTS, 'turn.archived')
SKILL_HISTORY_EVENTS = ('skill.completed', 'skill.failed')


async def archived_turn_events(db, canvas_id: str) -> dict[str, list[CanvasAssistantEvent]]:
    """Read archived turns' evidence in one query, ordered by session cursor."""
    turn_ids = select(CanvasAssistantTurn.request_id).where(CanvasAssistantTurn.canvas_id == canvas_id)
    events = await db.scalars(select(CanvasAssistantEvent).where(
        CanvasAssistantEvent.canvas_id == canvas_id,
        CanvasAssistantEvent.source_id.in_(turn_ids),
        CanvasAssistantEvent.kind.in_((*TOOL_HISTORY_EVENTS, CARDS_READ, *SKILL_HISTORY_EVENTS)),
    ).order_by(CanvasAssistantEvent.cursor))
    by_turn = defaultdict(list)
    for row in events:
        by_turn[row.source_id].append(row)
    return by_turn


def apply_archived_turn_events(exchange: CanvasAssistantExchange, events: Sequence[CanvasAssistantEvent]) -> None:
    """Restore the evidence for one archived exchange from its cursor-ordered events."""
    exchange.tool_calls, exchange.error_code = project_tool_history(
        row for row in events if row.kind in TOOL_HISTORY_EVENTS)
    exchange.read_cards = _project_read_cards(row.payload for row in events if row.kind == CARDS_READ)
    exchange.skill_loads = [CanvasAssistantSkillLoad.model_validate(row.payload)
                            for row in events if row.kind in SKILL_HISTORY_EVENTS]


def _project_read_cards(payloads):
    return [card for payload in payloads for card in CanvasAssistantCardsRead.model_validate(payload).cards]


async def read_card_events(db, canvas_id, turn_id):
    """Return card evidence in the order observed by the assistant."""
    payloads = await db.scalars(select(CanvasAssistantEvent.payload).where(
        CanvasAssistantEvent.canvas_id == canvas_id, CanvasAssistantEvent.source_id == turn_id,
        CanvasAssistantEvent.kind == CARDS_READ,
    ).order_by(CanvasAssistantEvent.cursor))
    return _project_read_cards(payloads)


async def append_custom_event(db, session, turn_id, kind, payload):
    """Validate assistant-specific facts and append under the session lock."""
    if kind not in CUSTOM_EVENTS:
        raise ValueError('Undeclared assistant event')
    event = CUSTOM_EVENTS[kind].model_validate(payload)
    if isinstance(event, CanvasAssistantCardsRead):
        previous = await read_card_events(db, session.canvas_id, turn_id)
        identities = {(card.canvas_id, card.card_id) for card in previous}
        new = []
        for card in event.cards:
            key = (card.canvas_id, card.card_id)
            if key not in identities:
                identities.add(key)
                new.append(card)
        if not new:
            return
        event.cards = new
    _publish(db, session, turn_id, kind, event.model_dump(mode='json'))


def publish_events(db, session: CanvasAssistantSession, exchange: CanvasAssistantExchange, *kinds: str,
                   subject: str | None = None, group_ids: list[str] | None = None,
                   command_digest: str | None = None) -> None:
    """Append exact exchange snapshots under the caller's session or canvas lock."""
    if not kinds:
        return
    payload = exchange.model_dump(mode='json')
    if not subject and kinds and all(kind in ('proposal.created', 'proposal.superseded') for kind in kinds):
        subject = 'edit'
        group_ids = [group.id for group in exchange.proposal.groups or []] if exchange.proposal else None
    if command_digest is not None:
        payload['_command_digest'] = command_digest
        payload['_approval_revision'] = session.approval_revision
    if subject:
        payload['_event'] = {'subject': subject, 'group_ids': group_ids, 'target_version': exchange.request_id}
    for kind in kinds:
        _publish(db, session, exchange.request_id, kind, payload)


def publish_queue_event(db, session, item: CanvasAssistantQueueItem, kind: str) -> None:
    """Record the transition without conflating queue and turn identities."""
    _publish(db, session, item.request_id, kind, item.model_dump(mode='json'))


def publish_conversation_reset(db, session: CanvasAssistantSession) -> None:
    """Notify observers at the next cursor after clearing the previous conversation."""
    reset = ConversationReset(conversation_generation=session.conversation_generation)
    _publish(db, session, '', 'conversation.reset', reset.model_dump(mode='json'))


def publish_tool_event(db, session, turn_id, call):
    """Append only the public facts for one tool transition."""
    _publish(db, session, turn_id, f'tool.{call.state}', call.model_dump(mode='json', exclude_none=True))


def publish_skill_event(db, session, turn_id, load):
    """Append the result of one load without its skill body."""
    _publish(db, session, turn_id, f'skill.{load.state}', load.model_dump(mode='json', exclude_none=True))


def tool_call_read(event):
    """Decode current and legacy canvas tool records."""
    payload = event.payload
    if 'progress' in payload:
        payload = payload['progress']['tool_call']
    call = ChatToolCall.model_validate(payload)
    if call.state == 'started' and call.started_at is None and event.created_at:
        call.started_at = event.created_at.replace(tzinfo=UTC)
    return call


def project_tool_history(events: Iterable[CanvasAssistantEvent]) -> tuple[list[ChatToolCall], str | None]:
    """Fold ordered tool records, restoring timing for legacy results when available."""
    calls = {}
    error_code = None
    for event in events:
        if event.kind == 'turn.archived':
            error_code = event.payload.get('error_code')
            continue
        call = tool_call_read(event)
        previous = calls.get(call.id)
        if previous and call.started_at is None:
            call.started_at = previous.started_at
            if call.started_at and event.created_at and call.state != 'started':
                elapsed = event.created_at.replace(tzinfo=UTC) - call.started_at
                if elapsed.total_seconds() >= 0:
                    call.duration_ms = round(elapsed.total_seconds() * 1000)
        calls[call.id] = call
    return list(calls.values()), error_code


def _publish(db, session, source_id, kind, payload):
    session.event_cursor += 1
    db.add(CanvasAssistantEvent(canvas_id=session.canvas_id, cursor=session.event_cursor,
                                source_id=source_id, kind=kind, payload=payload, created_at=datetime.now(UTC).replace(tzinfo=None)))


def event_read(event: CanvasAssistantEvent) -> InteractionEvent[CanvasAssistantEventPayload]:
    """Return the saved event without recomputing historical decisions."""
    if event.kind == 'conversation.reset':
        payload = ConversationReset.model_validate(event.payload)
    elif event.kind.startswith('tool.'):
        payload = tool_call_read(event)
    elif event.kind.startswith('skill.'):
        payload = CanvasAssistantSkillLoad.model_validate(event.payload)
    elif event.kind in CUSTOM_EVENTS:
        payload = CUSTOM_EVENTS[event.kind].model_validate(event.payload)
    elif event.kind.startswith('queue.'):
        payload = CanvasAssistantQueueItem.model_validate(event.payload)
    else:
        payload = CanvasAssistantExchange.model_validate(event.payload)
    return InteractionEvent[CanvasAssistantEventPayload](
        session_id=event.canvas_id, turn_id=payload.turn_id if isinstance(payload, CanvasAssistantQueueItem) else event.source_id or None,
        cursor=event.cursor, type=event.kind, payload=payload, **event.payload.get('_event', {}),
        occurred_at=event.created_at.replace(tzinfo=UTC) if event.created_at else None,
    )
