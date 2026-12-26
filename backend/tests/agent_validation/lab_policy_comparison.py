"""X-01。同一合成输入仅改变允许的资源，核对实收、终态和下一次业务读取。"""

from contextlib import closing
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, _submit
from tests.agent_validation.lab_compaction import ask, payload, profile
from tests.agent_validation.lab_reply import _chat, _events, _finished
from tests.agent_validation.lab_text_trial import _stream, _submit as trial
from tests.simplification_baseline import RESULT, TEXT, wait_for, workload


@pytest.mark.parametrize('tight', [False, True])
def test_selected_model_input_bound(tight):
    with workload(None, provider_handler=_stream) as (client, database, receipts, _):
        profile(database, native_streaming=True, **({'max_input_tokens': 3} if tight else {}))
        session = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session
        event = trial(client, url, 'one', 'model', '角色 旅人，地点 山谷。')
        history = _history(client, url)['messages']
        assert history[0]['content'] == '角色 旅人，地点 山谷。'
        if tight:
            assert event['type'] == 'turn.failed'
            assert history[-1]['payload']['error']['code'] == 'text_trial_limit'
            assert not receipts
        else:
            assert event['type'] == 'turn.completed'
            assert history[-1]['content'] == '雨停'
            (_, request), = receipts
            assert request['model'] == 'gpt-4o' and request['stream']
            assert request['max_tokens'] > 0


@pytest.mark.parametrize('tight', [False, True])
def test_same_history_with_fewer_tokens_per_segment(tight):
    cases = []
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        for index in range(6):
            question = str(index) + '蓝' * 320
            cases.append(('决定' + question, 'stop'))
            ask(client, url, index, question)
        if tight:
            profile(database, max_input_tokens=560)
        segments = 3 if tight else 1
        cases.extend((f'阶段稿{i}', 'stop') for i in range(1, segments + 1))
        assert client.post(url + '/compact').json()['data'] is True
        assert client.post(url + '/compact').json()['data'] is False
        state = payload(database, session, 0)['_compaction_progress']
        assert state['layers']['operation']['settled']['requests'] == segments
        assert len(receipts) == 6 + segments
        for i, receipt in enumerate(receipts[6:]):
            material = json.loads(receipt['request']['messages'][-1]['content'])
            assert [turn['turn_id'] for turn in material['turns']] == ([str(i)] if tight else ['0', '1', '2'])
            if i:
                assert material['previous_summary'] == f'阶段稿{i}'
        assert not state['layers']['operation']['reserved']['requests']
        # 恢复原窗口后，下一轮只能读到正式摘要及最近三轮。
        profile(database)
        cases.append(('收到', 'stop'))
        ask(client, url, 6, '继续')
        actual = str(receipts[-1]['request']['messages'])
        assert f'阶段稿{segments}' in actual and actual.count('阶段稿') == 1
        for i in range(6):
            assert (str(i) + '蓝' * 320 in actual) == (i >= 3)
        assert _history(client, url)['messages'][-1]['content'] == '收到'


@pytest.mark.parametrize('tight', [False, True])
def test_last_answer_and_separate_worker_budget(tight):
    def respond(value):
        def on_receipt(_request):
            # 在第一笔实际请求到达后收紧该操作，原请求的结算仍由宿主负责。
            if tight:
                with closing(sqlite3.connect(database)) as db:
                    db.execute("UPDATE experiment_messages SET payload=json_set(payload, "
                               "'$._execution_progress.layers.operation.limits.requests', 1) "
                               "WHERE session_id=? AND role='user'", (session,))
                    db.commit()
            return value
        return on_receipt

    cases = [(respond('雨停了。'), 'stop'), (respond(_submit(TEXT)), 'tool_calls')]
    if not tight:
        cases.append(('已受理。', 'stop'))
    cases.append((json.dumps(RESULT), 'stop'))
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, launch):
        profile(database)
        session, url = _chat(client)
        ask(client, url, 0, '回答天气。')
        assert len(receipts) == 1 and _history(client, url)['messages'][-1]['content'] == '雨停了。'
        reply = payload(database, session, 0)['_execution_progress']['layers']['operation']
        assert reply['settled']['requests'] == 1
        assert reply['limits']['requests'] == (1 if tight else 144)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '只提交后台精简，取得任务号即可。\n' + TEXT}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert events[-1]['type'] == 'turn.completed'
        card, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert card['status'] == 'queued' and not card['payload'].get('result')
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _events(client, url) == events
        count = 1 if tight else 2
        assert len(receipts) == 1 + count
        if tight:
            assert card['task_id'] in events[-1]['payload']['text']
        else:
            assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['task_id'] == card['task_id']
        worker = launch()
        task = '/api/v1/film/tasks/' + card['task_id'] + '/result'
        wait_for(worker, lambda: client.get(task).raise_for_status().json()['data']['status'] == 'succeeded')
        final, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert final['id'] == card['id'] and final['payload']['result'] == RESULT
        assert len(receipts) == 2 + count and TEXT in str(receipts[-1]['request']['messages'])
        with closing(sqlite3.connect(database)) as db:
            raw, = db.execute("SELECT payload FROM experiment_messages WHERE session_id=? AND role='user'",
                              (session,)).fetchone()
            (progress,), = db.execute("SELECT execution_progress FROM tasks").fetchall()
        turn = json.loads(raw)['_execution_progress']['layers']['operation']
        task_layers = json.loads(progress)['layers']
        assert turn['settled']['requests'] == count and turn['settled']['tools'] == 1
        assert task_layers['operation']['settled']['requests'] == 1
        assert turn['limits']['requests'] == (1 if tight else 144)
        assert task_layers['task']['limits']['requests'] == 2
        assert task_layers['task']['limits']['tools'] == task_layers['task']['limits']['corrections'] == 0
        assert all(r['request']['model'] == 'gpt-4o' for r in receipts)
