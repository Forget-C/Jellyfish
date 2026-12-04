"""Project task-bound storyboard decisions through shared chat sessions."""

from fastapi import HTTPException

from app.core.contracts.task import TERMINAL_TASK_STATUSES, TaskStatus
from app.models.task import Task
from app.schemas.interaction import ChatToolCall, InteractionEvent
from app.schemas.storyboard_interaction import StoryboardDialogueMessage, StoryboardHistory
from app.services.chapters.explanations import explanation_basis, source_version
from app.services.directing.scene_canvas import SceneCanvasService
from app.services.directing.shooting_explanations import scene_shooting_notes
from app.services.directing.storyboard_structure import user_structure_issues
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
    scene, chapter = await SceneCanvasService(db, task.project_id)._scene(  # pylint: disable=protected-access
        task.input_snapshot['chapter_id'], task.target_id, lock=True)
    current_scene = await storyboard_source_matches(db, task, scene, chapter)
    return await TaskService(db).answer_storyboard_question(task.id, command, current_scene=current_scene)


async def storyboard_source_matches(db, task, scene, chapter):
    """Compare the frozen creative evidence under the caller's scene lock."""
    args = task.input_snapshot['run_args']
    return (scene.is_current and args['source_version'] == source_version(chapter.raw_text)
            and (args['source_start'], args['script_text']) == (scene.source_start, scene.source_text)
            and args['source_explanations'] == explanation_basis(chapter)['items']
            and args['shooting_notes'] == await scene_shooting_notes(db, scene))


def storyboard_snapshot(task):
    """Read history and its cursor from a single committed task row."""
    state = task.storyboard_interaction or {}
    events = state.get('events', [])
    pending = state.get('pending') if task.stage == AWAITING_STORYBOARD_ANSWER else None
    calls = {event['payload']['id']: event['payload'] for event in events if event['type'].startswith('tool.')}
    answers = state.get('answers', {})
    messages = [_answered_message(event['payload'], answers) for event in events if event['type'] == 'storyboard.message']
    if not state and task.status in TERMINAL_TASK_STATUSES:
        # Tasks completed before dialogue storage still have their original domain result.
        result = task.result or {}
        text = task.error_message or result.get('application_error')
        if not text:
            saved = task.status == TaskStatus.succeeded and result.get('review_state') == 'passed' and not (
                task.input_snapshot.get('review_exact_plan') or task.input_snapshot.get('review_targeted_repair'))
            text = '分镜已通过审查并保存。' if saved else '分镜尚未写入画布，请核对处理结果。'
        messages.append(StoryboardDialogueMessage(id=task.id, role='assistant', text=text))
    return len(events), StoryboardHistory(pending_question=pending, tool_calls=list(calls.values()), messages=messages)


async def storyboard_conversation_snapshot(db, task):
    """Prepend committed replies from retries in this canvas, keeping the active cursor task-local."""
    cursor, history = storyboard_snapshot(task)
    preceding = []
    seen = {task.id}
    retry_of = task.retry_of_task_id
    while retry_of and retry_of not in seen:
        previous = await db.get(Task, retry_of)
        if (not is_storyboard_session(previous) or previous.project_id != task.project_id
                or previous.target_id != task.target_id
                or previous.input_snapshot['canvas_id'] != task.input_snapshot['canvas_id']):
            break
        seen.add(previous.id)
        _, earlier = storyboard_snapshot(previous)
        saved = (previous.result or {}).get('storyboard_structure') or {}
        args = previous.input_snapshot['run_args']
        if earlier.messages and previous.status == TaskStatus.failed and saved.get('draft'):
            issues = user_structure_issues(saved, args['objects'], source_text=args['script_text'])
            details = [issue['explanation'] for issue in issues if issue['title'] not in ('待定位的问题', '需要调整处理方式')]
            if details:
                outcome = earlier.messages[-1]
                earlier.messages[-1] = outcome.model_copy(update={'result_details': [*outcome.result_details, *details]})
        preceding.append(earlier.messages)
        retry_of = previous.retry_of_task_id
    history.messages = [message for attempt in reversed(preceding) for message in attempt] + history.messages
    return cursor, history


def _answered_message(payload, answers):
    if payload['role'] == 'user' and (answer := answers.get(payload.get('question_id'))):
        return {**payload, 'answered_question': answer['question']}
    return payload


async def storyboard_event_page(db, task_id, after):
    """Read persisted public events without exposing task checkpoint fields."""
    task = await storyboard_session(db, task_id)
    state = task.storyboard_interaction or {}
    events = state.get('events', [])
    answers = state.get('answers', {})
    page = []
    for cursor, event in enumerate(events[after:after + 100], start=after + 1):
        kind, payload = event['type'], event['payload']
        if kind.startswith('tool.'):
            payload = ChatToolCall.model_validate(payload)
        elif kind == 'storyboard.message':
            payload = _answered_message(payload, answers)
        page.append(InteractionEvent(session_id=task_id, turn_id=task_id, cursor=cursor, type=kind, payload=payload))
    return page
