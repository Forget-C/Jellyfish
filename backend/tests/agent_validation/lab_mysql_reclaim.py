"""M-03。独立 MySQL、真实 Worker 进程与阻塞的回环提供方。"""

from collections import deque
import asyncio
from functools import partial
from itertools import product
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Event

import httpx

import pymysql
import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, _submit
from tests.agent_validation.lab_mysql_admission import _send, _session, _wait
from tests.agent_validation.lab_reply import _chat, _events, _finished
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url, isolated_storage_environment
from tests.simplification_baseline import TEXT, stop, wait_for, workload
from tests.worker_process import BACKEND, validate_worker_environment


def _progress(cursor, session):
    cursor.execute("SELECT payload FROM experiment_messages WHERE session_id=%s AND role='user'", session)
    return json.loads(cursor.fetchone()[0])['_execution_progress']


def _expire(cursor, session):
    # 仅缩短本次合成租约，等真实时钟跨过截止。由 Worker 自行发现及领取。
    cursor.execute("UPDATE experiment_sessions SET chat_lease_until=UTC_TIMESTAMP()+INTERVAL 2 SECOND "
                   "WHERE id=%s AND chat_lease_until>UTC_TIMESTAMP()", session)
    assert cursor.rowcount == 1


def pause_once(point):
    """控制原协程和接管者先后，不改变领取、外发及提交的返回值。"""
    from app.services.chat import laboratory, turn_recovery

    root = Path.home()
    claim = turn_recovery.claim

    async def hold_claim(*args, **kwargs):
        owner = await claim(*args, **kwargs)
        if owner and (root / 'hold').exists():
            (root / 'claimed').touch()
            async with asyncio.timeout(20):
                while (root / 'hold').exists():
                    await asyncio.sleep(.02)
        return owner

    turn_recovery.claim = hold_claim
    if point == 'response':
        return
    target, name = (turn_recovery.ModelSteps, 'invoke') if point == 'send' else (laboratory, 'finish')
    original = getattr(target, name)

    async def pause(*args, **kwargs):
        if point == 'send' and args[0].position == 0:
            return await original(*args, **kwargs)
        setattr(target, name, original)
        (root / 'paused').touch()
        task = asyncio.current_task()
        task.add_done_callback(lambda _: (root / 'returned').touch())
        async with asyncio.timeout(30):
            while not (root / 'resume').exists():
                await asyncio.sleep(.02)
        return await original(*args, **kwargs)

    setattr(target, name, pause)


def _race(client, launch, cursor, cases, receipts, cross, point, early, env):
    session, url = _chat(client)
    release, entered = Event(), Event()

    def late(request):
        entered.set()
        assert release.wait(25)
        return [dict(_submit(TEXT)[0], id='duplicate')] if cross else '迟到的正文'

    second = (late, 'tool_calls' if cross else 'stop') if point == 'response' else ('可靠完整的回答', 'stop')
    cases.extend([(_submit(TEXT), 'tool_calls'), second])
    receipts.clear()
    body = {'request_id': '0', 'text': '提交后台精简，原文如下。\n' + TEXT}
    # 仅中断首个执行者的第二次预占。命名锁用于等待事务命中，不代写任何检查点。
    cursor.execute("""CREATE TRIGGER interrupt_reservation BEFORE UPDATE ON experiment_messages FOR EACH ROW
        BEGIN IF NEW.role='user' AND JSON_LENGTH(NEW.payload, '$._execution_progress.requests')=2 THEN
          DO GET_LOCK(NEW.session_id, 0);
          SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='reservation interrupted';
        END IF; END""")
    receipt = client.post(url + '/turns', json=body).raise_for_status().json()['data']

    def interrupted():
        cursor.execute("SELECT IS_USED_LOCK(%s)", session)
        return cursor.fetchone()[0]

    _wait(interrupted)
    cursor.execute("DROP TRIGGER interrupt_reservation")
    card, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
    assert card['status'] == 'queued'
    client.post('/api/v1/film/tasks/' + card['task_id'] + '/cancel', json={}).raise_for_status()
    original = _progress(cursor, session)
    _expire(cursor, session)
    root = launch.root
    for marker in ('paused', 'returned', 'resume', 'hold', 'claimed'):
        (root / marker).unlink(missing_ok=True)
    worker = launch(interrupt='chat-' + point)
    other = None
    try:
        if point == 'response':
            assert entered.wait(12), receipts
        else:
            wait_for(worker, (root / 'paused').exists)
            assert len(receipts) == (1 if point == 'send' else 2)
            if point == 'publish':
                cursor.execute("SELECT chat_execution FROM experiment_sessions WHERE id=%s", session)
                saved = json.loads(cursor.fetchone()[0])['received']
                assert saved['text'] == '可靠完整的回答'
                assert saved['call_id'] == _progress(cursor, session)['reply_request']
        if point == 'response':
            for layer in _progress(cursor, session)['layers'].values():
                assert layer['reserved']['requests'] == 1
                assert (layer['settled']['input'], layer['settled']['output']) == (20, 5)
        if early:
            (root / 'hold').touch()
        if cross:
            worker.send_signal(signal.SIGSTOP)
            other = subprocess.Popen([sys.executable, '-m', 'tests.agent_validation.interrupt', 'chat-response'],
                                     cwd=BACKEND, env={**env, 'HOME': str(root)})
        _expire(cursor, session)
        if early:
            wait_for(other or worker, (root / 'claimed').exists)
            if cross:
                worker.send_signal(signal.SIGCONT)
            (root / 'resume').touch()
            release.set()
            if point == 'response':
                _wait(lambda: any(c['status'] == 'late' for c in _progress(cursor, session)['calls'].values()))
            else:
                wait_for(worker, (root / 'returned').exists)
            assert _events(client, url)[-1]['type'] not in ('turn.completed', 'turn.failed')
            assert len(receipts) == (1 if point == 'send' else 2)
            (root / 'hold').unlink()
        events = _finished(client, url)
        if point == 'response':
            assert events[-1]['type'] == 'turn.failed', events[-1]
            expected = 'LAB_REPLY_INCOMPLETE' if early else 'LAB_DISPATCH_UNKNOWN'
            assert events[-1]['payload']['error_code'] == expected
        else:
            assert events[-1]['type'] == 'turn.completed'
            assert events[-1]['payload']['text'] == '可靠完整的回答'
        delivered = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert delivered['task_id'] == card['task_id'] and delivered['status'] == 'queued'
        history = _history(client, url)
        assert not history['question'] and not history['active_turn']
        assert [m['status'] for m in history['messages'] if m['role'] == 'task'] == ['cancelled']
        before = _progress(cursor, session)
        assert before['layers']['operation']['reserved'].get('requests', 0) == int(point == 'response' and not early)
        cursor.execute("SELECT owner, connection_id FROM claims WHERE sid=%s ORDER BY seq", session)
        claims = cursor.fetchall()
        assert len(claims) == len({row[0] for row in claims}) == 3, claims
        assert len({row[1] for row in claims}) >= (3 if cross else 2)
        print(point, 'early', early, 'cross', cross, session, claims, original['active_ms'], before['active_ms'], flush=True)
    finally:
        (root / 'hold').unlink(missing_ok=True)
        if cross:
            worker.send_signal(signal.SIGCONT)
        (root / 'resume').touch()
        release.set()
        if other:
            stop(other)

    if point == 'response':
        _wait(lambda: sum(c['status'] == 'late' for c in _progress(cursor, session)['calls'].values()) == 1)
    else:
        wait_for(worker, (root / 'returned').exists)
        assert before == _progress(cursor, session)
    stop(worker)
    assert client.post(url + '/turns', json=body).raise_for_status().json()['data'] == receipt
    assert _events(client, url) == events and _history(client, url) == history
    assert len(receipts) == 2
    after = _progress(cursor, session)
    assert after['operation_id'] == original['operation_id']
    assert after['active_ms'] == before['active_ms'] > original['active_ms']
    for name, layer in after['layers'].items():
        assert layer['limits'] == original['layers'][name]['limits']
        assert layer['settled']['requests'] == 2 and layer['settled']['tools'] == 1
        assert (layer['settled']['input'], layer['settled']['output']) == (40, 10)
        assert not any(layer['reserved'].values())
    cases.append(('新回答', 'stop'))
    client.post(url + '/turns', json={'request_id': '1', 'text': '新的问题'}).raise_for_status()
    _wait(lambda: _events(client, url)[-1]['type'] == 'turn.completed')
    assert _history(client, url)['messages'][-1]['content'] == '新回答'
    assert all(marker not in str(receipts[-1]['request']) for marker in ('迟到的正文', 'duplicate'))


async def _seed_options(session):
    from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
    from app.models.studio_prompts_files_timeline import FileItem
    from app.models.task import Task, TaskOutput
    from app.services.studio.experiment_messages import ExperimentMessageDraft, append_experiment_messages

    engine = create_async_engine(os.environ[TARGET_ENV])
    try:
        async with async_sessionmaker(engine).begin() as db:
            db.add(Task(tenant_id='default', id='prior', initiator_user_id='admin', operation_source='user',
                        kind='image_generation', status='succeeded', target_type='experiment_session',
                        target_id=session, input_snapshot={'execution_prompt': 'rain'}))
            for key in ('first', 'second'):
                db.add(FileItem(tenant_id='default', owner_user_id='admin', id=key, type='image', name=key, storage_key='files/' + key))
            await db.flush()
            for i, key in enumerate(('first', 'second')):
                db.add(TaskOutput(task_id='prior', ordinal=i, file_id=key))
            await append_experiment_messages(db, session_id=session, drafts=[ExperimentMessageDraft(
                role='task', task_id='prior', content='generate_image', payload={'turn_id': 'old', 'modality': 'image'})])
    finally:
        await engine.dispose()


def _waiting(client, cases):
    session, url = _chat(client)
    asyncio.run(_seed_options(session))
    call = {'name': 'revise_artifact', 'arguments': json.dumps({'modality': 'image', 'changes': {'count': 1}})}
    cases.append(([{'id': 'revise', 'type': 'function', 'function': call}], 'tool_calls'))
    client.post(url + '/turns', json={'request_id': 'choose', 'text': '之前图片只出一张'}).raise_for_status()
    _wait(lambda: _events(client, url)[-1]['type'] == 'question.asked')
    history = _history(client, url)
    assert history['question']['id'] == 'revise'
    assert history['tool_calls']['choose'][0]['state'] == 'paused'
    return url, history


def _lost_trial(client, cases, env):
    url = _session(client, 'text')
    prefix = Event()

    class Partial(list):
        def __iter__(self):
            yield from super().__iter__()
            prefix.wait(15)

    cases.append((Partial([({'content': '已保存'}, None)]), 'chunks'))
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        api = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--fd', str(sock.fileno()),
                                '--log-level', 'warning'], cwd=BACKEND, env=env, pass_fds=(sock.fileno(),))
        try:
            with httpx.Client(base_url=f'http://127.0.0.1:{sock.getsockname()[1]}', trust_env=False) as separate:
                wait_for(api, lambda: separate.get('/health').is_success)
                receipt = _send(separate, url, 'trial', '试模').raise_for_status().json()['data']
                _wait(lambda: _events(client, url)[-1]['type'] == 'message.updated')
        finally:
            api.kill()
            api.wait()
            prefix.set()
    return url, receipt, _events(client, url)


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_chat_reclaim():
    cases = deque()
    measured = partial(provider, usage=dict(prompt_tokens=20, completion_tokens=5, total_tokens=25))
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=measured) as (client, _, receipts, launch):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute("""CREATE TABLE claims(seq INT AUTO_INCREMENT PRIMARY KEY, sid VARCHAR(64),
                            owner VARCHAR(64), connection_id BIGINT)""")
            cursor.execute("""CREATE TRIGGER observe_claim AFTER UPDATE ON experiment_sessions FOR EACH ROW
                BEGIN IF NEW.chat_execution->>'$.owner' IS NOT NULL AND NOT
                  (NEW.chat_execution->>'$.owner' <=> OLD.chat_execution->>'$.owner') THEN
                  INSERT INTO claims (sid,owner,connection_id)
                  VALUES(NEW.id,NEW.chat_execution->>'$.owner',CONNECTION_ID());
                END IF; END""")
            with TemporaryDirectory() as root:
                env = dict(PYTHONPATH=str(BACKEND), DATABASE_URL=os.environ[TARGET_ENV], PATH=os.environ['PATH'], HOME=root,
                           MCP_ENABLED='false', JELLYFISH_DEV_RUNTIME_DIR=root + '/runtime',
                           **isolated_storage_environment())
                validate_worker_environment(env, sqlite_root=None)
                trial, accepted, events = _lost_trial(client, cases, env)
                cursor.execute('UPDATE models SET capability_profile=%s',
                               (json.dumps({'native_streaming': {'declaration': 'unsupported'}}),))
                waiting, history = _waiting(client, cases)
                assert len(receipts) == 2
                for point, early, cross in product(('response', 'send', 'publish'), (True, False), (False, True)):
                    _race(client, launch, cursor, cases, receipts, cross, point, early, env)
                    assert _history(client, waiting) == history
                    assert _send(client, trial, 'trial', '试模').json()['data'] == accepted
                    assert _events(client, trial) == events
                    assert len(receipts) == 3
