"""在隔离 SQLite 中模拟下一次模型预占提交前中断。"""
import asyncio
from contextlib import closing
import sqlite3
from threading import Event

from sqlalchemy import event


def interrupt_next_request(client, completed, *, before_save=False):
    """返回等待中断并解除故障的协程函数。已有工具回执不随预占回滚。"""
    engine = client.canvas_sessions.kw['bind'].sync_engine
    interrupted = Event()
    condition = ("json_type(NEW.payload, '$._chat_tool_results') IS NOT NULL" if before_save else
                 f"(SELECT count(*) FROM json_each(NEW.payload, '$._execution_progress.requests')) = {completed + 1}")
    with closing(sqlite3.connect(engine.url.database)) as db:
        db.execute(f"""CREATE TRIGGER block_reservation BEFORE UPDATE OF payload ON experiment_messages
            WHEN NEW.role='user'
            AND {condition}
            BEGIN SELECT RAISE(ABORT, 'reservation interrupted'); END""")

    @event.listens_for(engine, 'handle_error')
    def notice_abort(context):
        if 'reservation interrupted' in str(context.original_exception):
            interrupted.set()

    async def wait():
        assert await asyncio.to_thread(interrupted.wait, 6)
        event.remove(engine, 'handle_error', notice_abort)
        with closing(sqlite3.connect(engine.url.database)) as db:
            db.execute("DROP TRIGGER block_reservation")

    return wait
