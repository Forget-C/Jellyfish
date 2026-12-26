"""M-02。模型同批提出两项动作，核对原会话、两层累计与回环实收。"""

from collections import Counter, deque
from functools import partial
from itertools import product
import json
import os
from threading import Event
from time import monotonic, sleep

import pymysql
import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, _submit
from tests.agent_validation.lab_reply import _chat, _finished
from tests.agent_validation.lab_simplification import DRAFT, SOURCE
from tests.agent_validation.lab_tool_calls import read
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import wait_for, workload


def _calls(resource):
    if resource == 'corrections':
        return read('index1', turn_id='0') + read('index2', turn_id='1')
    if resource == 'tools':
        return [dict(_submit(key + SOURCE)[0], id=key) for key in ('alpha', 'beta')]
    return [{'id': key, 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': key + SOURCE}),
    }} for key in ('alpha', 'beta')]


def _wait_for_contention(cursor):
    deadline = monotonic() + 5
    while monotonic() < deadline:
        cursor.execute("SELECT w.requesting_thread_id, w.blocking_thread_id FROM performance_schema.data_lock_waits w "
                       "JOIN performance_schema.data_locks l ON l.engine_lock_id=w.requesting_engine_lock_id "
                       "WHERE l.object_schema=DATABASE() AND l.object_name='experiment_sessions' "
                       "AND w.requesting_thread_id != w.blocking_thread_id")
        if threads := cursor.fetchone():
            return threads
        sleep(.01)
    pytest.fail('未观测到两个连接同时争用原会话')


def _batch(client, cursor, cases, receipts, resource, layer, reverse, limit):
    session, url = _chat(client)
    calls = _calls(resource)
    if reverse:
        calls.reverse()

    restricted = Event()

    def first(_request):
        cursor.execute("UPDATE experiment_messages SET payload=json_set(payload, %s, %s) "
                       "WHERE session_id=%s AND role='user'",
                       (f'$._execution_progress.layers.{layer}.limits.{resource}', limit, session))
        assert cursor.rowcount == 1
        restricted.set()
        return calls

    cases.clear()
    if resource == 'corrections':
        # 两处独立的来源缺失，各自要求在原范围补查。
        missing = read('bad1', turn_id='0', tool_call_id='missing') + read('bad2', turn_id='1', tool_call_id='missing2')
        cases.append((missing, 'tool_calls'))
    cases.extend([(first, 'tool_calls'), (json.dumps(DRAFT), 'stop'), (json.dumps(DRAFT), 'stop'), ('已完成', 'stop')])
    receipts.clear()
    prompt = {'tools': '分别提交后台精简', 'requests': '分别即时精简', 'corrections': '分别核实两条记录并补查索引'}
    body = {'request_id': '0', 'text': prompt[resource] + ' alpha' + SOURCE + ' beta' + SOURCE}
    accepted = client.post(url + '/turns', json=body).raise_for_status().json()['data']
    assert restricted.wait(8)
    threads = _wait_for_contention(cursor) if resource == 'tools' else None
    events = _finished(client, url)
    history = _history(client, url)
    assert client.post(url + '/turns', json=body).raise_for_status().json()['data'] == accepted
    assert _finished(client, url) == events
    assert _history(client, url) == history
    identifiers = {item['id'] for item in calls}
    runs = [item for item in history['tool_calls']['0'] if item['id'] in identifiers]
    executed = [item['id'] for item in runs if item['state'] == 'completed']
    sufficient = resource == 'requests' and limit == 4
    assert events[-1]['type'] == ('turn.completed' if sufficient else 'turn.failed')
    assert len(executed) == (2 if sufficient else 1), runs
    assert {item['id'] for item in runs if item['state'] == 'failed'} == identifiers - set(executed)
    expected = 4 if sufficient else 1 if resource == 'tools' else 2
    assert len(receipts) == expected
    cursor.execute("SELECT payload FROM experiment_messages WHERE session_id=%s AND role='user'", session)
    row = json.loads(cursor.fetchone()[0])
    state = row['_execution_progress']
    assert set(row['_chat_tool_results']) & identifiers == set(executed)
    assert len(state['requests']) == expected
    for account in state['layers'].values():
        assert account['settled']['requests'] == expected
        assert account['settled']['input'] == 200 * expected
        assert account['settled']['output'] == 10 * expected
        assert account['settled']['tools'] == len(executed) + (2 if resource == 'corrections' else 0)
        assert account['settled'].get('corrections', 0) == int(resource == 'corrections')
        assert not any(account['reserved'].values())
    budget = state['layers'][layer]
    assert budget['limits'][resource] - budget['settled'][resource] == int(resource == 'requests' and not sufficient)
    print(session, resource, layer, reverse, executed, threads, expected, flush=True)
    if resource == 'requests':
        assert {item['simplification_tool'] for item in state['requests'].values()
                if item.get('simplification_tool')} == set(executed)
        for key in executed:
            assert any(key + SOURCE in str(item['request']['messages']) for item in receipts[1:1 + len(executed)])
    if resource == 'tools':
        task, = [message for message in history['messages'] if message['role'] == 'task']
        assert task['status'] == 'queued' and task['payload']['tool_call_id'] == executed[0]
        return url, task['task_id'], executed[0]


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_last_share():
    cases = deque()
    handler = partial(provider, usage={'prompt_tokens': 200, 'completion_tokens': 10})
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=handler) as (client, _, receipts, launch):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        queued = []
        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s',
                           (json.dumps({'native_streaming': {'declaration': 'unsupported'}}),))
            # 延长首个工具扣减事务以观察同批另一连接争锁，不写入业务数据。
            cursor.execute("""CREATE TRIGGER observe_overlap BEFORE UPDATE ON experiment_messages FOR EACH ROW
                           BEGIN IF NEW.role='user' AND NEW.payload->'$._execution_progress.layers.task.settled.tools'=1
                             AND OLD.payload->'$._execution_progress.layers.task.settled.tools' IS NULL
                           THEN DO SLEEP(0.35); END IF; END""")
            for resource in ('tools', 'requests', 'corrections'):
                for layer, reverse in product(('task', 'operation'), (False, True)):
                    result = _batch(client, cursor, cases, receipts, resource, layer, reverse,
                                    3 if resource == 'requests' else 1)
                    if result:
                        queued.append(result)
                if resource == 'tools':
                    cursor.execute('DROP TRIGGER observe_overlap')
            _batch(client, cursor, cases, receipts, 'requests', 'operation', False, 4)

        cases.clear()
        receipts.clear()
        cases.extend([(json.dumps(DRAFT), 'stop')] * len(queued))
        worker = launch()
        for url, task_id, _ in queued:
            def completed():
                task, = [message for message in _history(client, url)['messages'] if message['role'] == 'task']
                return task['task_id'] == task_id and task['status'] == 'succeeded'

            wait_for(worker, completed)
        assert len(receipts) == len(queued) == 4
        for key, count in Counter(item[2] for item in queued).items():
            assert sum(key + SOURCE in str(item['request']['messages']) for item in receipts) == count
