"""M-04。两个窗口竞争同一待答轮次，真实 Worker 与 API 共享隔离文件目录。"""

from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Event

import httpx
from PIL import Image
import pymysql
import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_compaction import ask
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_reply import _chat, _events
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url, isolated_storage_environment
from tests.simplification_baseline import stop, wait_for, workload
from tests.worker_process import BACKEND, validate_worker_environment


def _application():
    from app.api.identity import get_identity_provider
    from app.core.identity import InvalidMembership, SingleUserIdentityProvider
    from tests.generation_canvas_browser_server import app, configure_media_storage

    class Members(SingleUserIdentityProvider):
        async def resolve(self, **binding):
            if (Path.home() / 'revoked').exists():
                raise InvalidMembership
            return await super().resolve(**binding)

    configure_media_storage()
    app.dependency_overrides[get_identity_provider] = Members
    return app


@contextmanager
def _windows(root, *, application=__name__, worker_module='app.task_worker'):
    # 第二个 API 进程只替换外部身份目录与对象存储。使用与 S02a 相同的隔离库和回环端。
    env = dict(PYTHONPATH=str(BACKEND), DATABASE_URL=os.environ[TARGET_ENV], PATH=os.environ['PATH'], HOME=str(root),
               MCP_ENABLED='false', JELLYFISH_DEV_RUNTIME_DIR=str(root / 'runtime'),
               CANVAS_BROWSER_DATABASE=':memory:', CANVAS_BROWSER_MEDIA_STORAGE=str(root / 'media'),
               **isolated_storage_environment())
    validate_worker_environment(env, sqlite_root=None)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        api = subprocess.Popen([sys.executable, '-m', 'uvicorn', application + ':_application', '--factory',
                                '--fd', str(sock.fileno()), '--log-level', 'warning'], cwd=BACKEND, env=env,
                               pass_fds=(sock.fileno(),))
        try:
            with httpx.Client(base_url=f'http://127.0.0.1:{sock.getsockname()[1]}', trust_env=False) as client:
                wait_for(api, lambda: client.get('/health').is_success)
                if worker_module is None:
                    yield client
                    return
                worker = subprocess.Popen([sys.executable, '-c',
                    'import asyncio; from tests.generation_canvas_browser_server import configure_media_storage; '
                    f'from {worker_module} import main; configure_media_storage(); asyncio.run(main())'],
                    cwd=BACKEND, env=env)
                try:
                    yield client
                finally:
                    stop(worker)
        finally:
            stop(api)


def _tool(name, **arguments):
    return [{'id': name, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(arguments)}}], 'tool_calls'


def _png(color):
    image = BytesIO()
    Image.new('RGB', (32, 32), color).save(image, 'PNG')
    return image.getvalue()


def _question(client, cases):
    session, url = _chat(client)
    for color in ('blue', 'red'):
        cases.extend([_tool('generate_image', prompt=color), (base64.b64encode(_png(color)).decode(), 'image'),
                      ('已生成', 'stop')])
        ask(client, url, color, '生成图片，等归档 ' + color)
    cases.append(_tool('revise_artifact', modality='image', changes={'count': 1}))
    client.post(url + '/turns', json={'request_id': 'q', 'text': '之前图片只出一张，等归档'}).raise_for_status()
    _wait(lambda: _events(client, url)[-1]['type'] == 'question.asked')
    history = _history(client, url)
    assert history['tool_calls']['q'][0]['state'] == 'paused'
    question = history['question']
    assert question['id'] == 'revise_artifact' and len(question['options']) == 2
    return session, url, [dict(question_id=question['id'], file_id=o['file_id']) for o in question['options']]


def _answer(client, url, answer):
    return client.post(url + '/turns/q/answer', json=answer, timeout=15)


def _blocked(cursor, count):
    def waiting():
        cursor.execute('SELECT COUNT(DISTINCT requesting_thread_id) FROM performance_schema.data_lock_waits '
                       'WHERE blocking_thread_id=PS_CURRENT_THREAD_ID()')
        return cursor.fetchone()[0] == count
    _wait(waiting)


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_answer_races():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=provider) as (_, _, receipts, _):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user')) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s',
                           (json.dumps({'native_streaming': {'declaration': 'unsupported'}}),))
            cursor.execute("INSERT INTO models (id, name, category, provider_id, params, description, created_by) "
                           "VALUES ('image', 'gpt-image-1', 'image', 'provider', '{}', '', '')")
            cursor.execute("UPDATE model_settings SET default_image_model_id='image'")
            db.commit()
            with TemporaryDirectory() as root, _windows(Path(root)) as client, ThreadPoolExecutor(2) as pool:
                revoked = Path(root) / 'revoked'
                for mode in ('member', 'file', 'stop', 'reset'):
                    receipts.clear()
                    session, url, answers = _question(client, cases)
                    if mode in ('member', 'file'):
                        _after_answer(client, db, pool, session, url, answers, mode, revoked)
                        assert len(receipts) == 7
                    else:
                        _late(client, db, session, url, answers, mode, cases)
                        assert len(receipts) == 9
                    print('after', mode, session, len(receipts), flush=True)
                for mode in ('member', 'file', 'stop', 'reset', 'same', 'different', 'reverse'):
                    receipts.clear()
                    session, url, answers = _question(client, cases)
                    if mode == 'reverse':
                        answers.reverse()
                    _race(client, db, pool, session, url, answers, mode, revoked, cases)
                    assert len(receipts) == (9 if mode in ('same', 'different', 'reverse') else 7)
                    print(mode, session, len(receipts), flush=True)


def _stop(client, url):
    return client.post(url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/q/stop')


def _download(client, file_id):
    return client.get('/api/v1/studio/files/' + file_id + '/download').raise_for_status().content


def _race(client, db, pool, session, url, answers, mode, revoked, cases):
    double = mode in ('same', 'different', 'reverse')
    if double:
        cases.extend([(base64.b64encode(_png('green')).decode(), 'image'), ('新版已归档', 'stop')])
    with db.cursor() as cursor:
        cursor.execute('SELECT id FROM experiment_sessions WHERE id=%s FOR UPDATE', session)
        try:
            if mode == 'stop':
                other = pool.submit(_stop, client, url)
            elif mode == 'reset':
                other = pool.submit(client.post, url + '/reset')
            if mode in ('stop', 'reset'):
                _blocked(cursor, 1)
            first = pool.submit(_answer, client, url, answers[0])
            _blocked(cursor, 2 if mode in ('stop', 'reset') else 1)
            if double:
                other = pool.submit(_answer, client, url, answers[int(mode != 'same')])
                _blocked(cursor, 2)
            if mode == 'member':
                revoked.touch()
            if mode == 'file':
                cursor.execute('UPDATE files SET delete_requested_at=UTC_TIMESTAMP() WHERE id=%s', answers[0]['file_id'])
                db.commit()
        finally:
            db.rollback()
    response = first.result()
    if double:
        second = other.result()
        assert response.status_code == 202, response.text
        if mode == 'same':
            assert second.json() == response.json()
        else:
            assert second.status_code == 409, second.text
        _wait(lambda: _events(client, url)[-1]['type'] == 'turn.completed')
        assert _answer(client, url, answers[0]).json() == response.json()
        assert _answer(client, url, answers[1]).status_code == 409
    elif mode == 'member':
        assert response.status_code == 403, response.text
        assert client.get(url + '/snapshot').status_code == 403
        revoked.unlink()
    elif mode == 'file':
        assert response.status_code == 422, response.text
    else:
        assert other.result().status_code == 200, other.result().text
        assert response.status_code == 409, response.text
    history = _history(client, url)
    events = [e for e in _events(client, url) if e['turn_id'] == 'q']
    assert sum(e['type'] == 'question.answered' for e in events) == int(double), events
    assert sum(e['type'] == 'task.accepted' for e in events) == int(double)
    if mode == 'reset':
        assert not history['messages'] and history['conversation_generation'] == 1
        assert _answer(client, url, answers[0]).status_code == 409
        return
    tasks = [m for m in history['messages'] if m['role'] == 'task']
    assert len(tasks) == 2 + int(double)
    assert _download(client, answers[1]['file_id']) == _png('blue' if mode == 'reverse' else 'red')
    if double:
        assert history['tool_calls']['q'][0]['state'] == 'completed'
        assert tasks[-1]['status'] == 'succeeded'
        assert tasks[-1]['payload']['tool_call_id'] == 'revise_artifact'
        assert _download(client, tasks[-1]['media_receipt']['artifacts'][0]['file_id']) == _png('green')
        assert _download(client, answers[0]['file_id']) == _png('red' if mode == 'reverse' else 'blue')


def _after_answer(client, db, pool, session, url, answers, mode, revoked):
    # 排在续答事务之后、工具重入之前。失效只改变外部成员或原文件，绝不代写轮次。
    def invalidate():
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user')) as other, other.cursor() as cur:
            cur.execute('SELECT id FROM experiment_sessions WHERE id=%s FOR UPDATE', session)
            cur.execute("SELECT payload FROM experiment_messages WHERE session_id=%s AND role='user' "
                        "ORDER BY sequence DESC LIMIT 1", session)
            assert json.loads(cur.fetchone()[0])['artifact_answers']['revise_artifact'] == answers[0]['file_id']
            if mode == 'member':
                revoked.touch()
            else:
                cur.execute('UPDATE files SET delete_requested_at=UTC_TIMESTAMP() WHERE id=%s', answers[0]['file_id'])
            other.commit()

    with db.cursor() as cursor:
        cursor.execute('SELECT id FROM experiment_sessions WHERE id=%s FOR UPDATE', session)
        try:
            first = pool.submit(_answer, client, url, answers[0])
            _blocked(cursor, 1)
            second = pool.submit(invalidate)
            _blocked(cursor, 2)
        finally:
            db.rollback()
        assert first.result().status_code == 202
        second.result()

        def released():
            db.rollback()
            cursor.execute('SELECT active_turn FROM experiment_sessions WHERE id=%s', session)
            return cursor.fetchone()[0] is None
        _wait(released)
        db.rollback()
    assert _answer(client, url, answers[0]).status_code == (403 if mode == 'member' else 422)
    revoked.unlink(missing_ok=True)
    events = [e['type'] for e in _events(client, url) if e['turn_id'] == 'q']
    assert events.count('question.answered') == 1 and 'task.accepted' not in events, events
    assert events[-1] == 'turn.failed'
    assert _download(client, answers[1]['file_id']) == _png('red')


def _late(client, db, session, url, answers, mode, cases):
    arrived, release = Event(), Event()

    def delayed(_request):
        arrived.set()
        assert release.wait(15)
        return '迟到正文'

    cases.extend([(base64.b64encode(_png('green')).decode(), 'image'), (delayed, 'stop')])
    try:
        accepted = _answer(client, url, answers[0])
        assert accepted.status_code == 202 and arrived.wait(10)
        tasks = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert len(tasks) == 3 and tasks[-1]['status'] == 'succeeded'
        new_file = tasks[-1]['media_receipt']['artifacts'][0]['file_id']
        if mode == 'reset':
            assert client.post(url + '/reset').status_code == 409
        assert _stop(client, url).status_code == 200
        if mode == 'reset':
            assert client.post(url + '/reset').status_code == 200
            assert _answer(client, url, answers[0]).status_code == 409
        else:
            assert _answer(client, url, answers[0]).json() == accepted.json()
    finally:
        release.set()
    with db.cursor() as cursor:
        def settled():
            db.rollback()
            if mode == 'reset':
                cursor.execute('SELECT compaction FROM experiment_sessions WHERE id=%s', session)
                state, = json.loads(cursor.fetchone()[0])['retired'].values()
            else:
                cursor.execute("SELECT payload FROM experiment_messages WHERE session_id=%s AND role='user' "
                               "ORDER BY sequence DESC LIMIT 1", session)
                state = json.loads(cursor.fetchone()[0])['_execution_progress']
            layer = state['layers']['operation']
            return layer['settled']['requests'] == 2 and not layer['reserved'].get('requests')
        _wait(settled)
        db.rollback()
    assert '迟到正文' not in str(_history(client, url)) + str(_events(client, url))
    assert _download(client, new_file) == _png('green')
    assert _download(client, answers[0]['file_id']) == _png('blue')
