"""受控 V2。仅在 workload 的独立 SQLite 观察已提交的调用预占与结算。"""

from contextlib import closing
from functools import partial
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


def profile(database, **limits):
    with closing(sqlite3.connect(database)) as db:
        caps = {'native_streaming': {'declaration': 'unsupported'}, **limits}
        db.execute("UPDATE models SET capability_profile=?", (json.dumps(caps),))
        db.commit()


@pytest.mark.parametrize('segments', [1, 3])
def test_compaction_usage(segments):
    observations, usage, cases = [], {}, []

    def record(_body):
        observations.append(payload(database, session, 0).get('_compaction_progress'))
        usage.clear()
        usage.update([{'prompt_tokens': 110, 'completion_tokens': 12}, {'completion_tokens': 11}, {}][len(observations)-1])
        return '尚需决定蓝色'

    with workload(iter(cases), provider_handler=partial(provider, usage=usage)) as (client, database, receipts, _):
        profile(database)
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
            profile(database, max_input_tokens=560)
        cases.extend([(record, 'stop')] * segments)
        result = client.post(url + '/compact')
        assert result.json()['data'] is True, result.text
        assert client.post(url + '/compact').json()['data'] is False
        assert len(observations) == segments and all(observations)
        state = payload(database, session, 0)['_compaction_progress']
        assert len(state['calls']) == segments
        limits = state['layers']['task']['limits']
        assert limits['tools'] == limits['corrections'] == 0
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
        profile(database)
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


@pytest.mark.parametrize('fault', ['unknown', 'error', 'length', 'budget', 'cut_body'])
def test_compaction_failure_preserves_history(fault):
    cases = []

    usage = {}

    with workload(iter(cases), provider_handler=partial(provider, usage=usage)) as (client, database, receipts, _):
        profile(database)
        base = '/api/v1/studio'
        session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
        url = base + '/chat/sessions/chat/' + session
        questions = ['未决颜色' + str(i) + '蓝' * 320 for i in range(3)] + ['海岸', '新版本', '待定服装']
        for i, text in enumerate(questions):
            cases.append(('答复' + text, 'stop'))
            ask(client, url, i, text)
        before = client.get(url + '/snapshot').json()['data']['history']
        profile(database, max_input_tokens=560)
        if fault == 'budget':
            # 16 次主动重试，每次实报用满获准输出。第 17 次不应送达。
            usage['completion_tokens'] = 65536
            for _ in range(15):
                cases.append(('截断材料', 'length'))
                assert 'CHAT_COMPACTION_FAILED' in client.post(url + '/compact').text
            cases.append(('截断材料', 'length'))
        else:
            cases.extend([('半份摘要', 'stop'), ('截断材料', fault)])
        result = client.post(url + '/compact')
        state = payload(database, session, 0)['_compaction_progress']
        print(result.text, state['layers']['operation'], [c['status'] for c in state['calls'].values()])
        usage.clear()
        layer = state['layers']['operation']
        statuses = [c['status'] for c in state['calls'].values()]
        if fault == 'budget':
            assert statuses == ['failed'] * 16
            assert layer['settled']['requests'] == 16 and layer['settled']['output'] == 1048576
        else:
            assert statuses == ['success', {'unknown': 'unknown', 'cut_body': 'partial'}.get(fault, 'failed')]
            assert layer['settled']['requests'] == (1 if fault == 'unknown' else 2)
            assert layer['reserved']['requests'] == int(fault == 'unknown')
            assert layer['reserved']['output'] == 65536
        assert 'CHAT_COMPACTION_FAILED' in result.text
        if fault == 'unknown':
            assert 'LAB_DISPATCH_UNKNOWN' in client.post(url + '/compact').text
        if fault == 'budget':
            assert 'CHAT_COMPACTION_LIMIT' in client.post(url + '/compact').text
        assert len(receipts) == len(questions) + (16 if fault == 'budget' else 2)
        after = client.get(url + '/snapshot').json()['data']['history']
        for current, original in zip(after['messages'], before['messages'], strict=True):
            current.pop('updated_at', None)
            original.pop('updated_at', None)
        assert after == before
        profile(database)
        cases.append(('请确认颜色', 'stop'))
        ask(client, url, 10, '下一步')
        request = str(receipts[-1]['request'])
        assert all(q in request for q in questions + ['下一步'])
        assert '半份摘要' not in request and '截断材料' not in request
        assert payload(database, session, 0)['_compaction_progress'] == state


def test_manual_summary_cannot_request_tools_or_external_history():
    cases = [('答复', 'stop')] * 4 + [('不应收到', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        base = '/api/v1/studio'
        session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
        url = base + '/chat/sessions/chat/' + session
        for i in range(4):
            ask(client, url, i, f'第{i}轮')
        with closing(sqlite3.connect(database)) as db:
            for params in ({'extra_body': {'tools': [{'type': 'function', 'name': '旧工具'}]}},
                           {'use_responses_api': True, 'previous_response_id': 'resp_other'}):
                db.execute('UPDATE models SET params=?', (json.dumps(params),))
                db.commit()
                response = client.post(url + '/compact')
                assert len(receipts) == 4
                assert 'CHAT_COMPACTION_FAILED' in response.text
                assert '_compaction_progress' not in payload(database, session, 0)


def test_incremental_compaction_carries_complete_turns_under_one_deadline():
    cases = []
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        base = '/api/v1/studio'
        session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
        url = base + '/chat/sessions/chat/' + session
        questions = ['首份约束'] + [f'选项{i}' + '蓝' * 320 for i in range(3)] + ['近期甲', '近期乙', '近期丙']
        for i, text in enumerate(questions):
            cases.append(('决定' + text, 'stop'))
            ask(client, url, i, text)
            if i == 3:
                cases.append(('旧约束', 'stop'))
                assert client.post(url + '/compact').json()['data'] is True
        profile(database, max_input_tokens=200)
        assert 'CHAT_COMPACTION_INPUT_LIMIT' in client.post(url + '/compact').text
        assert len(receipts) == 8
        profile(database, max_input_tokens=560)
        deadlines = []

        def summarize(body):
            deadlines.append(payload(database, session, 1)['_compaction_progress']['until'])
            return f'合并稿{len(deadlines)}'

        cases.extend([(summarize, 'stop')] * 3)
        response = client.post(url + '/compact')
        assert response.json()['data'] is True, response.text
        assert len(receipts) == 11
        for i, receipt in enumerate(receipts[8:], 1):
            material = json.loads(receipt['request']['messages'][-1]['content'])
            assert material['previous_summary'] == ('旧约束' if i == 1 else f'合并稿{i-1}')
            turn, = material['turns']
            assert (turn['turn_id'], turn['user'], turn['assistant']) == (str(i), questions[i], '决定' + questions[i])
        assert len(set(deadlines)) == 1
        profile(database)
        cases.append(('明白', 'stop'))
        ask(client, url, 7, '继续修改')
        request = str(receipts[-1]['request'])
        assert all(request.count(text) == 2 for text in questions[-3:])
        assert request.count('合并稿3') == request.count('继续修改') == 1
        assert not any(text in request for text in [*questions[:4], '旧约束', '合并稿1', '合并稿2'])


def test_compaction_rechecks_provider_before_next_segment():
    cases = []

    def revoke(_body):
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE providers SET status='disabled'")
            db.commit()
        return '暂存稿'

    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        base = '/api/v1/studio'
        session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
        url = base + '/chat/sessions/chat/' + session
        for i in range(5):
            text = f'选择{i}' + '蓝' * 320
            cases.append(('同意' + text, 'stop'))
            ask(client, url, i, text)
        profile(database, max_input_tokens=560)
        cases.extend([(revoke, 'stop'), ('不可发送', 'stop')])
        response = client.post(url + '/compact')
        assert response.status_code == 503 and 'Provider is disabled' in response.text, response.text
        assert len(receipts) == 6
        state = payload(database, session, 0)['_compaction_progress']
        assert state['layers']['operation']['settled']['requests'] == 1


def _summarized_chat(client, database, cases):
    profile(database)
    base = '/api/v1/studio'
    session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
    url = base + '/chat/sessions/chat/' + session
    for i in range(5):
        cases.append((f'答复{i}', 'stop'))
        ask(client, url, i, f'原文{i}')
        if i == 3:
            cases.append(('有效摘要', 'stop'))
            assert client.post(url + '/compact').json()['data'] is True
    return session, url


@pytest.mark.parametrize('failure', [
    ('   ', 'stop'),
    ('不可用稿', 503),
    ('截断草稿', 'length'),
    ([{'id': 'extra', 'type': 'function', 'function': {'name': 'generate_image', 'arguments': '{}'}}], 'tool_calls'),
])
def test_failed_incremental_compaction_can_be_requested_again(failure):
    cases = []
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        session, url = _summarized_chat(client, database, cases)
        cases.append(failure)
        result = client.post(url + '/compact')
        assert 'CHAT_COMPACTION_FAILED' in result.text, result.text
        assert len(receipts) == 7
        previous = payload(database, session, 1)['_compaction_progress']
        assert previous['layers']['operation']['settled']['requests'] == 1
        cases.append(('下一次答复', 'stop'))
        ask(client, url, 5, '请继续')
        history = str(receipts[-1]['request']['messages'])
        assert '有效摘要' in history and '原文1' in history and '原文0' not in history
        assert '截断草稿' not in history
        cases.append(('新摘要', 'stop'))
        retry = client.post(url + '/compact')
        assert retry.status_code == 200 and retry.json()['data'] is True, retry.text
        assert len(receipts) == 9
        assert '有效摘要' in str(receipts[-1]['request'])
        current = payload(database, session, 1)['_compaction_progress']
        assert current['operation_id'] == previous['operation_id']
        assert current['layers']['operation']['settled']['requests'] == 2


@pytest.mark.parametrize('change', ['turn', 'summary', 'reset', 'revoke'])
def test_inflight_summary_cannot_replace_changed_history(change):
    cases = []

    def change_during_request(_body):
        if change == 'turn':
            ask(client, url, 5, '后来指令')
        elif change == 'reset':
            client.post(url + '/reset').raise_for_status()
        else:
            with closing(sqlite3.connect(database)) as db:
                if change == 'summary':
                    db.execute("UPDATE experiment_sessions SET compaction=json_set(compaction, '$.summary', '并行摘要') "
                               "WHERE id=?", (session,))
                else:
                    db.execute("UPDATE files SET delete_requested_at=CURRENT_TIMESTAMP WHERE id='attachment'")
                db.commit()
        return '过期稿'

    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        session, url = _summarized_chat(client, database, cases)
        if change == 'revoke':
            with closing(sqlite3.connect(database)) as db:
                db.execute("INSERT INTO files(id, tenant_id, type, name, tags, storage_key, content_type) "
                           "VALUES ('attachment', 'default', 'image', '参考图', '[]', 'file/attachment', 'image/png')")
                db.execute("UPDATE experiment_messages SET payload=json_set(payload, '$.file_ids', json_array('attachment')) "
                           "WHERE session_id=? AND role='user' AND content='原文1'", (session,))
                db.commit()
        cases.append((change_during_request, 'stop'))
        if change == 'turn':
            cases.append(('新窗口答复', 'stop'))
        result = client.post(url + '/compact')
        assert result.status_code == (403 if change == 'revoke' else 409), result.text
        assert len(receipts) == (8 if change == 'turn' else 7)
        if change == 'reset':
            client.headers['X-Conversation-Generation'] = '1'
        else:
            state = payload(database, session, 1)['_compaction_progress']
            assert state['layers']['operation']['settled']['requests'] == 1
        cases.append(('继续答复', 'stop'))
        ask(client, url, 6, '新问题')
        messages = str(receipts[-1]['request']['messages'])
        assert '过期稿' not in messages and '新问题' in messages
        if change == 'reset':
            assert '有效摘要' not in messages and '原文1' not in messages
        else:
            assert ('并行摘要' if change == 'summary' else '有效摘要') in messages
        if change == 'turn':
            assert '后来指令' in messages
