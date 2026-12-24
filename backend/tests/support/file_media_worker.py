"""在 file_media_access 的同一隔离环境中，用受控主体启动实际任务 Worker。"""

import asyncio
import os
import signal
from pathlib import Path

from starlette.requests import Request

from app.task_worker import TaskWorker, close_db
from tests.support.file_media_access import BrowserIdentity, BrowserPolicy, browser_app


async def main():
    """复用浏览器入口的环境检查、成员解析与动态项目授权。"""
    browser_app()
    worker = TaskWorker(
        identity_provider=BrowserIdentity(Request({"type": "http", "headers": []})),
        policy=BrowserPolicy(Path(os.environ["SYNTH_GRANTS"])),
    )
    for sig in (signal.SIGINT, signal.SIGTERM):
        asyncio.get_running_loop().add_signal_handler(sig, worker.stopping.set)
    try:
        await worker.run()
    finally:
        await close_db()


if __name__ == "__main__":
    asyncio.run(main())
