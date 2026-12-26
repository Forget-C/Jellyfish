"""M-06。手动摘要在独立 MySQL 上与原会话的并发写入交错。"""

from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import json
import os
from threading import Event

import pymysql
import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, check_compaction_delivery
from tests.agent_validation.lab_compaction import ask
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_reply import _chat
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload


def _prepare(client, cases):
    session, url = _chat(client)
    for i in range(5):
        cases.append((f'答复{i}', 'stop'))
        ask(client, url, i, f'原文{i}')
        if i == 3:
            cases.append(('原来摘要', 'stop'))
            assert client.post(url + '/compact').json()['data'] is True
    return session, url


def _waiting(cursor):
    cursor.execute('SELECT COUNT(DISTINCT requesting_thread_id) FROM performance_schema.data_lock_waits '
                   'WHERE blocking_thread_id=PS_CURRENT_THREAD_ID()')
    return cursor.fetchone()[0]


def _race(client, db, cases, receipts):
    session, url = _prepare(client, cases)
    release, received = Event(), Event()

    def summarize(_request):
        received.set()
        assert release.wait(12)
        return '本次摘要'

    cases.append((summarize, 'stop'))
    with ThreadPoolExecutor(2) as pool, db.cursor() as cursor:
        try:
            cursor.execute('SELECT id FROM experiment_sessions WHERE id=%s FOR UPDATE', session)
            a = pool.submit(client.post, url + '/compact', timeout=20)
            _wait(lambda: _waiting(cursor) == 1)
            b = pool.submit(client.post, url + '/compact', timeout=20)
            _wait(lambda: _waiting(cursor) == 2)
            db.rollback()
            assert received.wait(8)
            finished, pending = wait([a, b], timeout=5, return_when=FIRST_COMPLETED)
            busy, = finished
            assert busy.result().status_code == 409 and 'CHAT_COMPACTION_BUSY' in busy.result().text
            assert len(receipts) == 7
            material = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert material['previous_summary'] == '原来摘要'
            turn, = material['turns']
            assert turn['user'] == '原文1' and turn['assistant'] == '答复1'
        finally:
            db.rollback()
            release.set()
        winner, = pending
        assert winner.result().json()['data'] is True
    assert client.post(url + '/compact').json()['data'] is False
    cases.append(('继续', 'stop'))
    ask(client, url, 5, '新问题')
    messages = str(receipts[-1]['request']['messages'])
    assert all(q in messages for q in ('本次摘要', '原文2', '原文3', '原文4', '新问题'))
    assert all(q not in messages for q in ('原来摘要', '原文0', '原文1'))
    assert len(_history(client, url)['messages']) == 12 and len(receipts) == 8
    print('race', session, len(receipts))


def _revoke_at_commit(client, db, target, cases, receipts):
    session, url = _prepare(client, cases)
    received, release = Event(), Event()

    def delayed(_request):
        received.set()
        assert release.wait(12)
        return '过期摘要'

    lock = 'SELECT id FROM experiment_sessions WHERE id=%s FOR UPDATE'
    with db.cursor() as cursor, ThreadPoolExecutor(2) as pool, pymysql.connect(
            **target.translate_connect_args(username='user')) as guard, guard.cursor() as other:
        cursor.execute("INSERT INTO files(id, tenant_id, type, name, tags, storage_key, content_type) "
                       "VALUES ('attachment', 'default', 'image', '参考图', '[]', 'file/attachment', 'image/png')")
        cursor.execute("UPDATE experiment_messages SET payload=json_set(payload, '$.file_ids', json_array('attachment')) "
                       "WHERE session_id=%s AND role='user' AND content='原文1'", session)
        db.commit()
        cases.append((delayed, 'stop'))
        future = pool.submit(client.post, url + '/compact', timeout=30)

        try:
            assert received.wait(8)
            cursor.execute(lock, session)
            assert 'attachment' in str(receipts[-1]['request']['messages'])
            release.set()
            _wait(lambda: _waiting(cursor) == 1)
            # 在实收结算事务后、正式提交摘要前排入另一事务，等待会话锁后撤回原文件。
            hold = pool.submit(other.execute, lock, session)
            _wait(lambda: _waiting(cursor) == 2)
            db.rollback()
            assert hold.result(timeout=5) == 1
            _wait(lambda: _waiting(other) == 1)
            other.execute("UPDATE files SET delete_requested_at=CURRENT_TIMESTAMP WHERE id='attachment'")
            guard.commit()
        finally:
            release.set()
            db.rollback()
            guard.rollback()
        result = future.result()
        assert result.status_code == 403 and 'LAB_ATTACHMENT_UNAVAILABLE' in result.text, result.text
    cases.append(('继续', 'stop'))
    ask(client, url, 5, '新问题')
    messages = str(receipts[-1]['request']['messages'])
    assert '过期摘要' not in messages and '原来摘要' in messages and '新问题' in messages
    assert len(receipts) == 8
    print('revoked', session, len(receipts))


def _new_generation(client, cases, receipts):
    session, url = _prepare(client, cases)

    def reset_and_compact(_request):
        client.post(url + '/reset').raise_for_status()
        client.headers['X-Conversation-Generation'] = '1'
        for i in range(4):
            ask(client, url, 10 + i, f'新对话{i}')
        assert client.post(url + '/compact').json()['data'] is True
        return '旧代次迟到摘要'

    cases.append((reset_and_compact, 'stop'))
    cases.extend([(f'新答复{i}', 'stop') for i in range(4)])
    cases.append(('新对话摘要', 'stop'))
    try:
        result = client.post(url + '/compact', timeout=20)
        assert result.status_code == 409, result.text
        cases.append(('继续', 'stop'))
        ask(client, url, 15, '新问题')
        messages = str(receipts[-1]['request']['messages'])
        assert all(q in messages for q in ('新对话摘要', '新对话1', '新对话2', '新对话3', '新问题'))
        assert all(q not in messages for q in ('旧代次迟到摘要', '原来摘要', '原文1', '新对话0')), messages
        history = _history(client, url)['messages']
        assert len(history) == 10 and history[0]['content'] == '新对话0'
        assert len(receipts) == 13
        print('reset', session, len(receipts))
    finally:
        client.headers.pop('X-Conversation-Generation', None)


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_compaction_races():
    cases = []
    with workload(iter(cases), mysql=True, provider_handler=provider) as (client, _, receipts, launch):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user')) as db:
            with db.cursor() as cursor:
                cursor.execute("UPDATE models SET capability_profile=%s",
                               json.dumps({'native_streaming': {'declaration': 'unsupported'}}))
                db.commit()
            _race(client, db, cases, receipts)
            receipts.clear()
            _new_generation(client, cases, receipts)
            for new_turn in (False, True):
                # 两组共享独立库，上一组的 Worker 必须先停止。
                receipts.clear()
                check_compaction_delivery(client, cases, receipts, launch, new_turn)
                print('task', new_turn, len(receipts))
            # 合成文件只有元数据。撤回放在实际 Worker 全部退出后，避免触发对象清理。
            receipts.clear()
            _revoke_at_commit(client, db, target, cases, receipts)
