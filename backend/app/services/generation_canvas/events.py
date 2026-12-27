"""画布提交有序事件；调用方持有事务，Task 事实路径先锁 Task 再锁事件头。"""
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.generation_canvas import CanvasEvent, CanvasEventHead, GenerationCanvas

TERMINAL = frozenset({'succeeded', 'failed', 'cancelled', 'blocked'})


async def lock_event_canvas(db: AsyncSession, canvas_id: str) -> None:
    """事件外键检查需要画布共享锁，Worker 与受理都应先锁画布再锁事件头。"""
    if db.get_bind().dialect.name == 'mysql':
        await db.scalar(select(GenerationCanvas.id).where(GenerationCanvas.id == canvas_id)
                        .with_for_update(read=True))


async def event_head(db: AsyncSession, canvas_id: str) -> CanvasEventHead:
    """锁持有至调用方提交，使游标分配顺序等于可观察提交顺序。"""
    row = await db.scalar(select(CanvasEventHead).where(CanvasEventHead.canvas_id == canvas_id)
                          .with_for_update().execution_options(populate_existing=True))
    if row is None:
        raise HTTPException(404, 'Canvas not found')
    return row


async def append_event(db, head, kind, *, node=None, run_id=None, payload=None):
    """只写数据库，提交前事件对其他连接不可见。"""
    head.cursor += 1
    envelope = {'version': 1, 'cursor': head.cursor, 'type': kind, 'canvas_id': head.canvas_id,
                'run_id': node.run_id if node else run_id, 'node_id': node.id if node else None,
                'payload': payload or {}}
    db.add(CanvasEvent(canvas_id=head.canvas_id, cursor=head.cursor, envelope=envelope))
    await db.flush()

