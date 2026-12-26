"""实验室逐次回读，核实公开详情与原轮次消耗。"""

import json
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.simplification_baseline import workload


def read(call_id, **arguments):
    return [{'id': call_id, 'type': 'function', 'function': {
        'name': 'read_tool_result', 'arguments': json.dumps(arguments),
    }}]


def test_repeat_empty_reads_are_distinct_and_replay_costs_nothing():
    cases = iter([(read('list'), 'tool_calls'), (read('again', tool_call_id='private-target'), 'tool_calls'),
                  ('没有结果', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '查两次'}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert events[-1]['type'] == 'turn.completed'
        calls = [e['payload'] for e in events if e['type'] == 'tool.completed']
        assert [call['tool_call_id'] for call in calls] == ['list', 'again']
        for call in calls:
            assert set(call) == {'tool_call_id', 'tool', 'state', 'started_at', 'duration_ms'}
            assert call['tool'] == 'read_tool_result' and call['duration_ms'] >= 0
        assert 'private-target' not in str(calls)
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url) == events
        assert len(receipts) == 3
        history = client.get(url + '/snapshot').json()['data']['history']
        assert history['tool_calls']['0'] == [
            {'id': call['tool_call_id'], 'name': 'read_tool_result', 'state': 'completed',
             'started_at': call['started_at'], 'duration_ms': call['duration_ms']} for call in calls
        ]
        state = payload(database, session, 0)['_execution_progress']
        assert state['layers']['operation']['settled']['tools'] == 2


def test_invalid_read_does_not_spend_a_tool():
    cases = iter([(read('bad', offset=-1), 'tool_calls'), ('参数错误', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        assert client.post(url + '/turns', json={'request_id': '0', 'text': '查看记录'}).status_code == 202
        events = _finished(client, url)
        failed, = [e['payload'] for e in events if e['type'] == 'tool.failed']
        assert failed['tool_call_id'] == 'bad' and 'offset' not in str(failed)
        assert len(receipts) == 2 and events[-1]['type'] == 'turn.completed'
        state = payload(database, session, 0)['_execution_progress']
        assert not state['layers']['operation']['settled'].get('tools')


def test_multiple_results_keep_independent_delivery_evidence():
    """同批回读先持久化，下一次请求被拒绝时仍能区分待送结果。"""
    from contextlib import closing
    import sqlite3

    def batch(_request):
        if restricted:
            with closing(sqlite3.connect(database)) as db:
                # 第 47 票已在末笔请求禁止纯取材。本样本在两项取得后、送达前才收紧。
                db.execute("""CREATE TRIGGER restrict_delivery AFTER UPDATE OF payload ON experiment_messages
                           WHEN NEW.role='user'
                             AND json_extract(NEW.payload, '$._chat_tool_results.index') IS NOT NULL
                             AND json_extract(NEW.payload, '$._chat_tool_results.look') IS NOT NULL
                             AND json_extract(NEW.payload, '$._execution_progress.layers.operation.limits.requests') > 1
                           BEGIN UPDATE experiment_messages SET payload=json_set(payload,
                               '$._execution_progress.layers.operation.limits.requests', 1) WHERE id=NEW.id;
                           END""")
                db.commit()
        return read('index') + read('look', turn_id='0', tool_call_id='unknown')

    for restricted in (True, False):
        cases = iter([(batch, 'tool_calls'), ('无可用结果', 'stop')])
        with workload(cases, provider_handler=provider) as (client, database, receipts, _):
            profile(database)
            session, url = _chat(client)
            body = {'request_id': '0', 'text': '分别查看索引和原记录。'}
            assert client.post(url + '/turns', json=body).status_code == 202
            events = _finished(client, url)
            assert events[-1]['type'] == ('turn.failed' if restricted else 'turn.completed')
            assert client.post(url + '/turns', json=body).status_code == 202
            assert _finished(client, url) == events
            row = payload(database, session, 0)
            results = row['_chat_tool_results']
            assert set(results) == {'index', 'look'}
            assert row['_execution_progress']['layers']['operation']['settled']['tools'] == 2
            if restricted:
                assert len(receipts) == 1
                assert all('delivered_by' not in record for record in results.values())
            else:
                assert len(receipts) == 2
                sent = {m['tool_call_id']: m['content'] for m in receipts[-1]['request']['messages']
                        if m['role'] == 'tool'}
                assert sent == {key: record['content'] for key, record in results.items()}
                assert results['index']['delivered_by'] == results['look']['delivered_by']
