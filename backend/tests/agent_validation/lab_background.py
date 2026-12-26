"""S02a 实验室后台精简。公开轮次、事件、任务与本地实收相互核对。"""

from contextlib import closing
import json
import sqlite3
from time import sleep

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import ask, payload, profile
from tests.agent_validation.lab_reply import _chat, _events, _finished
from tests.simplification_baseline import RESULT, TEXT, stop, wait_for, workload


def _submit(source, **options):
    return [{'id': 'submit', 'type': 'function', 'function': {
        'name': 'submit_analysis_task',
        'arguments': json.dumps({'operation': 'script_simplify', 'script_text': source, **options}),
    }}]


def _history(client, url):
    return client.get(url + '/snapshot').raise_for_status().json()['data']['history']


@pytest.mark.parametrize('mode', ['replacement', 'missing', 'other_turn', 'invented_reference'])
def test_task_cannot_replace_the_supplied_source(mode):
    other = '未经本次授权的另一篇原文。'
    options = {'previous_reference': '上轮原文'} if mode == 'invented_reference' else {}
    cases = [(_submit(other, **options), 'tool_calls'), ('已提交', 'stop')]
    history = mode in ('other_turn', 'invented_reference')
    if history:
        cases.insert(0, ('已收到。', 'stop'))
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        if history:
            ask(client, url, 9, other)
        body = {'request_id': '0', 'text': '只提交后台精简，原文如下。\n' + TEXT}
        if mode == 'missing':
            body['text'] = '后台精简'
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert not [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert events[-1]['type'] == 'turn.failed'
        assert len(receipts) == (2 if history else 1)
        state = payload(database, session, 0)['_execution_progress']
        assert not state['layers']['operation']['settled'].get('tools')


@pytest.mark.parametrize('outcome', ['succeeded', 'failed', 'cancelled'])
def test_task_delivery_after_original_turn(outcome):
    cases = [(_submit(TEXT), 'tool_calls'), ('后台精简已受理。', 'stop')]
    if outcome == 'succeeded':
        def delayed(_request):
            sleep(1.05)
            return json.dumps(RESULT)
        cases.append((delayed, 'stop'))
    elif outcome == 'failed':
        cases.append(('', 400))
    else:
        cases[0] = (_submit(TEXT, previous_reference='上轮原文'), 'tool_calls')
        cases.insert(0, ('已收到原文。', 'stop'))

    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, launch):
        profile(database)
        session, url = _chat(client)
        question = '只提交后台精简，取得任务号即可。\n' + TEXT
        if outcome == 'cancelled':
            ask(client, url, 0, TEXT)
            question = '把上轮原文提交后台精简，取得任务号即可。'
        ask(client, url, 1, question)
        body = {'request_id': '1', 'text': question}
        assert client.post(url + '/turns', json=body).status_code == 202

        def card():
            history = _history(client, url)
            assert not history['active_turn']
            assert history['messages'][-1]['content'] == '后台精简已受理。'
            task, = [m for m in history['messages'] if m['role'] == 'task']
            return task

        queued = card()
        task_id = queued['task_id']
        receipt = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert receipt == {'operation': 'script_simplify', 'task_id': task_id, 'status': 'queued', 'reused': False}
        assert queued['status'] == 'queued' and not queued['payload'].get('result')
        assert queued['payload']['turn_id'] == '1' and queued['payload']['tool_call_id'] == 'submit'
        task = '/api/v1/film/tasks/' + task_id
        if outcome == 'cancelled':
            client.post(task + '/cancel', json={}).raise_for_status()
        else:
            assert len(receipts) == 2
            with closing(sqlite3.connect(database)) as db:
                row = db.execute("SELECT payload FROM experiment_messages WHERE role='user'").fetchone()
                submitted = json.loads(row[0])['_execution_progress']
            worker = launch()
            wait_for(worker, lambda: card()['status'] in ('succeeded', 'failed'))
            assert TEXT in str(receipts[-1]['request']['messages'])
        actual = client.get(task + '/result').raise_for_status().json()['data']
        assert client.post(url + '/turns', json=body).status_code == 202
        final = card()
        assert final['id'] == queued['id'] and final['status'] == actual['status'] == outcome
        cards = [e['detail']['message'] for e in _events(client, url) if e['type'] == 'message.recorded']
        assert all(m['id'] == queued['id'] for m in cards)
        assert cards[0]['status'] == 'queued' and cards[-1]['status'] == outcome
        if outcome != 'cancelled':
            assert 'running' in [m['status'] for m in cards]
        if outcome == 'succeeded':
            assert actual['result'] == final['payload']['result'] == RESULT
        elif outcome == 'failed':
            assert actual['error'] and actual['error'] == final['payload']['error']
        assert len(receipts) == 3 and all(item['request']['model'] == 'gpt-4o' for item in receipts)
        with closing(sqlite3.connect(database)) as db:
            row, = db.execute('SELECT id, tenant_id, initiator_user_id, target_id, project_id, '
                              'input_snapshot, execution_progress FROM tasks').fetchall()
            turn = db.execute("SELECT payload FROM experiment_messages WHERE role='user' "
                              "AND json_extract(payload, '$.turn_id')='1'").fetchone()
            assert db.execute("SELECT raw_text FROM chapters").fetchall() == [('',)]
        state = json.loads(turn[0])['_execution_progress']
        saved = json.loads(turn[0])['_chat_tool_results']['submit']
        assert json.loads(saved['content']) == receipt
        assert state['requests'][saved['delivered_by']]['finish_reason'] == 'stop'
        assert row[:5] == (task_id, state['tenant_id'], state['initiator'], session, None)
        snapshot = json.loads(row[5])
        assert snapshot['agent_input']['script_text'] == TEXT
        assert snapshot['operation_root'] == task_id != state['operation_id']
        charges = state['layers']['operation']['settled']
        assert charges['requests'] == 2 and charges['tools'] == 1
        if outcome != 'cancelled':
            task_state = json.loads(row[6])
            assert task_state['layers']['operation']['settled']['requests'] == 1
            assert state == submitted
            if outcome == 'succeeded':
                assert task_state['active_ms'] >= 1050
                assert task_state['layers']['operation']['settled']['seconds'] == task_state['active_ms'] // 1000
                print('turn/task ms', state['active_ms'], task_state['active_ms'])
        print(session, task_id, [m['status'] for m in cards], len(receipts))


@pytest.mark.parametrize('pending', [None, 'draft', 'archive', 'downstream'])
def test_submission_alone_covers_only_the_receipt(pending):
    """V1-03 同一可靠受理不代表精简稿、归档或下游采用。"""
    from app import agent_execution as ae
    from app.core.identity import Principal

    owner = Principal(user={'user_id': 'author', 'display_name': '作者'},
                      membership={'tenant_id': 'default', 'is_tenant_admin': False})
    receipt = frozenset({'submitted'})
    scope = receipt | {pending} if pending else receipt
    context = ae.ExecutionContext(owner, 'turn', 'turn', 'op', '精简', scope, 'input', scope)
    decision = ae.admit(context, ae.ExecutionPolicy(1, 1, 0))
    outcome = ae.verify(decision, ae.ExecutionFeedback(receipt, deliverable=receipt)).outcome
    assert outcome.goal_met is (pending is None)
    assert outcome.deliverable == receipt
    assert outcome.pending == ({pending} if pending else set())
    assert not outcome.adopted


@pytest.mark.parametrize('new_turn', [False, True])
def test_compaction_during_task_delivery(new_turn):
    """H-01、H-04。独立任务交付不作废摘要，插入的新轮次使其失效。"""
    cases = []
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, launch):
        profile(database)
        check_compaction_delivery(client, cases, receipts, launch, new_turn)


def check_compaction_delivery(client, cases, receipts, launch, new_turn):
    def complete_task(_request):
        worker = launch()
        wait_for(worker, lambda: task_card()['status'] == 'succeeded')
        stop(worker)
        if new_turn:
            ask(client, url, 4, '后来补充的要求')
        return '摘要保留天气转折'

    cases.extend([(_submit(TEXT), 'tool_calls'), ('精简已受理', 'stop')])
    cases.extend((f'近答{i}', 'stop') for i in range(1, 4))
    cases.extend([(complete_task, 'stop'), (json.dumps(RESULT), 'stop')])
    if new_turn:
        cases.append(('收到补充', 'stop'))
    cases.append(('新答复', 'stop'))

    _, url = _chat(client)

    def task_card():
        card, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        return card

    ask(client, url, 0, '只提交后台精简。' + TEXT)
    for i in range(1, 4):
        ask(client, url, i, f'近问{i}')
    original = task_card()
    assert original['status'] == 'queued'
    result = client.post(url + '/compact', timeout=45)
    assert result.status_code == (409 if new_turn else 200), result.text
    assert task_card()['task_id'] == original['task_id']
    assert task_card()['payload']['result'] == RESULT
    turn, = json.loads(receipts[5]['request']['messages'][-1]['content'])['turns']
    assert turn['turn_id'] == '0' and TEXT in str(turn)
    assert original['task_id'] in str(turn['tool_results'])
    updates = [e['detail']['message'] for e in _events(client, url) if e['type'] == 'message.recorded']
    assert {m['id'] for m in updates} == {original['id']}
    assert updates[0]['status'] == 'queued' and updates[-1]['status'] == 'succeeded'
    assert TEXT in str(receipts[6]['request']['messages'])
    ask(client, url, 5, '下一轮问题')
    messages = str(receipts[-1]['request']['messages'])
    assert len(receipts) == (9 if new_turn else 8)
    assert '下一轮问题' in messages
    assert all(f'近问{i}' in messages and f'近答{i}' in messages for i in range(1, 4))
    if new_turn:
        assert '摘要保留天气转折' not in messages and '后来补充的要求' in messages and TEXT in messages
    else:
        assert '摘要保留天气转折' in messages and TEXT not in messages
    assert TEXT in _history(client, url)['messages'][0]['content']
