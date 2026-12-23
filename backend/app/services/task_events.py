"""Committed public task events and cursor-based SSE replay."""

import asyncio
from collections.abc import AsyncIterator

from anyio import CancelScope
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.task import TASK_STATUS_EVENT, TERMINAL_TASK_STATUSES
from app.core.tenant_access import TenantAccess
from app.models.task import Task, TaskEvent
from app.schemas.task import TaskEventRead
from app.services.event_access import event_reader
from app.services.task_queries import TaskQueries, status_view

PAGE_SIZE = 64
POLL_INTERVAL = 0.25


def append_task_event(db: AsyncSession, task: Task, event_type: str, payload: dict) -> None:
    """Append in the caller's transaction while it owns the task row."""
    task.event_cursor += 1
    db.add(TaskEvent(task_id=task.id, cursor=task.event_cursor, type=event_type, payload=payload))


def append_task_status(db: AsyncSession, task: Task) -> None:
    """Project the same public facts as the status endpoint."""
    append_task_event(db, task, TASK_STATUS_EVENT, status_view(task).model_dump(mode="json"))


def _encode(event: TaskEventRead) -> str:
    return f"id: {event.cursor}\nevent: {event.type}\ndata: {event.model_dump_json()}\n\n"


async def stream_task_events(
    access: TenantAccess, task_id: str, cursor: int | None,
) -> AsyncIterator[str]:
    """Release each read transaction before delivering events to the client."""
    initial = cursor is None
    cursor = cursor or 0
    while True:
        # An SSE disconnect can cancel the request while the connection is being acquired.
        with CancelScope(shield=True):
            async with event_reader(access) as db:
                status, head = await TaskQueries(db).event_head(task_id)
                rows = list(await db.scalars(select(TaskEvent).where(
                    TaskEvent.task_id == task_id, TaskEvent.cursor > cursor, TaskEvent.cursor <= head,
                ).order_by(TaskEvent.cursor).limit(PAGE_SIZE))) if head > cursor else []
        if initial and head == 0:
            yield _encode(TaskEventRead(task_id=task_id, cursor=0, type=TASK_STATUS_EVENT, payload=status.model_dump(mode="json")))
        initial = False
        for row in rows:
            cursor = row.cursor
            yield _encode(TaskEventRead.model_validate(row, from_attributes=True))
        if cursor >= head and status.status in TERMINAL_TASK_STATUSES:
            return
        if not rows:
            yield ": keep-alive\n\n"
            await asyncio.sleep(POLL_INTERVAL)
