"""T15、T28 公开任务与章节写入竞争。每个节点独占一个回环 MySQL 8 空库。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os
from threading import Event
from time import monotonic, sleep
from uuid import uuid4

import pytest
from sqlalchemy import create_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_mysql_budget import measured
from .test_owner_correction import call, feedback

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


@contextmanager
def hold_chapter():
    """仅调度，验证直接和间接的等待链。没有同时排队就不能算发生了竞争。"""
    url = isolated_mysql_url(os.environ[TARGET_ENV])
    engine = create_engine(url.set(drivername='mysql+pymysql'))
    try:
        with engine.begin() as gate:
            gate.exec_driver_sql("SELECT id FROM chapters WHERE id='chapter' FOR UPDATE")

            def waiting(count):
                limit = monotonic() + 4
                while monotonic() < limit:
                    actual = gate.exec_driver_sql("""
                        WITH RECURSIVE waiting AS (
                          SELECT requesting_thread_id AS id FROM performance_schema.data_lock_waits w
                          JOIN performance_schema.threads t ON t.thread_id=w.blocking_thread_id
                          WHERE t.processlist_id=CONNECTION_ID()
                          UNION DISTINCT
                          SELECT requesting_thread_id FROM performance_schema.data_lock_waits w
                          JOIN waiting ON waiting.id=w.blocking_thread_id
                        ) SELECT COUNT(*) FROM waiting
                    """).scalar_one()
                    if actual == count:
                        return
                    sleep(.01)
                pytest.fail(f'未形成等待链，期待 {count}，实际 {actual}')

            yield waiting
    finally:
        engine.dispose()


def discard(client, method, path, **options):
    """服务端已应答，传输层在调用方取得任何业务字段前断开。"""
    with client.stream(method, path, **options) as response:
        response.raise_for_status()


def test_fact_delivery(monkeypatch):
    raw = '林渡拥有眼镜。'
    replies = [(json.dumps(value), 'stop') for value in (
        dict(classifications=[dict(excerpt=raw, category='剧情正文')]),
        dict(identities=[dict(unit=1, excerpt=name, name=name, reason='直接出现', attributes=dict(kind=kind))
                         for name, kind in [('林渡', 'person'), ('眼镜', 'object')]]))]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        def read(path=CHAPTER):
            return client.get(path).raise_for_status().json()['data']

        def submit(body):
            return client.post(CHAPTER + '/analysis/tasks', json=body)

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        followup = {}
        for scope in ('classification', 'identity_reading'):
            task = execute(client, worker, submit(dict(scope=scope, request_id=str(uuid4()),
                                                       basis_version=read()['basis_version'], **followup)))
            assert task['status'] == 'succeeded', task
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
        ids = {p['name']: p['id'] for p in task['result']['identity_reading']['identities']}
        claim = dict(start=0, excerpt=raw, code='owns', source=ids['林渡'], target=ids['眼镜'], scope='现实')
        arrived, release = Event(), Event()

        def answer(_):
            arrived.set()
            assert release.wait(20)
            return json.dumps(dict(findings=[dict(claim=claim, kind='客观归属', reason='原文明示', counter=[])]))

        replies.extend([(json.dumps(dict(relations=[claim])), 'stop'),
                        (call('search_source', query='眼镜'), 'tool_calls'), (answer, 'stop')])
        before = read()
        body = dict(scope='story_facts', request_id=str(uuid4()), basis_version=before['basis_version'], **followup)
        history = CHAPTER + '/history'
        previous = read(history)
        with ThreadPoolExecutor(3) as pool:
            with hold_chapter() as waiting:
                lost = pool.submit(discard, client, 'POST', CHAPTER + '/analysis/tasks', json=body)
                waiting(1)
                pending = []
                for i, value in enumerate([body, dict(body, suggestion='改判')], 2):
                    pending.append(pool.submit(submit, value))
                    waiting(i)
            lost.result()
            accepted, changed = [job.result() for job in pending]
            assert accepted.raise_for_status().json()['data']['reused']
            assert changed.status_code == 409, changed.text
            task_id = accepted.raise_for_status().json()['data']['task_id']
            path = '/api/v1/film/tasks/' + task_id
            assert arrived.wait(20)
            assert submit(body).raise_for_status().json()['data']['task_id'] == task_id
            assert read() == before and len(receipts) == 5
            with hold_chapter() as waiting:
                release.set()
                waiting(1)
                cancellation = pool.submit(client.post, path + '/cancel', json={})
                waiting(2)
            cancelled = cancellation.result().raise_for_status().json()['data']
            assert cancelled['status'] == 'succeeded' and not cancelled['cancel_requested'], cancelled
        assert feedback(receipts[-1]['request'], 'search_source')['matches']
        discard(client, 'GET', path + '/result')
        result = execute(client, worker, submit(body))
        assert result['task_id'] == task_id and result['result']['applied']
        assert read(path + '/result') == result
        relation, = read()['understanding']['relations']
        assert relation['source'] == ids['林渡'] and not relation.get('pending_review')
        assert len(receipts) == 5 and read(history) == previous
        check_editors(client, monkeypatch, read(), previous, task_id)
        assert len(receipts) == 5


def check_editors(client, monkeypatch, chapter, previous, task_id):
    """另一个受控成员走同一个公开路由，撤去操作资格后仅能重读本人回执。"""
    from fastapi.testclient import TestClient
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool
    from app.api.identity import current_principal
    from app.api.permissions import get_permission_policy
    from app.dependencies import get_db
    from app.main import app
    from tests.test_file_access_api import Members

    members = Members()
    members.tenant = 'default'
    members.user = 'editor'
    members.operate = {'project'}
    members.read = {'project'}
    sessions = async_sessionmaker(create_async_engine(isolated_mysql_url(os.environ[TARGET_ENV]), poolclass=NullPool))

    async def database():
        async with sessions.begin() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, current_principal, members.current)
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: members)
    monkeypatch.setitem(app.dependency_overrides, get_db, database)
    editor = TestClient(app)
    assert editor.get(CHAPTER).raise_for_status().json()['data'] == chapter
    evidence = chapter['understanding']['relations']

    def decision(action, reason):
        return dict(request_id=str(uuid4()), expected_basis_version=chapter['basis_version'],
                    relation_decisions=[dict(action=action, reason=reason, evidence=evidence)])

    confirm = decision('确认当前判断', '复核原文归属')
    remove = decision('核实不存在并移除', '只保管不拥有')
    with ThreadPoolExecutor(2) as pool:
        with hold_chapter() as waiting:
            first = pool.submit(discard, editor, 'PATCH', CHAPTER, json=confirm)
            waiting(1)
            second = pool.submit(client.patch, CHAPTER, json=remove)
            waiting(2)
        first.result()
        conflict = second.result()
        assert conflict.status_code == 409 and '核对差异' in conflict.text, conflict.text

    receipt = CHAPTER + '/receipts/' + confirm['request_id']
    saved = editor.get(receipt).raise_for_status().json()['data']
    assert saved['manual_decisions'][-1]['reason'] == '复核原文归属'
    assert client.get(receipt).status_code == 404
    assert client.get(CHAPTER + '/receipts/' + remove['request_id']).json()['data'] is None
    assert editor.patch(CHAPTER, json=confirm).raise_for_status().json()['data'] == saved
    members.operate = set()
    assert editor.get(receipt).raise_for_status().json()['data'] == saved
    assert editor.patch(CHAPTER, json=confirm).status_code == 403
    undo = dict(request_id=str(uuid4()), undo_fact_task_id=task_id, expected_basis_version=saved['basis_version'])
    assert editor.patch(CHAPTER, json=undo).status_code == 403
    assert client.patch(CHAPTER, json=undo).status_code == 409
    latest = client.get(CHAPTER).raise_for_status().json()['data']
    for key in ('basis_version', 'understanding', 'manual_decisions'):
        assert latest[key] == saved[key]
    record, *older = client.get(CHAPTER + '/history').json()['data']
    assert older == previous
    assert record['initiated_by'] == ['admin']
    assert record['saved_by'] == record['decided_by'] == 'editor'


@pytest.mark.parametrize('when', ['before', 'after'])
def test_reference_change_during_lookup(when):
    from .test_fact_resume import reference_chapter

    with reference_chapter(mysql=True) as (client, receipts, worker, _, read, submit, replies, person, first):
        arrived, release = Event(), Event()

        def hold(value):
            def answer(_):
                arrived.set()
                assert release.wait(20)
                return value
            return answer

        lookup = call('search_source', query='他')
        event = dict(start=8, excerpt='他离开。', action='离开', nature='实际发生', layer='现实',
                     story_time='待定', audience='可见',
                     participants=[dict(start=8, excerpt='他', identity_id=first, role='主体')])
        answer = json.dumps(dict(events=[event]))
        replies.extend([(hold(lookup) if when == 'before' else lookup, 'tool_calls'),
                        (hold(answer) if when == 'after' else answer, 'stop')])
        accepted = submit('story_facts').raise_for_status()
        try:
            assert arrived.wait(15)
            assert len(receipts) == (4 if when == 'before' else 5)
            if when == 'after':
                assert feedback(receipts[-1]['request'], 'search_source')['matches']
            change = dict(source_identities=[person], expected_basis_version=read()['basis_version'])
            client.patch(CHAPTER, json=change).raise_for_status()
            changed = read()
            assert changed['source_identities'][0]['references'][0]['targets'] == ['zhou']
            history = client.get(CHAPTER + '/history').json()['data']
        finally:
            release.set()
        task = execute(client, worker, accepted)
        if when == 'before':
            assert task['status'] == 'failed' and '依据' in task['error'], task['error']
            assert len(receipts) == 4
        else:
            assert task['status'] == 'succeeded' and not task['result']['applied'], task
            assert '依据已变化' in task['result']['not_applied_reason']
            assert len(receipts) == 5
        assert read() == changed
        assert client.get(CHAPTER + '/history').json()['data'] == history


def test_replay_during_correction():
    """实际分类和身份。转交错误归属的提交、反馈、修正三次在途时重复受理。"""
    from .test_chapter_owner_review import check_ownership

    def replay(client, body, replies, receipts):
        gates = [(Event(), Event()) for _ in range(3)]

        def pause(value, arrived, release):
            def answer(_):
                arrived.set()
                assert release.wait(20)
                return value
            return answer

        for i, gate in enumerate(gates, 2):
            value, delivery = replies[i]
            replies[i] = pause(value, *gate), delivery
        endpoint = CHAPTER + '/analysis/tasks'
        accepted = client.post(endpoint, json=body).raise_for_status()
        task_id = accepted.json()['data']['task_id']
        try:
            for i, (arrived, release) in enumerate(gates, 3):
                assert arrived.wait(15) and len(receipts) == i
                replayed = client.post(endpoint, json=body).raise_for_status().json()['data']
                assert replayed['reused'] and replayed['task_id'] == task_id
                assert client.post(endpoint, json=dict(body, suggestion='另判')).status_code == 409
                assert client.get(CHAPTER).json()['data']['basis_version'] == body['basis_version']
                release.set()
        finally:
            for _, release in gates:
                release.set()
        return accepted

    check_ownership('tool', None, mysql_delivery=replay)


def test_same_second_analysis_history():
    """排队即取消，无需外发。原文分析仍需逐次确认上一次任务，列表每页只读一项。"""
    with workload(iter(()), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=measured, mysql=True) as (client, _, receipts, _):
        version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
        client.patch(CHAPTER, json=dict(expected_basis_version=version, raw_text='门开。')).raise_for_status()
        tasks = '/api/v1/film/tasks'
        endpoint = CHAPTER + '/analysis/tasks'
        query = dict(target_type='chapter_analysis', target_id='chapter', limit=1)
        ids = []

        def submit(parent):
            body = dict(request_id=str(uuid4()))
            if parent:
                body['followup'] = dict(intent='reanalyze_with_new_budget', task_id=parent)
            return client.post(endpoint, json=body)

        for _ in range(10):
            response = submit(ids[-1] if ids else None)
            assert response.status_code == 201, response.text
            task_id = response.json()['data']['task_id']
            ids.append(task_id)
            client.post(tasks + '/' + task_id + '/cancel', json={}).raise_for_status()
        assert submit(ids[-2]).status_code == 409
        seen = []
        for expected in reversed(ids):
            page = client.get(tasks, params=query).raise_for_status().json()['data']
            item, = page['items']
            assert item['task_id'] == expected
            seen.append(item['created_at_ts'])
            query['cursor'] = page['next_cursor']
        assert query['cursor'] is None and len(set(seen)) < len(ids) and not receipts
