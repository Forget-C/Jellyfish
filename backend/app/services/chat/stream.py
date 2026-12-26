"""Replay committed session events in order using short read transactions."""
import asyncio

from anyio import CancelScope
from fastapi.responses import StreamingResponse

from app.services.chat.public_events import public_event
from app.services.event_access import guarded_events


async def session_event_stream(read_page, after, *, follow):
    """Read the first page before sending response headers so access errors propagate."""
    first = await read_page(after)

    async def frames():
        cursor = after
        page = first
        idle_polls = 0
        while True:
            for event in page:
                cursor = event.cursor
                data = public_event(event).model_dump_json(exclude_unset=True)
                yield f'id: {cursor}\nevent: {event.type}\ndata: {data}\n\n'
            if not page:
                if not follow:
                    return
                idle_polls += 1
                if idle_polls % 20 == 0:
                    yield ': keep-alive\n\n'
                await asyncio.sleep(.5)
            # 断开时允许正在读取的一页归还连接，等待与事件发送仍可取消。
            with CancelScope(shield=True):
                page = await read_page(cursor)

    return StreamingResponse(guarded_events(frames()), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})
