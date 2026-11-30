"""Project task-bound storyboard decisions through shared chat sessions."""

from fastapi import HTTPException

from app.models.task import Task
from app.schemas.interaction import ChatToolCall, InteractionEvent
from app.schemas.storyboard_interaction import StoryboardHistory
from app.services.directing.scene_canvas import SceneCanvasService
from app.services.task_service import AWAITING_STORYBOARD_ANSWER, TaskService


def is_storyboard_session(task):
    """Only an admitted interactive new-canvas task can receive these commands."""
    return (task is not None and task.kind == 'directing_storyboard' and task.target_type == 'directing_sequence'
            and 'interactive_initial_revision' in task.input_snapshot)


async def storyboard_session(db, task_id):
    """Resolve the owning project and scene using the ordinary task boundary."""
    task = await db.get(Task, task_id)
    if not is_storyboard_session(task):
        raise HTTPException(404, 'Chat session not found')
    return task


async def answer_storyboard(db, session_id, turn_id, command):
    """Commit the answer and make the same task eligible for Worker execution."""
    if turn_id != session_id:
        raise HTTPException(404, 'Chat turn not found')
    task = await storyboard_session(db, session_id)
    scene, _ = await SceneCanvasService(db, task.project_id)._scene(  # pylint: disable=protected-access
        task.input_snapshot['chapter_id'], task.target_id, lock=True)
    return await TaskService(db).answer_storyboard_question(task.id, command, current_scene=scene.is_current)


def storyboard_snapshot(task):
    """Read history and its cursor from a single committed task row."""
    state = task.storyboard_interaction or {}
    events = state.get('events', [])
    pending = state.get('pending') if task.stage == AWAITING_STORYBOARD_ANSWER else None
    calls = {event['payload']['id']: event['payload'] for event in events if event['type'].startswith('tool.')}
    return len(events), StoryboardHistory(pending_question=pending, tool_calls=list(calls.values()),
        messages=[event['payload'] for event in events if event['type'] == 'storyboard.message'])


async def storyboard_event_page(db, task_id, after):
    """Read persisted public events without exposing task checkpoint fields."""
    task = await storyboard_session(db, task_id)
    events = (task.storyboard_interaction or {}).get('events', [])
    return [InteractionEvent(session_id=task_id, turn_id=task_id, cursor=cursor, type=event['type'],
                             payload=ChatToolCall.model_validate(event['payload']) if event['type'].startswith('tool.') else event['payload'])
            for cursor, event in enumerate(events[after:after + 100], start=after + 1)]
