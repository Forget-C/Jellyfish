"""H-05。清空历史不允许重放原请求或丢失未决外发。"""

from contextlib import closing
import json
import sqlite3
from threading import Event
from time import monotonic, sleep

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.agent_validation.lab_text_trial import _stream, _submit
from tests.simplification_baseline import workload


def test_reset_preserves_the_pending_dispatch_for_the_same_input():
    with workload(iter([('', 'unknown'), ('晴', 'stop')]), provider_handler=provider) as (
            client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        original = {'request_id': '0', 'text': '描述天气'}
        assert client.post(url + '/turns', json=original).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.failed'
        reset = client.post(url + '/reset')
        assert reset.is_success and not reset.json()['data']['history']['messages']
        headers = {'X-Conversation-Generation': '1'}
        repeat = client.post(url + '/turns', json={**original, 'request_id': '1'}, headers=headers)
        assert repeat.status_code == 409 and 'LAB_DISPATCH_UNKNOWN' in repeat.text
        assert client.delete('/api/v1/studio/experiment-sessions/' + session).status_code == 409
        assert len(receipts) == 1
        assert client.post(url + '/turns', json={**original, 'text': '其他问题'}, headers=headers).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        assert len(receipts) == 2


def test_text_clear_does_not_reopen_the_old_request_key():
    with workload(None, provider_handler=_stream) as (client, _, requests, _):
        sessions = '/api/v1/studio/experiment-sessions'
        session = client.post(sessions, json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session
        assert _submit(client, url, 'old', 'model', '天气')['type'] == 'turn.completed'
        assert client.delete(f'{sessions}/{session}/messages').is_success
        repeat = client.post(url + '/turns', headers={'Idempotency-Key': 'old'},
                             json={'model_id': 'model', 'content': '天气'})
        assert repeat.status_code == 409
        assert not client.get(url + '/snapshot').json()['data']['history']['messages']
        assert _submit(client, url, 'new', 'model', '天气')['type'] == 'turn.completed'
        assert len(requests) == 2


def test_stopped_turn_after_reset_only_settles_the_original_dispatch():
    entered, release = Event(), Event()

    def delayed(_request):
        entered.set()
        release.wait(10)
        return '旧回复'

    cases = iter([(delayed, 'stop'), ('新回复', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        original = {'request_id': 'same', 'text': '旧问题'}
        assert client.post(url + '/turns', json=original).status_code == 202
        try:
            assert entered.wait(8)
            assert client.post(url + '/reset').status_code == 409
            stop = url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/same/stop'
            assert client.post(stop).is_success
            assert client.post(url + '/reset').is_success
            assert client.post(stop).status_code == 409
            fresh = client.post(url + '/turns', headers={'X-Conversation-Generation': '1'},
                                json={**original, 'text': '新问题'})
            assert fresh.status_code == 202
            assert _finished(client, url)[-1]['type'] == 'turn.completed'
            sessions = '/api/v1/studio/experiment-sessions?lab_type=chat'
            current = client.get(sessions).raise_for_status().json()['data']
            # 迟到回执跨秒后也不能改变新一代会话的更新时间或排序。
            sleep(1.05)
        finally:
            release.set()
        with closing(sqlite3.connect(database)) as db:
            deadline = monotonic() + 8
            while monotonic() < deadline:
                raw, = db.execute('SELECT compaction FROM experiment_sessions WHERE id=?', (session,)).fetchone()
                assert '旧问题' not in str(raw) and '旧回复' not in str(raw)
                state, = json.loads(raw)['retired'].values()
                call, = state['calls'].values()
                if call['status'] == 'late':
                    break
                sleep(.05)
            assert call['status'] == 'late'
            assert state['layers']['operation']['settled']['requests'] == 1
        history = client.get(url + '/snapshot').json()['data']['history']
        assert client.get(sessions).raise_for_status().json()['data'] == current
        assert [m['content'] for m in history['messages']] == ['新问题', '新回复']
        assert len(receipts) == 2
