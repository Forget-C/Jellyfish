"""M-03，每节点独立空库，直接核对公开任务、章节与外发。"""
import json
import os
import signal
from threading import Event

import pymysql
import pytest

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import wait_for, workload
from .controlled import CHAPTER
from .handover import passage
from .test_batches import call, feedback
from .test_mysql_budget import measured
from .test_mysql_submission import FORMAL, read

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
TEXT = '雨停了。'
ANSWER = json.dumps(dict(classifications=[passage(TEXT, '雨停了')]))


def database():
    return pymysql.connect(**isolated_mysql_url(os.environ[TARGET_ENV]).translate_connect_args(username='user'))


def state(identity):
    with database() as db, db.cursor() as cursor:
        cursor.execute('SELECT tenant_id, initiator_user_id, project_id, target_id, worker_instance_id, '
                       'execution_progress FROM tasks WHERE id=%s', (identity,))
        *subject, owner, raw = cursor.fetchone()
        return subject, owner, json.loads(raw)


def submit(client):
    client.patch(CHAPTER, json=dict(raw_text=TEXT, expected_basis_version=read(client, CHAPTER)['basis_version'])).raise_for_status()
    before = read(client, CHAPTER)
    body = dict(request_id='reclaim', basis_version=before['basis_version'])
    identity = client.post(FORMAL, json=body).raise_for_status().json()['data']['task_id']
    return identity, '/api/v1/film/tasks/' + identity, before, body


@pytest.mark.parametrize('mode', ['cross', 'same', 'fork'])
def test_saved(mode):
    release = Event()

    def answer(_request):
        assert release.wait(30)
        return ANSWER

    rounds = iter([(call('search_source', 'find', query='雨停'), 'tool_calls'), (answer, 'stop')])
    with workload(rounds, provider_handler=measured, mysql=True) as (client, _, calls, launch):
        identity, task, before, body = submit(client)
        old = launch(interrupt='source-reclaim' if mode == 'same' else 'takeover')
        try:
            wait_for(old, lambda: os.waitpid(old.pid, os.WNOHANG | os.WUNTRACED)[0])
            subject, previous, saved = state(identity)
            assert saved['chapter']['unvalidated_responses'] and len(calls) == 1
            assert read(client, CHAPTER) == before
            assert client.post(FORMAL, json=body).raise_for_status().json()['data']['task_id'] == identity
            if mode == 'fork':
                with database() as db, db.cursor() as cursor:
                    cursor.execute("UPDATE tasks SET execution_progress=json_set(execution_progress,"
                                   "'$.chapter.operation_usage.requests',0) WHERE id=%s", (identity,))
                    db.commit()
            if mode == 'same':
                old.send_signal(signal.SIGCONT)
                worker = old
            else:
                worker = launch()
            if mode == 'fork':
                wait_for(worker, lambda: read(client, task + '/status')['status'] == 'failed')
            else:
                wait_for(worker, lambda: len(calls) == 2)
                assert feedback(calls[1]['request'], 'find')['matches'][0]['start'] == 0
            current, owner, resumed = state(identity)
            print(mode, identity, previous, owner, saved['chapter'].get('used_seconds'), resumed['chapter'].get('used_seconds'))
            assert subject == current and previous
            if mode != "fork":
                assert owner and owner != previous
                assert resumed["chapter"]["used_seconds"] > saved["chapter"]["used_seconds"] > 0
                assert resumed["source_basis"] == saved["source_basis"]
                assert saved["calls"].keys() < resumed["calls"].keys()
            if mode != 'same':
                old.send_signal(signal.SIGCONT)
                assert old.wait(timeout=15) == 82
                assert state(identity) == (current, owner, resumed)
            if mode == 'fork':
                assert read(client, task + '/result')['error_code'] == 'execution_progress_invalid'
                assert resumed['chapter']['operation_usage']['requests'] == 0
                assert resumed['chapter']['unvalidated_responses'] == saved['chapter']['unvalidated_responses']
                assert resumed['calls'] == saved['calls'] and len(calls) == 1
                assert read(client, CHAPTER) == before
                return
            release.set()
            if mode == 'same':
                assert worker.wait(timeout=15) == 0
            else:
                wait_for(worker, lambda: read(client, task + '/status')['status'] == 'succeeded')
            result = read(client, task + '/result')
            assert result['status'] == 'succeeded' and result['task_id'] == identity
            assert read(client, CHAPTER)['source_classifications'][0]['excerpt'] == TEXT
            assert len(calls) == 2
            for layer in ('task', 'operation'):
                used = result['result']['budget'][layer]['used']
                assert (used['requests'], used['tools'], used['input'], used['output']) == (2, 1, 480, 150)
        finally:
            release.set()
            if old.poll() is None:
                old.kill()


async def reclaim():
    """首次持久化回包后仅中断当前作业，再由同一 Worker 维护队列并领取。"""
    import asyncio
    import threading

    from app.services.directing.task_budget import BudgetedModel
    from app.services.task_claim import maintain_queue
    from app.task_worker import TaskWorker

    class Interrupted(BaseException):
        pass

    def interrupt(frame, event, value):
        if frame.f_code is BudgetedModel.invoke.__code__ and event == 'return' and value is not None:
            raise Interrupted

    worker = TaskWorker()
    threading.setprofile(interrupt)
    await worker.tick()
    first, = await asyncio.gather(*worker.jobs.values(), return_exceptions=True)
    threading.setprofile(None)
    assert isinstance(first, Interrupted)
    os.kill(os.getpid(), signal.SIGSTOP)
    await maintain_queue(worker.sessions, restart=worker.worker_id)
    await worker.tick()
    assert len(worker.jobs) == 1
    await asyncio.gather(*worker.jobs.values())


def test_late():
    release = Event()

    def delayed(_request):
        assert release.wait(40)
        return call('search_source', 'stale', query='旧请求')

    rounds = iter([(delayed, 'tool_calls'), (ANSWER, 'stop')])
    with workload(rounds, provider_handler=measured, mysql=True) as (client, _, calls, launch):
        identity, task, before, _ = submit(client)
        old = launch(interrupt='late')
        try:
            wait_for(old, lambda: len(calls) == 1)
            _, owner, pending = state(identity)
            worker = launch()
            wait_for(worker, lambda: read(client, task + '/status')['status'] == 'failed')
            frozen = read(client, task + '/result')
            assert frozen['error_code'] == 'chapter_request_unknown' and read(client, CHAPTER) == before
            retry = dict(request_id='redo', followup=dict(intent='reanalyze_with_new_budget', task_id=identity))
            assert client.post(FORMAL, json=retry).status_code == 409
            retry['followup']['accept_duplicate_charge'] = True
            child = client.post(FORMAL, json=retry).raise_for_status().json()['data']['task_id']
            path = '/api/v1/film/tasks/' + child
            wait_for(worker, lambda: read(client, path + '/status')['status'] in {'succeeded', 'failed'})
            latest = read(client, path + '/result')
            print(identity, child, latest['status'], latest.get('error'))
            assert latest['status'] == 'succeeded'
            chapter = read(client, CHAPTER)
            assert chapter['source_classifications'][0]['excerpt'] == TEXT
            assert 'response' not in calls[0] and len(calls) == 2
        finally:
            release.set()
        assert old.wait(timeout=15) == 82
        assert len(calls) == 2 and calls[0]['http'] == 200
        assert read(client, CHAPTER) == chapter and read(client, path + '/result') == latest
        after = read(client, task + '/result')
        for key in ('status', 'result', 'error_code', 'task_id'):
            assert after[key] == frozen[key]
        settled = state(identity)[2]['calls']
        assert settled.keys() == pending['calls'].keys()
        late, = settled.values()
        assert late['status'] == 'late' and late['owner'] == owner
        original, = pending['calls'].values()
        assert late['scope'] == original['scope'] and original['owner'] == owner
        assert late['settled'] == dict(requests=1, input=240, output=75)
