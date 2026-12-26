"""M-04 通过 S02a 原入口观察同进程重领和跨进程接管。"""

import asyncio
import json
import os
import signal
import sys
from threading import Event

import pymysql

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import RESULT, TEXT, stop, wait_for, workload


async def reclaim():
    """仅在可靠保存之后中断第一次作业，原 Worker 再次维护队列并领取。"""
    from app.services.chapters.simplification import validate_simplification
    from app.services.task_claim import maintain_queue
    from app.task_worker import TaskWorker

    class Interrupted(BaseException):
        pass

    def interrupt(frame, event, _value):
        if event == "call" and frame.f_code is validate_simplification.__code__:
            raise Interrupted

    worker = TaskWorker()
    sys.setprofile(interrupt)
    await worker.tick()
    first, = await asyncio.gather(*worker.jobs.values(), return_exceptions=True)
    sys.setprofile(None)
    assert isinstance(first, Interrupted)
    await maintain_queue(worker.sessions, restart=worker.worker_id)
    await worker.tick()
    assert len(worker.jobs) == 1, "同进程未重新领取"
    await asyncio.gather(*worker.jobs.values())


def run():
    release = Event()
    waiting = Event()

    def answer(_payload):
        if waiting.is_set():
            assert release.wait(35)
        return "success"

    with workload(answer, mysql=True) as (client, _, requests, launch):
        url = isolated_mysql_url(os.environ[TARGET_ENV])

        def state(identity):
            with pymysql.connect(**url.translate_connect_args(username="user")) as db, db.cursor() as cursor:
                cursor.execute("SELECT worker_instance_id, execution_progress FROM tasks WHERE id=%s", (identity,))
                owner, raw = cursor.fetchone()
                return owner, json.loads(raw)

        def submit(key):
            body = dict(request_id=key, script_text=TEXT, chapter_id="chapter")
            response = client.post("/api/v1/text/simplification/tasks", json=body)
            return response.raise_for_status().json()["data"]["task_id"]

        def result(identity):
            return client.get(f"/api/v1/film/tasks/{identity}/result").raise_for_status().json()["data"]

        def source():
            path = "/api/v1/studio/chapters/chapter"
            return [client.get(path + suffix).raise_for_status().json()["data"] for suffix in ("", "/history")]

        before = source()
        task = submit("same")
        assert launch(interrupt="simplification-reclaim").wait(timeout=50) == 0
        owner, saved = state(task)
        call, = saved["calls"].values()
        assert owner and call["ref"]["owner"] != owner
        assert result(task)["result"] == RESULT and len(requests) == 1
        print(task, call["ref"]["owner"], owner)

        task = submit("fork")
        assert launch(interrupt="simplification-received").wait(timeout=40) == 81
        previous, original = state(task)
        worker = launch(interrupt="simplification-fork")
        wait_for(worker, lambda: os.waitpid(worker.pid, os.WNOHANG | os.WUNTRACED)[0])
        try:
            with pymysql.connect(**url.translate_connect_args(username="user")) as db, db.cursor() as cursor:
                cursor.execute("UPDATE tasks SET execution_progress=json_set(execution_progress,"
                               "'$.layers.operation.settled.requests',2) WHERE id=%s", (task,))
                db.commit()
        finally:
            worker.send_signal(signal.SIGCONT)
        wait_for(worker, lambda: result(task)["status"] in {"succeeded", "failed"})
        stop(worker)
        owner, fork = state(task)
        assert not result(task)["result"] and result(task)["error_code"] == "execution_progress_invalid", result(task)
        assert owner != previous and fork["received"] == original["received"]
        assert fork["layers"]["operation"]["settled"]["requests"] == 2 and len(requests) == 2
        print(task, previous, owner, result(task)["error_code"])

        waiting.set()
        task = submit("overlap")
        old = launch(interrupt="late")
        wait_for(old, lambda: len(requests) == 3)
        previous, pending = state(task)
        current = launch(interrupt="simplification-pause")
        wait_for(current, lambda: os.waitpid(current.pid, os.WNOHANG | os.WUNTRACED)[0])
        try:
            owner, acquired = state(task)
            assert owner != previous and pending == acquired
            release.set()
            assert old.wait(timeout=15) == 82
            assert result(task)["status"] == "running", result(task)
        finally:
            release.set()
            current.send_signal(signal.SIGCONT)
        wait_for(current, lambda: result(task)["status"] == "failed")
        final = result(task)
        assert not final["result"] and len(requests) == 3
        owner_after, saved = state(task)
        assert owner_after == owner and "received" not in saved
        call, = saved["calls"].values()
        assert call["ref"]["owner"] == previous and call["status"] == "late", call
        for layer in saved["layers"].values():
            assert layer["settled"] == dict(requests=1, input=120, output=30)
        assert submit("overlap") == task and result(task) == final and source() == before
        assert "validation" not in next(iter(saved["requests"].values()))
        print(task, previous, owner, final["error_code"])


if __name__ == "__main__":
    run()
