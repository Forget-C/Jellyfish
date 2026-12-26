"""运行中 Deep Agents 自动摘要。仅在隔离 SQLite 装载超长旧会话并核对原轮次。"""

from contextlib import closing
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import ask, payload, profile
from tests.agent_validation.lab_reply import _chat, _events, _finished
from tests.simplification_baseline import workload


def _history(client, url, database, session):
    profile(database)
    for i in range(4):
        ask(client, url, i, f'问题{i}')
    with closing(sqlite3.connect(database)) as db:
        db.execute('UPDATE experiment_messages SET content=? WHERE session_id=? AND content=?',
                   ('早期材料' + 'x' * 710000, session, '原答0'))
        db.commit()


@pytest.mark.parametrize('stream', [False, True])
def test_runtime_summary_belongs_to_the_current_turn(stream):
    observed = []

    def answer(text):
        def record(_request):
            observed.append(payload(database, session, 4)['_execution_progress'])
            return [({'content': text}, 'stop')] if stream else text
        return record, 'chunks' if stream else 'stop'

    cases = [(f'原答{i}', 'stop') for i in range(4)] + [answer('自动整理稿'), answer('新答复')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        session, url = _chat(client)
        _history(client, url, database, session)
        profile(database, native_streaming=stream)
        ask(client, url, 4, '新问题')
        assert len(receipts) == 6
        state = payload(database, session, 4)['_execution_progress']
        assert state['layers']['operation']['settled']['requests'] == 2
        summary, reply = state['requests'].values()
        assert summary.get('purpose') == 'runtime_summary'
        assert 'reply_digest' not in summary
        assert reply['reply_digest']
        assert len(observed) == 2
        for i, progress in enumerate(observed):
            layer = progress['layers']['operation']
            assert layer['reserved']['requests'] == 1
            assert layer['settled'].get('requests', 0) == i
            request = receipts[i + 4]['request']
            assert layer['reserved']['output'] == request['max_tokens']
            assert layer['reserved']['input'] == (summary, reply)[i]['input']
            assert request['model'] == 'gpt-4o'
        summary_input, reply_input = [json.dumps(r['request']['messages'], ensure_ascii=False) for r in receipts[4:]]
        assert '早期材料' in summary_input and '新问题' not in summary_input
        assert '自动整理稿' in reply_input and '早期材料' not in reply_input
        assert '新问题' in reply_input and '原答3' in reply_input
        assert '自动整理稿' not in json.dumps(_events(client, url), ensure_ascii=False)
        history = client.get(url + '/snapshot').json()['data']['history']
        assert history['messages'][-1]['content'] == '新答复'
        _original_history(database, session)
        print(session, stream, summary['input'], reply['input'])


def _original_history(database, session):
    with closing(sqlite3.connect(database)) as db:
        assert db.execute("SELECT length(content) FROM experiment_messages WHERE session_id=? AND content LIKE '早期材料%'",
                          (session,)).fetchone() == (710004,)
        assert db.execute('SELECT json_extract(compaction, "$.summary") FROM experiment_sessions WHERE id=?',
                          (session,)).fetchone() == (None,)


@pytest.mark.parametrize('delivery', ['stop', 'unknown', 503, 'limit'])
def test_unusable_runtime_summary_never_becomes_an_answer(delivery):
    cases = [(f'原答{i}', 'stop') for i in range(4)] + [(' ', delivery), ('unexpected', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        session, url = _chat(client)
        _history(client, url, database, session)
        if delivery == 'limit':
            profile(database, max_input_tokens=4096)
        body = {'request_id': '4', 'text': '新问题'}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert events[-1]['type'] == 'turn.failed'
        if delivery == 'unknown':
            assert events[-1]['payload']['error'] == 'LAB_DISPATCH_UNKNOWN'
        assert client.post(url + '/turns', json=body).status_code == 202
        assert len(receipts) == (4 if delivery == 'limit' else 5)
        state = payload(database, session, 4)['_execution_progress']
        assert 'reply_request' not in state
        assert not client.get(url + '/snapshot').json()['data']['history']['active_turn']
        _original_history(database, session)


def test_summary_cannot_spend_the_last_request_for_the_reply():
    cases = [(f'原答{i}', 'stop') for i in range(4)] + [('unexpected', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        session, url = _chat(client)
        _history(client, url, database, session)
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_set(payload,"
                       "'$._execution_progress.layers.operation.limits.requests', 2) WHERE content='问题3'")
            db.commit()
        body = {'request_id': '4', 'text': '问题3', 'operation_link': {'turn_id': '3', 'intent': 'continue'}}
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.failed'
        assert len(receipts) == 4
        root = payload(database, session, 3)['_execution_progress']
        assert root['layers']['operation']['settled']['requests'] == 1
        assert root['operation_id'] == payload(database, session, 4)['_execution_progress']['operation_id']
        _original_history(database, session)


def test_model_change_after_summary_blocks_the_reply():
    def change_model(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE models SET name='controlled-text'")
            db.commit()
        return '未采用的整理稿'

    cases = [(f'原答{i}', 'stop') for i in range(4)] + [(change_model, 'stop'), ('unexpected', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        session, url = _chat(client)
        _history(client, url, database, session)
        assert client.post(url + '/turns', json={'request_id': '4', 'text': '新问题'}).status_code == 202
        events = _finished(client, url)
        assert events[-1]['type'] == 'turn.failed'
        assert '未采用的整理稿' not in json.dumps(events, ensure_ascii=False)
        assert len(receipts) == 5
        state = payload(database, session, 4)['_execution_progress']
        assert state['layers']['operation']['settled']['requests'] == 1
        assert 'reply_request' not in state
        _original_history(database, session)
