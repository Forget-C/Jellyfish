"""Editable queue entries serialized with the owning conversation."""

from fastapi import HTTPException
from sqlalchemy import select

from app.models.canvas_assistant import CanvasAssistantQueuedMessage, CanvasAssistantTurn
from app.services.chat.admission import command_digest
from app.services.generation_canvas.assistant_execution import require_new_intent
from app.schemas.canvas_assistant import CanvasAssistantQueueItem
from app.services.generation_canvas.assistant_events import publish_queue_event


def queue_item(entry: CanvasAssistantQueuedMessage) -> CanvasAssistantQueueItem:
    """Read stable queue identity, content and any assigned turn identity."""
    return CanvasAssistantQueueItem(
        request_id=entry.request_id, message={'text': entry.command['text']}, state=entry.state, turn_id=entry.turn_id,
    )


async def pending_queue(db, canvas_id: str) -> list[CanvasAssistantQueuedMessage]:
    """List in-order messages that can still be processed or resumed."""
    return list(await db.scalars(select(CanvasAssistantQueuedMessage).where(
        CanvasAssistantQueuedMessage.canvas_id == canvas_id,
        CanvasAssistantQueuedMessage.state.in_(('queued', 'admitted')),
    ).order_by(CanvasAssistantQueuedMessage.position)))


async def require_queue_entry(db, canvas_id: str, request_id: str) -> CanvasAssistantQueuedMessage:
    """Resolve a queue entry under the session lock held by the caller."""
    entry = await db.get(CanvasAssistantQueuedMessage, (canvas_id, request_id))
    if entry is None:
        raise HTTPException(404, 'Canvas assistant queue item not found')
    return entry


async def complete_queued_turn(db, session, turn_id: str) -> None:
    """Complete the admitted entry in the same transaction as its turn."""
    entry = await db.scalar(select(CanvasAssistantQueuedMessage).where(
        CanvasAssistantQueuedMessage.canvas_id == session.canvas_id,
        CanvasAssistantQueuedMessage.turn_id == turn_id,
        CanvasAssistantQueuedMessage.state == 'admitted',
    ))
    if entry is not None:
        entry.state = 'completed'
        publish_queue_event(db, session, queue_item(entry), 'queue.completed')


async def enqueue_message(db, session, command, turns):
    """只接收当前执行者明确排到下一轮的独立指令，保留撤回后的请求身份。"""
    canvas_id = session.canvas_id
    user_id = db.access.principal.user.user_id
    digest = command_digest(command)
    entry = await db.get(CanvasAssistantQueuedMessage, (canvas_id, command.request_id))
    if entry:
        if entry.command.get('_owner') != user_id:
            raise HTTPException(403, 'Not your queued message')
        if entry.request_digest != digest:
            raise HTTPException(409, 'Queue request already used')
        return queue_item(entry)
    pending = session.pending_request
    if not pending or pending.get('failure_reply'):
        raise HTTPException(409, 'No active assistant turn')
    if pending.get('initiator_user_id') != user_id:
        raise HTTPException(403, 'Not your active turn')
    if command.retry or command.submit_preview_id or command.conflict_retry:
        raise HTTPException(422, 'Only independent messages can be queued')
    if pending['command']['request_id'] == command.request_id or await db.get(CanvasAssistantTurn, (canvas_id, command.request_id)):
        raise HTTPException(409, 'Turn request already used')
    request = command.model_dump(mode='json')
    require_new_intent(request, pending, turns, session.compaction)
    for waiting in await pending_queue(db, canvas_id):
        require_new_intent(request, {'command': {k: v for k, v in waiting.command.items() if not k.startswith('_')}}, ())
    entry = CanvasAssistantQueuedMessage(
        canvas_id=canvas_id, request_id=command.request_id, state='queued', position=session.event_cursor + 1,
        request_digest=digest, command={**request, '_owner': user_id, '_approval': session.approval_revision},
    )
    db.add(entry)
    publish_queue_event(db, session, queue_item(entry), 'queue.added')
    return queue_item(entry)


async def remove_message(db, session, request_id, kind='queue.removed'):
    """撤回与出队共用会话锁，已受理的轮次只能通过原停止入口结束。"""
    entry = await require_queue_entry(db, session.canvas_id, request_id)
    if entry.command.get('_owner') != db.access.principal.user.user_id:
        raise HTTPException(403, 'Not your queued message')
    if entry.state == 'queued':
        entry.state = 'removed'
        publish_queue_event(db, session, queue_item(entry), kind)
    elif entry.state != 'removed':
        raise HTTPException(409, 'Already admitted')
    return queue_item(entry)
