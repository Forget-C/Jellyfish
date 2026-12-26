"""受控 V2。仅在 workload 的独立 SQLite 观察已提交的调用预占与结算。"""

from contextlib import closing
from hashlib import sha256
import json
import sqlite3
from time import monotonic, sleep

import pytest

from tests.agent_validation.controlled import provider
from tests.simplification_baseline import workload


def ask(client, url, index, text):
    turn = str(index)
    accepted = client.post(url + '/turns', json={'request_id': turn, 'text': text})
    assert accepted.status_code == 202, accepted.text
    end = monotonic() + 8
    while monotonic() < end:
        events = client.get(url + '/events', params={'follow': False})
        for line in events.text.splitlines():
            if line.startswith('data: '):
                event = json.loads(line[6:])
                if event['turn_id'] == turn and event['type'] in ('turn.completed', 'turn.failed', 'turn.interrupted'):
                    assert event['type'] == 'turn.completed', event
                    return
        sleep(.03)
    pytest.fail(events.text)


def payload(database, session, index):
    with closing(sqlite3.connect(database, timeout=1)) as db:
        db.execute('BEGIN IMMEDIATE')
        assert db.execute('SELECT count(*) FROM tasks').fetchone()[0] == 0
        row = db.execute("SELECT payload FROM experiment_messages WHERE session_id=? AND role='user' "
                         "AND json_extract(payload, '$.turn_id')=?", (session, str(index))).fetchone()
        return json.loads(row[0])


@pytest.mark.parametrize('segments', [1, 3])
def test_compaction_usage(segments):
    observations, usage, cases = [], {}, []

    def record(_body):
        observations.append(payload(database, session, 0).get('_compaction_progress'))
        usage.clear()
        usage.update([{'prompt_tokens': 110, 'completion_tokens': 12}, {'completion_tokens': 11}, {}][len(observations)-1])
        return '尚需决定蓝色'

    def handler(receipts, scenario):
        return provider(receipts, scenario, usage=usage)

    with workload(iter(cases), provider_handler=handler) as (client, database, receipts, _):
        def profile(**limits):
            with closing(sqlite3.connect(database)) as db:
                caps = {'native_streaming': {'declaration': 'unsupported'}, **limits}
                db.execute("UPDATE models SET capability_profile=?", (json.dumps(caps),))
                db.commit()

        profile()
        base = '/api/v1/studio'
        def create():
            return client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']

        session = create()
        prefix = base + '/chat/sessions/chat/'
        url = prefix + session
        cases.append(('他人材料', 'stop'))
        ask(client, prefix + create(), 0, '其他会话材料')
        questions = ['失效版本' + str(i) + '蓝' * 320 for i in range(segments)] + ['海岸', '新版本', '待定颜色']
        for i, text in enumerate(questions):
            cases.append(('答复' + text, 'stop'))
            ask(client, url, i, text)
        if segments > 1:
            profile(max_input_tokens=560)
        cases.extend([(record, 'stop')] * segments)
        result = client.post(url + '/compact')
        assert result.json()['data'] is True, result.text
        assert client.post(url + '/compact').json()['data'] is False
        assert len(observations) == segments and all(observations)
        state = payload(database, session, 0)['_compaction_progress']
        assert len(state['calls']) == segments
        for i, observation in enumerate(observations):
            assert observation['operation_id'] == state['operation_id']
            layer = observation['layers']['operation']
            assert layer['settled'].get('requests', 0) == i
            assert layer['reserved']['requests'] == 1
            request = receipts[1 + len(questions) + i]['request']
            call, = [c for c in observation['calls'].values() if c['status'] == 'reserved']
            assert call['ref']['scope'] == [f'compact:{session}:0:0']
            call_id = call['ref']['call_id']
            assert state['calls'][call_id]['status'] == 'success'
            record = state['requests'][call_id]
            assert record['operation'] == state['operation_id'] and record['finish_reason'] == 'stop'
            raw = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode()
            assert record['digest'] == sha256(raw).hexdigest()
            assert layer['reserved']['output'] == request['max_tokens']
            assert layer['reserved']['input'] > 320
        total = state['layers']['operation']['settled']
        print(segments, total, [o['layers']['operation']['reserved'] for o in observations])
        assert total['requests'] == segments
        assert total['input'] == 110 + sum(o['layers']['operation']['reserved']['input'] for o in observations[1:])
        assert total['output'] == (12 if segments == 1 else 23 + len('尚需决定蓝色'.encode()))
        profile()
        cases.append(('请确认颜色', 'stop'))
        ask(client, url, 10, '下一步')
        request = receipts[-1]['request']
        assert len(receipts) == len(questions) + segments + 2
        assert request['tools'] and all(q in str(request) for q in questions[-3:] + ['尚需决定蓝色', '下一步'])
        assert all(q not in str(request) for q in ['失效版本', '其他会话材料', '他人材料'])
        assert payload(database, session, 0)['_compaction_progress'] == state
        reply = payload(database, session, 10)['_execution_progress']
        assert reply['operation_id'] != state['operation_id']
        assert reply['layers']['operation']['settled']['requests'] == 1
        snapshot = client.get(url + '/snapshot').json()['data']
        assert '_compaction_progress' not in str(snapshot)
        assert snapshot['history']['messages'][-1]['content'] == '请确认颜色'
