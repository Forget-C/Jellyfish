"""Compose the public checkpoint from one profile's committed history."""
from app.schemas.chat import ChatSessionSnapshot, TrialChatHistory
from app.services.chat import laboratory
from app.services.chat.admission import admit_turn
from app.services.directing.storyboard_dialogue import storyboard_conversation_snapshot, storyboard_session
from app.services.generation_canvas.assistant import CanvasAssistant
from app.services.studio import text_trials
from app.services.studio.media_trials import media_snapshot


async def canvas_snapshot(db, session_id, project_id):
    """Read the canvas's committed view using the normal history projection."""
    return await CanvasAssistant(db, project_id).history(session_id)


async def stop_canvas_snapshot(db, session_id, project_id, turn_id, conversation_generation=0):
    """Stop the turn before reporting its authoritative history and event position."""
    await CanvasAssistant(db, project_id).stop(session_id, turn_id, conversation_generation=conversation_generation)
    await db.flush()
    history = await canvas_snapshot(db, session_id, project_id)
    if history.queue and not history.pending_request:
        # 等待答复期间没有活动执行者。先提交停止回执，再让原排队指令按序受理。
        await db.commit()

        async def resume_queue(worker_db, accept):
            accept()
            await CanvasAssistant(worker_db, project_id).drain_queue(session_id, conversation_generation)

        await admit_turn(db.access.sessions(), resume_queue)
    return history


async def session_snapshot(db, owner, session_id, page, page_size):
    """Read history and its SSE cursor from the same session projection."""
    kind, project = owner
    if kind == 'storyboard':
        task = await storyboard_session(db, session_id)
        cursor, history = await storyboard_conversation_snapshot(db, task)
        return ChatSessionSnapshot(kind=kind, session_id=session_id, cursor=cursor,
                                   capabilities=('observe', 'answer'), history=history)
    if kind in ('text', 'image', 'video'):
        read_snapshot = text_trials.snapshot if kind == 'text' else media_snapshot
        messages, checkpoint = await read_snapshot(db, session_id, page, page_size)
        active = await text_trials.snapshot_active_turn_ids(db, session_id) if kind == 'text' else None
        return ChatSessionSnapshot(kind=kind, **checkpoint.model_dump(),
                                   history=TrialChatHistory(messages=messages, active_turn_ids=active))
    history = (await canvas_snapshot(db, session_id, project or '') if kind == 'canvas'
               else await laboratory.snapshot(db, session_id))
    return ChatSessionSnapshot(kind=kind, session_id=session_id, cursor=history.cursor,
                               capabilities=history.capabilities, conversation_generation=history.conversation_generation,
                               history=history)
