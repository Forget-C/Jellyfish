"""Serialize public experiment events with their business transaction."""
from sqlalchemy import func, select, update

from app.models.experiment_sessions import ExperimentSession, ExperimentSessionEvent
from app.schemas.interaction import ChatToolCall, InteractionEvent
from app.services.chat.tool_calls import TOOL_EVENTS, close_unconfirmed_calls


def _read(row):
    payload = row.payload
    if row.kind in TOOL_EVENTS and 'id' in payload:
        return InteractionEvent[ChatToolCall](session_id=row.session_id, turn_id=row.turn_id, cursor=row.cursor,
                                               type=row.kind, payload=ChatToolCall.model_validate(payload),
                                               occurred_at=payload.get('occurred_at'))
    return InteractionEvent(session_id=row.session_id, turn_id=row.turn_id or None, cursor=row.cursor,
                            type=row.kind, payload=payload)


async def append_session_event(db, session_id, turn_id, kind, payload):
    """Serialize writers in one session so a cursor cannot skip an uncommitted event."""
    await db.execute(update(ExperimentSession).where(ExperimentSession.id == session_id)
                     .values(updated_at=ExperimentSession.updated_at))
    # Conversation-wide events use an empty storage key in the non-null legacy column.
    event = ExperimentSessionEvent(session_id=session_id, turn_id=turn_id or '', kind=kind, payload=payload)
    db.add(event)
    await db.flush()
    return _read(event)


async def session_event_page(db, session_id, after):
    """Read the next committed page. The caller validates the session's profile."""
    rows = await db.scalars(select(ExperimentSessionEvent).where(
        ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.cursor > after,
    ).order_by(ExperimentSessionEvent.cursor).limit(100))
    return [_read(row) for row in rows]


async def turn_replay_cursor(db, session_id, turn_id):
    """Start before the first committed event for the turn, including after a retry."""
    first = await db.scalar(select(func.min(ExperimentSessionEvent.cursor)).where(
        ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.turn_id == turn_id))
    return first - 1 if first is not None else 0


async def session_tool_calls(db, session_id):
    """Restore calls in their first observed order, including legacy events without timing."""
    calls = {}
    closed = set()
    events = await db.scalars(select(ExperimentSessionEvent).where(
        ExperimentSessionEvent.session_id == session_id,
        ExperimentSessionEvent.kind.in_((*TOOL_EVENTS, 'turn.completed', 'turn.failed', 'turn.stopped')),
    ).order_by(ExperimentSessionEvent.cursor))
    for event in events:
        if event.kind.startswith('turn.'):
            closed.add(event.turn_id)
            continue
        payload = event.payload
        if 'id' in payload:
            call = ChatToolCall.model_validate(payload)
        else:
            call = ChatToolCall(id=payload['tool_call_id'], name=payload['tool'], state=event.kind.split('.')[1])
        calls.setdefault(event.turn_id, {})[call.id] = call
    return {turn_id: close_unconfirmed_calls(list(turn.values())) if turn_id in closed else list(turn.values())
            for turn_id, turn in calls.items()}
