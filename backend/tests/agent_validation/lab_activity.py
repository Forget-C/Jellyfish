"""S02a 活跃时间。按持久化进展对照受控等待、原回执和实际外发。"""

from time import sleep

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.simplification_baseline import workload


def test_linked_turn_time_accumulates_only_when_running():
    def delayed(_request):
        sleep(1.05)
        return '晴'

    with workload(iter([(delayed, 'stop'), (delayed, 'stop')]),
                  provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        command = {'request_id': '0', 'text': '描述天气'}
        assert client.post(url + '/turns', json=command).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        first = payload(database, session, 0)['_execution_progress']
        assert first['layers']['task']['settled']['seconds'] >= 1
        assert first['active_ms'] >= 1050
        assert client.post(url + '/turns', json=command).status_code == 202
        sleep(1.05)
        assert payload(database, session, 0)['_execution_progress'] == first
        linked = {**command, 'request_id': '1', 'operation_link': {'turn_id': '0', 'intent': 'continue'}}
        assert client.post(url + '/turns', json=linked).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        root = payload(database, session, 0)['_execution_progress']
        second = payload(database, session, 1)['_execution_progress']
        assert root['active_ms'] == first['active_ms']
        assert second['active_ms'] >= 1050 and 'operation' not in second['layers']
        assert root['operation_active_ms'] == root['active_ms'] + second['active_ms']
        assert root['layers']['operation']['settled']['seconds'] == root['operation_active_ms'] // 1000
        assert len(receipts) == 2
        print(session, root['active_ms'], second['active_ms'], root['operation_active_ms'])


def test_model_wait_spends_the_remaining_second_before_a_tool():
    from contextlib import closing
    import sqlite3

    from tests.agent_validation.lab_tool_calls import read

    def slow_decision(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_set(payload, "
                       "'$._execution_progress.layers.operation.limits.seconds', 1) WHERE role='user'")
            db.commit()
        sleep(1.05)
        return read('index')

    with workload(iter([(slow_decision, 'tool_calls'), ('不应发送', 'stop')]),
                  provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        command = {'request_id': '0', 'text': '查一下索引'}
        assert client.post(url + '/turns', json=command).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.failed'
        assert len(receipts) == 1
        state = payload(database, session, 0)['_execution_progress']
        for layer in state['layers'].values():
            assert layer['settled']['seconds'] >= 1 and layer['settled']['requests'] == 1
            assert not layer['settled'].get('tools')
