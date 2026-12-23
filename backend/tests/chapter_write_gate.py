"""浏览器发出第一份请求后才放行第二份。只观察锁等待，业务结果由 HTTP 核对。"""
import asyncio
import os
import sys

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from tests.isolated_mysql import isolated_mysql_url


async def wait_for_pair(target, chapter_id, notify):
    url = isolated_mysql_url(target)
    if url.host != '127.0.0.1':
        raise ValueError('Use a local, dedicated MySQL instance')
    engine = create_async_engine(url)
    try:
        async with engine.begin() as gate:
            await gate.execute(text('SELECT id FROM chapters WHERE id=:id FOR UPDATE'), {'id': chapter_id})
            notify('ready')
            async with asyncio.timeout(12):
                for count in (1, 2):
                    while await gate.scalar(text("""
                        SELECT COUNT(DISTINCT w.requesting_thread_id)
                        FROM performance_schema.data_lock_waits w
                        JOIN performance_schema.threads t ON w.blocking_thread_id=t.thread_id
                        WHERE t.processlist_id=CONNECTION_ID()
                    """)) != count:
                        await asyncio.sleep(.01)
                    notify(count)
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(wait_for_pair(os.environ['CANVAS_BROWSER_DATABASE_URL'], sys.argv[1],
                              lambda step: print(step, flush=True)))
