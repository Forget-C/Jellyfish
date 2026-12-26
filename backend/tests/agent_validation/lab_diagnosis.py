"""真实回读取证，诊断、补查和复核分别与受控端实收对照。"""

import json
import sqlite3
from contextlib import closing

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.agent_validation.lab_tool_calls import read
from tests.simplification_baseline import workload


@pytest.mark.parametrize('limit', [1, 0])
def test_correct_mistaken_tool_reference(limit):
    source = '天亮时，雨终于停了。'
    task = [{'id': 'short', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': source}),
    }}]
    draft = {'simplified_script_text': '雨停。', 'simplification_summary': '保留变化。'}

    def mistake(_body):
        with closing(sqlite3.connect(database)) as db:
            db.execute("""UPDATE experiment_messages SET payload=json_set(payload,
                       '$._execution_progress.layers.operation.limits.corrections', ?)
                       WHERE role='user'""", (limit,))
            db.commit()
        return read('wrong', turn_id='0', tool_call_id='missing')

    def look_up(_body):
        state = payload(database, session, 0)['_execution_progress']
        assert not state['layers']['operation']['settled'].get('corrections')
        return read('catalogue', turn_id='0')

    cases = iter([(task, 'tool_calls'), (json.dumps(draft), 'stop'), (mistake, 'tool_calls'),
                  (look_up, 'tool_calls'), (read('check', turn_id='0', tool_call_id='short'), 'tool_calls'),
                  ('核实原稿为雨停。', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling={'declaration': 'supported'})
        session, url = _chat(client)
        command = {'request_id': '0', 'text': source}
        assert client.post(url + '/turns', json=command).status_code == 202
        events = _finished(client, url)
        row = payload(database, session, 0)
        progress = row['_execution_progress']
        assert client.post(url + '/turns', json=command).status_code == 202
        assert _finished(client, url) == events
        assert len(receipts) == (6 if limit else 4)
        for layer in progress['layers'].values():
            assert layer['settled'].get('corrections', 0) == limit
            assert layer['settled']['tools'] == (4 if limit else 2)
        assert 'unavailable' in receipts[3]['request']['messages'][-1]['content']
        if not limit:
            assert events[-1]['type'] == 'turn.failed'
            return
        assert events[-1]['type'] == 'turn.completed'
        assert 'short' in receipts[4]['request']['messages'][-1]['content']
        assert '雨停。' in receipts[5]['request']['messages'][-1]['content']
        corrections = [call['correction'] for call in progress['calls'].values() if call.get('correction')]
        assert len(corrections) == 2 and corrections[0] == corrections[1]
        assert corrections[0]['kind'] == 'semantic'
        reads = row['_chat_tool_results']
        diagnosis = reads['wrong']['lookup']['diagnosis']
        assert reads['catalogue']['lookup']['correction'] == reads['check']['lookup']['correction'] == diagnosis
        assert reads['catalogue']['lookup']['excluded'] == 'missing'
        assert reads['check']['lookup']['resolved']
        assert reads['check']['delivered_by'] in progress['requests']
        assert 'lookup:' not in str(events) + str(receipts)


def test_no_new_direction_stops_repeated_index_before_dispatch():
    cases = iter([(read('empty'), 'tool_calls'), (('再查一次。', read('repeat')), 'tool_calls'),
                  ('没有结果', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '查询历史记录。'}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert len(receipts) == 2
        assert events[-1]['type'] == 'turn.failed'
        assert '没有新进展' in events[-1]['payload']['text']
        assert client.post(url + '/turns', json=body).status_code == 202
        assert events == _finished(client, url) and len(receipts) == 2
        state = payload(database, session, 0)['_execution_progress']
        assert state['layers']['operation']['settled']['tools'] == 1


def test_stalled_scope_keeps_other_batch_work_and_cannot_reuse_receipt():
    cases = iter([(read('empty'), 'tool_calls'),
                  (read('blocked') + read('another', turn_id='0'), 'tool_calls'),
                  (read('empty'), 'tool_calls'), ('不应请求', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '分别核实全会话和本轮的记录。'}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        outputs = {m['tool_call_id']: json.loads(m['content']) for m in receipts[2]['request']['messages']
                   if m['role'] == 'tool'}
        assert outputs['blocked']['status'] == 'no_progress'
        assert outputs['another']['results'] == []
        assert len(receipts) == 3 and events[-1]['type'] == 'turn.failed'
        state = payload(database, session, 0)['_execution_progress']
        assert state['layers']['operation']['settled']['tools'] == 2


def test_two_unproductive_directions_do_not_buy_another_model_request():
    ref = {'turn_id': '0', 'tool_call_id': 'missing'}
    cases = iter([(read('receipt', **ref), 'tool_calls'), (read('current', view='current', **ref), 'tool_calls'),
                  ('不应请求', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        assert client.post(url + '/turns', json={'request_id': '0', 'text': '查回任务和当前状态。'}).status_code == 202
        events = _finished(client, url)
        assert len(receipts) == 2
        assert events[-1]['type'] == 'turn.failed'
        row = payload(database, session, 0)
        assert row['_execution_progress']['layers']['operation']['settled']['tools'] == 2
        assert 'delivered_by' not in row['_chat_tool_results']['current']
