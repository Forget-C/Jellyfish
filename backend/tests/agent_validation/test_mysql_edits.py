"""T15、T28。仅在新建的隔离 MySQL 上运行真实提交交错。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os
from threading import Event
from time import monotonic, sleep
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from .controlled import CHAPTER
from .test_fact_batches import facts_task

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


@contextmanager
def hold_chapter():
    """只安排锁等待，不写入业务数据。"""
    url = isolated_mysql_url(os.environ[TARGET_ENV])
    engine = create_engine(url.set(drivername='mysql+pymysql'))
    try:
        with engine.connect() as gate:
            gate.exec_driver_sql("SELECT id FROM chapters WHERE id='chapter' FOR UPDATE")
            yield gate
    finally:
        engine.dispose()


def wait_locks(gate, count, table="chapters", key="chapter"):
    deadline = monotonic() + 5
    while monotonic() < deadline:
        statements = [row['Info'] or '' for row in gate.exec_driver_sql('SHOW FULL PROCESSLIST').mappings()]
        if sum('FOR UPDATE' in sql and table in sql and f"'{key}'" in sql for sql in statements) >= count:
            return
        sleep(.02)
    pytest.fail(f'未形成 {count} 个 {table} 锁等待')


def test_competing_decisions():
    client = None

    def prepare(api, chapter):
        nonlocal client
        client = api

    def history():
        return client.get(CHAPTER + '/history').raise_for_status().json()['data']

    with facts_task('阿旧出场。灯亮。门开。', prepare=prepare, mysql=True) as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('灯亮'), event('门开')],
                                        no_additions=[dict(start=0, excerpt='阿旧出场。', reason='无新增')])), 'stop'))
        assert analyze('story_facts')['status'] == 'succeeded'
        replies.append((json.dumps(dict(summary='灯亮了。', events=[1],
                                        assessments=[dict(start=0, impact='无新增', reason='仅介绍人物')])), 'stop'))
        task = analyze('outline')
        original = task['result']['outline']
        before = read()
        records = history()

        def edit(summary, action, reason):
            return dict(request_id=str(uuid4()), expected_basis_version=before['basis_version'],
                        outline_edit=dict(original=original, summary=summary, items=[]),
                        relation_decisions=[dict(subject='event', action=action, reason=reason,
                                                 evidence=[before['understanding']['events'][1]])])

        first = edit('灯光乍现。', '暂缓', '开门者待查')
        second = edit('灯已亮起。', '确认当前判断', '只确认门开')
        with ThreadPoolExecutor(2) as pool:
            with hold_chapter() as gate:
                lost = pool.submit(client.patch, CHAPTER, json=first, timeout=3)
                wait_locks(gate, 1)
                later = pool.submit(client.patch, CHAPTER, json=second, timeout=10)
                wait_locks(gate, 2)
                assert read() == before and history() == records
                with pytest.raises(httpx.ReadTimeout):
                    lost.result()
                assert not later.done()
            assert later.result().status_code == 409, later.result().text
        receipt = client.get(CHAPTER + '/receipts/' + first['request_id']).raise_for_status().json()['data']
        saved = read()
        assert saved['summary'] == receipt['summary'] == '灯光乍现。'
        assert saved['raw_text'] == before['raw_text']
        decision = saved['understanding']['events'][1]['judgments']['event']
        assert decision == dict(action='暂缓', reason='开门者待查', pending_review=True)
        updated = history()
        assert updated[1:] == records and updated[0]['understanding'] == saved['understanding']
        assert client.patch(CHAPTER, json=first).raise_for_status().json()['data'] == receipt
        assert client.patch(CHAPTER, json=dict(second, request_id=first['request_id'])).status_code == 409
        assert read() == saved and history() == updated
        result = client.get(f"/api/v1/film/tasks/{task['task_id']}/result").raise_for_status().json()['data']
        assert result['result'] == task['result'] and len(receipts) == 4


@pytest.mark.parametrize('first', ['deliver', 'edit', 'cancel'])
def test_late_outline(first):
    client = None

    def prepare(api, chapter):
        nonlocal client
        client = api

    arrived, release = Event(), Event()

    def answer(_):
        arrived.set()
        assert release.wait(20)
        return json.dumps(dict(summary='灯亮了。', events=[1],
                               assessments=[dict(start=0, impact='无新增', reason='仅介绍人物')]))

    with facts_task('阿旧出场。灯亮。', prepare=prepare, mysql=True) as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('灯亮')],
                                        no_additions=[dict(start=0, excerpt='阿旧出场。', reason='无新增')])), 'stop'))
        facts = analyze('story_facts')
        before = read()
        records = client.get(CHAPTER + '/history').raise_for_status().json()['data']
        replies.append((answer, 'stop'))
        body = dict(request_id=str(uuid4()), scope='outline', basis_version=before['basis_version'],
                    followup=dict(task_id=facts['task_id'], intent='reanalyze_with_new_budget'))
        endpoint = CHAPTER + '/analysis/tasks'
        task = client.post(endpoint, json=body).raise_for_status().json()['data']['task_id']
        path = '/api/v1/film/tasks/' + task
        try:
            assert arrived.wait(10)
            if first == 'cancel':
                assert client.post(path + '/cancel', json={}).raise_for_status().json()['data']['cancel_requested']
            elif first == 'edit':
                client.patch(CHAPTER, json=dict(expected_basis_version=before['basis_version'],
                                                raw_text='阿旧出场。灯灭。')).raise_for_status()
            else:
                # Worker 先锁任务、等待交付。取消同时在等待同一任务行。
                with ThreadPoolExecutor(1) as pool:
                    with hold_chapter() as gate:
                        release.set()
                        wait_locks(gate, 1)
                        cancel = pool.submit(client.post, path + '/cancel', json={})
                        wait_locks(gate, 1, 'tasks', task)
                        assert not cancel.done() and read() == before
                    response = cancel.result().raise_for_status().json()['data']
                    assert response['status'] == 'succeeded' and not response['cancel_requested']
        finally:
            release.set()
        deadline = monotonic() + 10
        while monotonic() < deadline:
            status = client.get(path + '/status').raise_for_status().json()['data']['status']
            if status in ('succeeded', 'failed', 'cancelled'):
                break
            sleep(.05)
        result = client.get(path + '/result').raise_for_status().json()['data']
        current = read()
        updated = client.get(CHAPTER + '/history').raise_for_status().json()['data']
        if first == 'cancel':
            assert status == 'cancelled' and current == before
        elif first == 'edit':
            assert status == 'succeeded' and not result['result']['applied']
            assert current['raw_text'] == '阿旧出场。灯灭。' and not current['understanding'].get('outline')
        else:
            assert status == 'succeeded' and result['result']['applied']
            assert current['understanding']['outline']['summary'] == '灯亮了。'
        assert updated[int(first == 'edit'):] == records
        assert client.post(endpoint, json=body).raise_for_status().json()['data']['task_id'] == task
        assert client.post(endpoint, json=dict(body, scope='classification')).status_code == 409
        assert read() == current and len(receipts) == 4
