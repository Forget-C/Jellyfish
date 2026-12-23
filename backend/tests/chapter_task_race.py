"""让两份相同的浏览器请求同时等待受理，用真实 HTTP 回执判断归属。"""
import asyncio
import json
import os
import sys

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from tests.isolated_mysql import isolated_mysql_url


async def submit_twice(port, body):
    url = isolated_mysql_url(os.environ['CANVAS_BROWSER_DATABASE_URL'])
    if url.host != '127.0.0.1':
        raise ValueError('Use a local, dedicated MySQL instance')
    engine = create_async_engine(url)
    try:
        async with httpx.AsyncClient(trust_env=False, timeout=12) as client:
            async with asyncio.TaskGroup() as group:
                async with engine.begin() as gate:
                    # 仅作调度。没有两个独立连接同时等待时，不能按并发通过。
                    await gate.execute(text('SELECT id FROM model_settings WHERE id=1 FOR UPDATE'))
                    endpoint = f'http://127.0.0.1:{port}/api/v1/text/idea/tasks'
                    pending = [group.create_task(client.post(endpoint, json=body)) for _ in range(2)]
                    async with asyncio.timeout(5):
                        while await gate.scalar(text("""
                            SELECT COUNT(DISTINCT w.requesting_thread_id)
                            FROM performance_schema.data_lock_waits w
                            JOIN performance_schema.threads t ON w.blocking_thread_id=t.thread_id
                            WHERE t.processlist_id=CONNECTION_ID()
                        """)) != 2:
                            assert not any(task.done() for task in pending), '受理请求未同时等待'
                            await asyncio.sleep(.01)
            return [task.result().raise_for_status().json()['data'] for task in pending]
    finally:
        await engine.dispose()


if __name__ == '__main__':
    print(json.dumps(asyncio.run(submit_twice(int(sys.argv[1]), json.load(sys.stdin)))))
