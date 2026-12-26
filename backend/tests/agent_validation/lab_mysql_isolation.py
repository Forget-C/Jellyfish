"""M-08。共用一个 API、实际 Worker 与回环端，两个受控身份在原连接外切换。"""

import asyncio
import base64
from collections import deque
import json
import os
from pathlib import Path
import signal
from tempfile import TemporaryDirectory
from threading import Event

import httpx
import pymysql
import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_compaction import ask
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _answer, _download, _png, _question, _tool, _windows
from tests.agent_validation.lab_reply import _chat, _events
from tests.agent_validation.lab_tool_calls import read
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload

TENANTS = {'alice': 'default', 'bob': 'second', 'manager': 'default'}


class Members:
    async def current(self):
        user = (Path.home() / 'member').read_text()
        return await self.resolve(tenant_id=TENANTS[user], user_id=user)

    async def resolve(self, *, tenant_id, user_id):
        from app.core.identity import IdentityUnavailable, InvalidMembership, Principal
        if (Path.home() / (user_id + '.offline')).exists():
            raise IdentityUnavailable
        if TENANTS.get(user_id) != tenant_id or (Path.home() / (user_id + '.revoked')).exists():
            raise InvalidMembership
        return Principal(user={'user_id': user_id, 'display_name': user_id},
                         membership={'tenant_id': tenant_id, 'is_tenant_admin': user_id == 'manager'})


def _application():
    from app.api.identity import get_identity_provider
    from tests.generation_canvas_browser_server import app, configure_media_storage
    configure_media_storage()
    app.dependency_overrides[get_identity_provider] = Members
    return app


async def main():
    from app.task_worker import TaskWorker
    worker = TaskWorker(identity_provider=Members())
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, worker.stopping.set)
    await worker.run()


def _seed(cursor):
    cursor.execute("""INSERT INTO providers
        (id, tenant_id, provider_key, name, base_url, api_key, api_secret, description, status, created_by)
        SELECT 'second', 'second', provider_key, name, base_url, api_key, api_secret, description, status, created_by
        FROM providers WHERE id='provider'""")
    cursor.execute("""INSERT INTO models (id, name, category, provider_id, params, description, created_by)
        VALUES ('other', 'gpt-4o-mini', 'text', 'second', '{}', '', ''),
               ('photo', 'gpt-image-1', 'image', 'provider', '{}', '', ''),
               ('photo2', 'gpt-image-1', 'image', 'second', '{}', '', '')""")
    cursor.execute("UPDATE model_settings SET default_image_model_id='photo'")
    cursor.execute("""INSERT INTO model_settings
        (tenant_id, default_text_model_id, default_image_model_id, api_timeout, log_level)
        VALUES ('second', 'other', 'photo2', 30, 'info')""")
    cursor.execute("UPDATE models SET capability_profile=%s WHERE category='text'",
                   json.dumps(dict(native_streaming=True, image_inputs=True, tool_calling=True, non_streaming=True)))


def _stream(content):
    if isinstance(content, str):
        return [({'content': content}, 'stop')], 'chunks'
    return [({'tool_calls': [dict(content[0], index=0)]}, 'tool_calls')], 'chunks'


def _archive(client, cases, color):
    session, url = _chat(client)
    cases.extend([_stream(_tool('generate_image', prompt=color)[0]),
                  (base64.b64encode(_png(color)).decode(), 'image'), _stream(color)])
    ask(client, url, 'image', '生成并等候归档 ' + color)
    task, = [message for message in _history(client, url)['messages'] if message['role'] == 'task']
    file_id = task['media_receipt']['artifacts'][0]['file_id']
    assert _download(client, file_id) == _png(color)
    return session, url, file_id


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_two_members():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=provider) as (_, _, receipts, _):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            _seed(cursor)
            with TemporaryDirectory() as folder, _windows(
                Path(folder), application=__name__, worker_module=__name__,
            ) as client:
                member = Path(folder) / 'member'
                member.write_text('alice')
                a = _archive(client, cases, 'blue')
                member.write_text('bob')
                with httpx.Client(base_url=client.base_url, trust_env=False) as other:
                    b = _archive(other, cases, 'red')
                    assert other.get(a[1] + '/snapshot').status_code == 404
                    assert other.get('/api/v1/studio/files/' + a[2] + '/download').status_code == 404
                    assert len(receipts) == 6
                    windows = {'alice': (client, *a), 'bob': (other, *b)}
                    for stage, reverse in [('simple', False), ('look', True), ('read', False)]:
                        _interleave(member, cursor, cases, receipts, windows, stage, reverse)
                assert len(receipts) == 22
                _authority(client, member, cursor, cases, receipts, a, b)
                print(a[0], b[0], len(receipts))


def _steps(stage, user, file_id):
    if stage == 'simple':
        source = user + '眼前是大海'
        draft = {'simplified_script_text': user + '看海', 'simplification_summary': '保留地点'}
        return ('立即精简' + source, [_stream(_tool('simplify_script', script_text=source)[0]),
                                     (json.dumps(draft), 'stop'), _stream(user + '精简完成')])
    if stage == 'look':
        return ('解读图片' + user, [_stream(_tool('inspect_artifact', file_id=file_id, question=user + '颜色')[0]),
                                   _stream(user + '内部观察'), _stream(user + '看图完成')])
    return ('读回观察' + user, [_stream(read('again', turn_id='look', tool_call_id='inspect_artifact',
                                       file_id=file_id)), _stream(user + '回读完成')])


def _interleave(member, cursor, cases, receipts, windows, stage, reverse):
    paused, release = Event(), Event()
    order = ['bob', 'alice'] if reverse else ['alice', 'bob']
    start = len(receipts)
    commands = {}
    try:
        for user in order:
            member.write_text(user)
            client, session, url, file_id = windows[user]
            text, steps = _steps(stage, user, file_id)
            commands[user] = {'request_id': stage, 'text': text}
            if user == order[0]:
                content, delivery = steps[1]

                def delayed(_request):
                    paused.set()
                    assert release.wait(20)
                    return content

                steps[1] = delayed, delivery
                tail = steps[2:]
                steps = steps[:2]
            cases.extend(steps)
            client.post(url + '/turns', json=commands[user]).raise_for_status()
            if user == order[0]:
                assert paused.wait(8), _events(client, url)
                with client.stream('GET', url + '/events') as response:
                    after = int(next(response.iter_lines())[4:])
                cursor.execute("UPDATE experiment_messages SET payload=JSON_SET(payload, "
                               "'$._execution_progress.layers.operation.limits.requests', 3) "
                               "WHERE session_id=%s AND role='user' ORDER BY sequence DESC LIMIT 1", session)
            else:
                _wait(lambda: _events(client, url)[-1]['type'] == 'turn.completed')
        cases.extend(tail)
    finally:
        release.set()
    n = 2 if stage == 'read' else 3
    for i, user in enumerate(order):
        member.write_text(user)
        client, session, url, file_id = windows[user]
        other = order[1-i]
        _wait(lambda: _events(client, url)[-1]['type'] == 'turn.completed')
        events = _events(client, url)
        assert events[-1]['turn_id'] == stage
        assert client.post(url + '/turns', json=commands[user]).status_code == 202
        replay = client.get(url + '/events', params={'follow': False, 'after': after if not i else 0})
        assert replay.is_success and 'turn.completed' in replay.text
        resumed = [json.loads(line[6:]) for line in replay.text.splitlines() if line.startswith('data: ')]
        assert resumed == (events[1:] if not i else events)
        if not i:
            assert f'id: {after}' not in replay.text.splitlines()
        public = str(_history(client, url)) + str(events) + replay.text
        assert user in public and other not in public and windows[other][3] not in public
        assert '内部观察' not in public
        requests = [r['request'] for r in receipts[start:] if r['request']['model'] ==
                    ('gpt-4o' if user == 'alice' else 'gpt-4o-mini')]
        assert len(requests) == n
        assert other not in str(requests) and windows[other][3] not in str(requests)
        if stage == 'simple':
            assert user + '眼前是大海' in str(requests[1]) and not requests[1].get('stream')
        if stage == 'look':
            encoded = base64.b64encode(_png('blue' if user == 'alice' else 'red')).decode()
            assert all(r.get('stream') for r in requests) and encoded in str(requests[1])
        if stage == 'read':
            assert user + '内部观察' in json.loads(requests[-1]['messages'][-1]['content'])['content']
        cursor.execute("SELECT payload FROM experiment_messages WHERE session_id=%s AND role='user' "
                       "ORDER BY sequence DESC LIMIT 1", session)
        state = json.loads(cursor.fetchone()[0])['_execution_progress']
        assert state['tenant_id'] == TENANTS[user] and state['initiator'] == user
        limit = state['layers']['operation']['limits']['requests']
        assert limit == 3 if not i else limit > 3
        for layer in state['layers'].values():
            assert layer['settled']['requests'] == n and layer['settled']['tools'] == 1
            # 未报告工具参数用量的预留输出不能视作空闲额度。
            assert not layer['reserved'].get('requests')
    assert not cases and len(receipts) == start + 2 * n


def _authority(client, member, cursor, cases, receipts, alice, bob):
    _, url, file_id = alice
    member.write_text('alice')
    after = _events(client, url)[-1]['cursor']
    body = {'request_id': 'withdraw', 'text': '再看蓝色图片'}
    arrived, release = Event(), Event()

    def block(_request):
        arrived.set()
        assert release.wait(15)
        return _stream(_tool('inspect_artifact', file_id=file_id, question='颜色')[0])[0]

    cases.append((block, 'chunks'))
    client.post(url + '/turns', json=body).raise_for_status()
    revoked = member.parent / 'alice.revoked'
    try:
        assert arrived.wait(8)
        with client.stream('GET', url + '/events', params={'after': after}) as stream:
            lines = stream.iter_lines()
            assert 'turn.accepted' in next(line for line in lines if line.startswith('data: '))
            revoked.touch()
            assert ': access-denied' in list(lines)
        for endpoint in ('/snapshot', '/events?follow=false&after=' + str(after)):
            assert client.get(url + endpoint).status_code == 403
        assert client.post(url + '/turns', json=body).status_code == 403
        assert client.post(url + '/turns', json=dict(body, request_id='new')).status_code == 403
        member.write_text('bob')
        assert client.get(url + '/events', params={'after': after, 'follow': False}).status_code == 404
        cases.append(_stream('bob正常'))
        ask(client, bob[1], 'withdraw', 'bob合法新问题')
    finally:
        release.set()
    member.write_text('manager')
    _wait(lambda: _events(client, url)[-1]['type'] == 'turn.failed')
    assert len(receipts) == 24
    assert not _history(client, url)['active_turn']
    revoked.unlink()
    member.write_text('alice')
    offline = member.parent / 'alice.offline'
    with client.stream('GET', url + '/events') as stream:
        lines = stream.iter_lines()
        assert next(lines).startswith('id: ')
        offline.touch()
        assert ': access-denied' not in list(lines)
    assert client.get(url + '/snapshot').status_code == 503
    offline.unlink()
    assert _events(client, url)[-1]['type'] == 'turn.failed'
    cursor.execute("UPDATE models SET capability_profile=%s WHERE id='model'",
                   json.dumps(dict(native_streaming=False, image_inputs=True, tool_calling=True)))
    _, waiting, answers = _question(client, cases)
    member.write_text('manager')
    assert _history(client, waiting)['question']
    assert _answer(client, waiting, answers[0]).status_code == 403
    member.write_text('alice')
    cases.extend([(base64.b64encode(_png('green')).decode(), 'image'), ('已修订', 'stop')])
    assert _answer(client, waiting, answers[0]).status_code == 202
    _wait(lambda: _events(client, waiting)[-1]['type'] == 'turn.completed')
    assert len(receipts) == 33
