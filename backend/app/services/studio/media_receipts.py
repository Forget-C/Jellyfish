"""Project persisted generation facts into replayable public media task receipts."""
from collections import defaultdict

from sqlalchemy import select

from app.core.contracts.task import TaskStatus
from app.models.experiment_sessions import ExperimentMessage, ExperimentSession, ExperimentSessionEvent
from app.models.task import Task, TaskInput
from app.schemas.media_task import MediaArtifactRead, MediaReferenceRead, MediaTaskReceipt
from app.services.studio.experiment_messages import epoch_ms
from app.services.task_queries import TaskQueries


_MEDIA_EVENT = {
    TaskStatus.queued: 'task.accepted', TaskStatus.running: 'task.progress', TaskStatus.failed: 'task.failed',
    TaskStatus.cancelled: 'task.cancelled', TaskStatus.succeeded: 'task.completed',
}


async def recorded_media_task_receipt(db, session_id, turn_id, task_id, *, status=None, cursor=None):
    """Find a receipt as it was published, independently of the task's current state."""
    query = select(ExperimentSessionEvent.cursor, ExperimentSessionEvent.payload).where(
        ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.turn_id == turn_id,
        ExperimentSessionEvent.payload['task_id'].as_string() == task_id,
    )
    if cursor is not None:
        query = query.where(ExperimentSessionEvent.cursor == cursor)
    else:
        kind = _MEDIA_EVENT.get(status)
        if kind is None:
            return None
        query = query.where(ExperimentSessionEvent.kind == kind).order_by(ExperimentSessionEvent.cursor)
    row = (await db.execute(query.limit(1))).one_or_none()
    return (row.cursor, MediaTaskReceipt.model_validate(row.payload)) if row else None


async def media_task_receipts(db, results):
    """Batch-load public inputs and routing identity for media task history."""
    if not results:
        return {}
    # Extract only the public fields in SQL. The full snapshot includes execution credentials.
    rows = (await db.execute(select(
        Task.id, Task.input_snapshot['model_id'].as_string(), Task.input_snapshot['model_name'].as_string(),
        Task.input_snapshot['operation_input'], Task.created_at, Task.finished_at,
        Task.input_snapshot['execution_prompt'].as_string(),
    ).where(
        Task.id.in_(results), Task.kind.in_(('image_generation', 'video_generation')),
    ))).all()
    if not rows:
        return {}
    references = defaultdict(list)
    inputs = await db.scalars(select(TaskInput).where(TaskInput.task_id.in_([row.id for row in rows]))
                              .order_by(TaskInput.role_path, TaskInput.ordinal))
    for item in inputs:
        references[item.task_id].append(MediaReferenceRead(role=item.role_path, ordinal=item.ordinal, file_id=item.file_id))
    receipts = {}
    for task_id, model_id, model_name, parameters, accepted_at, finished_at, prompt in rows:
        result = results[task_id]
        receipts[task_id] = MediaTaskReceipt(
            task_id=task_id, model_id=model_id, model_name=model_name,
            parameters=parameters or {}, references=references[task_id],
            artifacts=[MediaArtifactRead(**item.model_dump()) for item in result.outputs
                       if item.media_type in ('image', 'video', 'audio')],
            accepted_at_ms=epoch_ms(accepted_at), finished_at_ms=epoch_ms(finished_at), execution_prompt=prompt,
            status=result.status, progress=result.progress, stage=result.stage, error=result.error,
            cancel_requested=result.cancel_requested, remote_cancellation=result.remote_cancellation,
        )
    return receipts


async def publish_media_fact(db, task_id, session_id, *, messages=None):
    """Persist a direct trial event in the same transaction as its task transition."""
    from app.services.studio.session_events import append_session_event

    message = await db.scalar(select(ExperimentMessage).join(
        ExperimentSession, ExperimentMessage.session_id == ExperimentSession.id,
    ).where(ExperimentMessage.task_id == task_id, ExperimentMessage.session_id == session_id,
            ExperimentSession.lab_type.in_(('image', 'video', 'chat'))))
    if message is None:
        return
    results = await TaskQueries(db).results([task_id])
    receipt = (await media_task_receipts(db, results))[task_id]
    turn_id = (message.payload or {}).get('turn_id') or (message.payload or {}).get('_interaction_request') or message.id
    kind = _MEDIA_EVENT[receipt.status]
    public = receipt.model_dump(mode='json')
    if messages is not None:
        public['messages'] = [item.model_dump(mode='json') for item in messages]
    if 'tool_call_id' in message.payload:
        public['tool_call_id'] = message.payload['tool_call_id']
    if receipt.artifacts and receipt.status == TaskStatus.succeeded:
        await append_session_event(db, session_id, turn_id, 'artifact.created', public)
    await append_session_event(db, session_id, turn_id, kind, public)
