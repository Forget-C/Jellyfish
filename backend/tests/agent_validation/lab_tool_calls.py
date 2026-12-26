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
