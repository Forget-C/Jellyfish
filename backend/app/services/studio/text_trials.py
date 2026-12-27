"""Admission, recovery and history of direct text trials."""
import asyncio

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select, update

from app.core.contracts.streaming import StreamEventType
from app.models.experiment_sessions import ExperimentSession, ExperimentSessionEvent
from app.schemas.interaction import InteractionSnapshot
from app.services.generation.runtime.text_chat_streaming import abandon_text_admission, active_text_run_ids, admit_text_interaction, stream_text_run
from app.services.studio.experiment_messages import read_experiment_page
from app.services.studio.session_events import append_session_event

_executions = set()


class TextTrialReceipt(BaseModel):
    """Cursor immediately preceding this accepted turn, stable across retries."""

    turn_id: str
    cursor: int


async def require_text(db, session_id):
    session = await db.get(ExperimentSession, session_id)
    if session is None:
        raise HTTPException(404, "target_not_found")
    if session.lab_type != "text":
        raise HTTPException(400, "experiment_session_type_invalid")


async def snapshot(db, session_id, page, page_size):
    """Hold the session writer lock while reading the history and its event cursor."""
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(ExperimentSession).where(ExperimentSession.id == session_id)
                         .values(updated_at=ExperimentSession.updated_at))
    await db.get(ExperimentSession, session_id, with_for_update=True)
    await require_text(db, session_id)
    cursor = await db.scalar(select(func.max(ExperimentSessionEvent.cursor)).where(ExperimentSessionEvent.session_id == session_id))
    snapshot = InteractionSnapshot(session_id=session_id, cursor=cursor or 0, capabilities=("snapshot", "send", "events", "stop"))
    messages = await read_experiment_page(db, session_id, page, page_size)
    await _restore_prefixes(db, session_id, messages)
    return messages, snapshot


async def _restore_prefixes(db, session_id, messages):
    """仅重建本页未结束试模的前缀，终态可能在别页，旧记录仍保留消息内快照。"""
    users = {row.payload['interaction_run_id']: row for row in messages
             if row.role == 'user' and row.payload.get('interaction_run_id') and 'partial_text' not in row.payload}
    for row in messages:
        if row.role == 'assistant':
            users.pop(row.payload.get('interaction_run_id'), None)
    if not users:
        return
    event = ExperimentSessionEvent
    finished = select(event.turn_id).where(
        event.session_id == session_id, event.turn_id.in_(users),
        event.kind.in_(('turn.completed', 'turn.failed', 'turn.stopped')))
    updates = await db.execute(select(event.turn_id, event.payload).where(
        event.session_id == session_id, event.turn_id.in_(users), event.turn_id.not_in(finished),
        event.kind == 'message.updated',
    ).order_by(event.cursor))
    prefixes = {}
    for turn_id, payload in updates:
        if 'text_delta' in payload:
            prefixes.setdefault(turn_id, []).append(payload['text_delta'])
        else:
            prefixes[turn_id] = [payload['text']]
    for turn_id, pieces in prefixes.items():
        users[turn_id].payload['partial_text'] = ''.join(pieces)


async def snapshot_active_turn_ids(db, session_id):
    active = await active_text_run_ids(session_id)
    if not active:
        return []
    # 受理事务回滚后，即使进程仍有运行对象，也不能据此永久阻止清空。
    accepted = set(await db.scalars(select(ExperimentSessionEvent.turn_id).where(
        ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.turn_id.in_(active),
        ExperimentSessionEvent.kind == 'turn.accepted',
    )))
    finished = set(await db.scalars(select(ExperimentSessionEvent.turn_id).where(
        ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.turn_id.in_(active),
        ExperimentSessionEvent.kind.in_(('turn.completed', 'turn.failed', 'turn.stopped')),
    )))
    return [turn_id for turn_id in active if turn_id in accepted and turn_id not in finished]


async def _restore_accepted_events(db, session_id, task_id, saved_events):
    """Publish a terminal legacy text run using the durable messages already on record."""
    kinds = {
        StreamEventType.accepted: 'turn.accepted',
        StreamEventType.delta: 'message.updated',
        StreamEventType.completed: 'turn.completed',
        StreamEventType.error: 'turn.failed',
        StreamEventType.cancelled: 'turn.stopped',
    }
    accepted = None
    for event in saved_events:
        committed = await append_session_event(
            db, session_id, task_id, kinds[event.event], event.data.model_dump(mode='json'))
        if event.event == StreamEventType.accepted:
            accepted = committed.cursor
    return accepted


async def send(db, session_id, body, idempotency_key):
    result = await admit_text_interaction(db, session_id, body, idempotency_key)
    try:
        cursor = await db.scalar(select(ExperimentSessionEvent.cursor).where(
            ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.turn_id == result.task_id,
            ExperimentSessionEvent.kind == "turn.accepted"))
        if cursor is None and result.saved_events and getattr(result.saved_events[-1].data, "error", None) and (
            result.saved_events[-1].data.error.code == "stream_result_unknown"
        ):
            raise HTTPException(409, "TEXT_LAB_STREAM_RESULT_UNKNOWN")
        if cursor is None and result.saved_events:
            cursor = await _restore_accepted_events(db, session_id, result.task_id, result.saved_events)
        if cursor is None:
            raise HTTPException(409, "TEXT_LAB_STREAM_RESULT_UNKNOWN")
        await db.commit()
    except BaseException:
        if result.start:
            await abandon_text_admission(result.task_id)
        raise
    if result.start:
        job = asyncio.create_task(stream_text_run(result.task_id))
        _executions.add(job)
        job.add_done_callback(_executions.discard)
    return TextTrialReceipt(turn_id=result.task_id, cursor=cursor - 1)
