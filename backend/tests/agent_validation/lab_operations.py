"""S02a 公开聊天入口、受控实收与唯一累计。"""

from contextlib import closing
import json
import sqlite3

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _events, _finished
from tests.simplification_baseline import workload


def test_linked_turn_keeps_the_original_total_and_its_own_consumption():
    with workload(iter([('雨', 'stop'), ('雪', 'stop'), ('晴', 'stop'), ('风', 'stop')]),
                  provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)

        def send(body):
            accepted = client.post(url + '/turns', json=body)
            assert accepted.status_code == 202, accepted.text
            event = _finished(client, url)[-1]
            assert event['type'] == 'turn.completed' and event['turn_id'] == body['request_id']
            return accepted.json()['data']

        original = {'request_id': '0', 'text': '描述天气'}
        receipt = send(original)
        events = _events(client, url)
        first = payload(database, session, 0)['_execution_progress']
        assert client.get(url + '/snapshot').json()['data']['history']['messages'][-1]['content'] == '雨'
        assert send(original) == receipt
        assert _events(client, url) == events and len(receipts) == 1

        send({'request_id': '1', 'text': '继续'})
        ordinary = payload(database, session, 1)['_execution_progress']
        assert ordinary['operation_id'] != first['operation_id']
        with closing(sqlite3.connect(database)) as db:
            db.execute("""UPDATE experiment_messages SET payload=json_set(payload,
                       '$._execution_progress.layers.operation.limits.requests', 2)
                       WHERE role='user' AND json_extract(payload,'$.turn_id')='0'""")
            db.commit()
        linked = {**original, 'request_id': '2', 'operation_link': {'turn_id': '0', 'intent': 'continue'}}
        linked_receipt = send(linked)
        assert '最后一次' in str(receipts[-1]['request']['messages'])
        state = payload(database, session, 2)['_execution_progress']
        assert any(message.get('role') == 'assistant' and message.get('content') == '雨'
                   for message in receipts[-1]['request']['messages'])
        assert state['operation_id'] == first['operation_id']
        assert state['layers']['task']['settled']['requests'] == 1
        assert 'operation' not in state['layers']
        root = payload(database, session, 0)['_execution_progress']
        assert root['layers']['operation']['settled']['requests'] == 2
        assert root['layers']['task'] == first['layers']['task']
        assert root['calls'] == first['calls']
        assert send(linked) == linked_receipt
        redo = {**original, 'request_id': '2', 'operation_link': {'turn_id': '2', 'intent': 'redo'}}
        assert client.post(url + '/turns', json=redo).status_code == 409
        send({**redo, 'request_id': '3'})
        independent = payload(database, session, 3)['_execution_progress']
        assert independent['operation_id'] not in (first['operation_id'], ordinary['operation_id'])
        assert independent['layers']['operation']['settled']['requests'] == 1
        assert payload(database, session, 0)['_execution_progress'] == root
        assert len(receipts) == 4
        assert _events(client, url)[:len(events)] == events
        print(session, [r['request']['messages'][-1]['content'] for r in receipts])


def test_unknown_dispatch_cannot_be_repeated_by_changing_the_submission():
    with workload(iter([('', 'unknown'), ('unexpected', 'stop')]),
                  provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        original = {'request_id': '0', 'text': '描述天气'}
        accepted = client.post(url + '/turns', json=original)
        assert accepted.status_code == 202
        original_events = _finished(client, url)
        assert original_events[-1]['type'] == 'turn.failed'
        root = payload(database, session, 0)['_execution_progress']
        snapshot = client.get(url + '/snapshot').json()['data']
        call_id, = root['calls']
        assert root['calls'][call_id]['status'] == 'unknown'
        # 公开命令不提供额度或风险授权，夹带原操作与调用标识也不能取得授权。
        claims = {'accepted_risks': [call_id], 'budget_approval': {
            'approval_id': 'extra', 'operation_id': root['operation_id'], 'resource': 'requests', 'amount': 1,
        }}
        replay = client.post(url + '/turns', json={**original, **claims})
        assert replay.json()['data'] == accepted.json()['data']
        for intent in ('continue', 'redo'):
            linked = {**original, 'request_id': '1', 'operation_link': {'turn_id': '0', 'intent': intent}}
            assert client.post(url + '/turns', json=linked).status_code == 409
            assert client.post(url + '/turns', json={**linked, **claims}).status_code == 409
        assert client.post(url + '/turns', json={**original, 'request_id': '2'}).status_code == 409
        assert len(receipts) == 1 and _events(client, url) == original_events
        assert client.get(url + '/snapshot').json()['data'] == snapshot
        assert payload(database, session, 0)['_execution_progress'] == root


def test_linked_tool_and_nested_inference_charge_the_root_before_the_next_admission():
    source = '天亮时雨停了。'
    result = {'simplified_script_text': '天亮雨停。', 'simplification_summary': '保留转折。'}
    calls = [{'id': 'a', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': source})}}]
    cases = iter([('请确认是否精简。', 'stop'), (calls, 'tool_calls'), (json.dumps(result), 'stop'),
                  ('天亮雨停。', 'stop'), ('unexpected', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        original = {'request_id': '0', 'text': '精简' + source}
        assert client.post(url + '/turns', json=original).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_set(payload, "
                       "'$._execution_progress.layers.operation.limits.requests', 4) WHERE role='user'")
            db.commit()
        linked = {**original, 'request_id': '1', 'operation_link': {'turn_id': '0', 'intent': 'continue'}}
        assert client.post(url + '/turns', json={**linked, 'text': '其他目标'}).status_code == 409
        assert client.post(url + '/turns', json={**linked, 'operation_link': {'turn_id': '0'}}).status_code == 422
        assert client.post(url + '/turns', json=linked).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        assert len(receipts) == 4
        assert json.loads(receipts[-1]['request']['messages'][-1]['content']) == result
        root = payload(database, session, 0)['_execution_progress']
        assert root['layers']['operation']['settled']['requests'] == 4
        assert root['layers']['operation']['settled']['tools'] == 1
        assert root['layers']['task']['settled']['requests'] == 1
        child = payload(database, session, 1)['_execution_progress']
        assert child['layers']['task']['settled']['requests'] == 3
        assert child['layers']['task']['settled']['tools'] == 1
        follow = {**original, 'request_id': '2', 'operation_link': {'turn_id': '1', 'intent': 'continue'}}
        assert client.post(url + '/turns', json=follow).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.failed'
        assert len(receipts) == 4
        # 拒绝外发仍有资格核验时间，除此之外原请求、工具及用量保持不变。
        final = payload(database, session, 0)['_execution_progress']
        denied = payload(database, session, 2)['_execution_progress']
        assert final['operation_active_ms'] == root['operation_active_ms'] + denied['active_ms']
        root['operation_active_ms'] = final['operation_active_ms']
        if root['operation_active_ms'] >= 1000:
            root['layers']['operation']['settled']['seconds'] = root['operation_active_ms'] // 1000
        assert final == root
        print(session, root['layers']['operation']['settled'])


def test_readable_unlinked_history_does_not_grant_continuation():
    with workload(iter([('雨', 'stop'), ('unexpected', 'stop')]),
                  provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        _, url = _chat(client)
        original = {'request_id': '0', 'text': '描述天气'}
        assert client.post(url + '/turns', json=original).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_remove(payload, "
                       "'$._execution_progress.operation_root') WHERE role='user'")
            db.commit()
        assert client.get(url + '/snapshot').json()['data']['history']['messages'][-1]['content'] == '雨'
        linked = {**original, 'request_id': '1', 'operation_link': {'turn_id': '0', 'intent': 'continue'}}
        assert client.post(url + '/turns', json=linked).status_code == 409
        assert len(receipts) == 1


def test_only_local_request_construction_failure_releases_the_hold():
    with workload(iter([('晴', 'stop')]), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        with closing(sqlite3.connect(database)) as db:
            # httpx 构建请求头时拒绝非 ASCII 值，尚未进入 send。
            db.execute("UPDATE models SET params=?", (json.dumps({'default_headers': {'X-Local': '雨'}}),))
            db.commit()
        original = {'request_id': '0', 'text': '描述天气'}
        assert client.post(url + '/turns', json=original).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.failed'
        progress = payload(database, session, 0)['_execution_progress']
        call, = progress['calls'].values()
        assert not receipts and call['status'] == 'unsent'
        for layer in progress['layers'].values():
            assert not any(layer['reserved'].values()) and not any(layer['settled'].values())
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE models SET params='{}'")
            db.commit()
        assert client.post(url + '/turns', json={**original, 'request_id': '1'}).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        assert len(receipts) == 1
