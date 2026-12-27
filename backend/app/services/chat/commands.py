"""Admission, receipt lookup, and replay for bound chat sessions."""
from fastapi import HTTPException

from app.core.contracts.generation import GenerationModality
from app.schemas.chat import ChatSessionSnapshot, ChatTurnReceipt
from app.services.chat import laboratory
from app.services.chat.admission import admit_turn
from app.services.chat.snapshots import session_snapshot
from app.services.directing.storyboard_dialogue import answer_storyboard
from app.services.generation_canvas.assistant import CanvasAssistant
from app.services.studio import text_trials
from app.services.studio.experiment_interaction import find_media_request
from app.services.studio.media_trials import submit_media_trial
from app.services.studio.session_events import turn_replay_cursor


async def compact(db, session_id, owner, conversation_generation=0) -> bool:
    """Dispatch manual context compaction to profiles that expose the capability."""
    kind, project = owner
    if kind == 'canvas':
        return await CanvasAssistant(db, project or '').compact(session_id, conversation_generation=conversation_generation)
    if kind == 'chat':
        return await laboratory.compact(db, session_id, conversation_generation=conversation_generation)
    raise HTTPException(404, 'Chat session does not support compaction')


async def reset(db, session_id, owner, conversation_generation) -> ChatSessionSnapshot:
    """Return the new bound conversation only after scoped cleanup and event publication."""
    kind, project = owner
    if kind == 'canvas':
        await CanvasAssistant(db, project or '').reset(session_id, conversation_generation=conversation_generation)
    elif kind == 'chat':
        await laboratory.reset(db, session_id, conversation_generation=conversation_generation)
    else:
        raise HTTPException(404, 'Chat session does not support reset')
    return await session_snapshot(db, owner, session_id, 1, 50)


async def _admit_canvas(db, project, session_id, generation, command, *, answer_to=None):
    """只有新受理的轮次才推进后续指令，重放不触发执行。"""
    async def execute_canvas(worker_db, accept):
        assistant = CanvasAssistant(worker_db, project or '')
        admitted = False

        def accepted(cursor):
            nonlocal admitted
            admitted = True
            accept(cursor)

        if answer_to is None:
            await assistant.send(session_id, command, on_accepted=accepted, conversation_generation=generation)
        else:
            await assistant.answer(session_id, answer_to, command, on_accepted=accepted, conversation_generation=generation)
        if admitted:
            await assistant.drain_queue(session_id, generation)

    return await admit_turn(db.access.sessions(), execute_canvas)


async def send(db, session_id, owner, command, idempotency_key, conversation_generation=0):
    """Return the committed receipt while leaving any admitted execution detached."""
    kind, project = owner
    if kind == 'canvas':
        turn_id = command.request_id
        await db.rollback()
        cursor = await _admit_canvas(db, project, session_id, conversation_generation, command)
        if cursor is None:
            cursor = await CanvasAssistant(db, project or '').turn_replay_cursor(session_id, turn_id)
    elif kind == 'chat':
        turn_id = command.request_id
        await db.rollback()
        await admit_turn(db.access.sessions(), lambda worker_db, accept: laboratory.send(
            worker_db, session_id, command, on_accepted=accept, conversation_generation=conversation_generation))
        cursor = await turn_replay_cursor(db, session_id, turn_id)
    elif kind == 'text':
        receipt = await text_trials.send(db, session_id, command, idempotency_key)
        turn_id, cursor = receipt.turn_id, receipt.cursor
    else:
        await submit_media_trial(db, session_id, GenerationModality(kind), command, idempotency_key)
        turn_id = idempotency_key
        cursor = await turn_replay_cursor(db, session_id, turn_id)
    return ChatTurnReceipt(session_id=session_id, turn_id=turn_id, cursor=cursor)


async def media_request_receipt(db, session_id: str, request_id: str) -> ChatTurnReceipt | None:
    """Return the original receipt without reading current task state or admitting work."""
    if await find_media_request(db, session_id, request_id) is None:
        return None
    cursor = await turn_replay_cursor(db, session_id, request_id)
    return ChatTurnReceipt(session_id=session_id, turn_id=request_id, cursor=cursor)


async def answer(db, session_id, turn_id, owner, command, conversation_generation=0):
    """Resume a paused turn, admit an authorized successor, or replay the answer receipt."""
    kind, project = owner
    if kind == 'storyboard':
        turn_id, cursor = await answer_storyboard(db, session_id, turn_id, command)
        return ChatTurnReceipt(session_id=session_id, turn_id=turn_id, cursor=cursor)
    await db.rollback()
    if kind == 'canvas':
        cursor = await _admit_canvas(db, project, session_id, conversation_generation, command, answer_to=turn_id)
        if cursor is None:
            turn_id, cursor = await CanvasAssistant(db, project or '').answer_replay(session_id, turn_id, command)
        elif isinstance(cursor, tuple):
            turn_id, cursor = cursor
    elif kind == 'chat':
        cursor = await admit_turn(db.access.sessions(), lambda worker_db, accept: laboratory.answer_turn(
            worker_db, session_id, turn_id, command, on_accepted=accept, conversation_generation=conversation_generation))
    else:
        raise HTTPException(404, 'Chat session does not accept answers')
    return ChatTurnReceipt(session_id=session_id, turn_id=turn_id, cursor=cursor)
