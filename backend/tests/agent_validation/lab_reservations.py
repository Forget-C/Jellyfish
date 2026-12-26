"""用回环端在请求已发后收紧某一层。观察必要交付预留与实际预占。"""

from contextlib import closing
from functools import partial
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.agent_validation.lab_simplification import BROKEN, DRAFT, SOURCE
from tests.simplification_baseline import workload


@pytest.mark.parametrize('layer', ['task', 'operation'])
def test_inference_tool_needs_room_for_nested_and_delivery(layer):
    def first(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_set(payload, ?, 2) WHERE role='user'",
                       (f'$._execution_progress.layers.{layer}.limits.requests',))
            db.commit()
        return [{'id': 'spring', 'type': 'function', 'function': {
            'name': 'simplify_script', 'arguments': json.dumps({'script_text': SOURCE}),
        }}]

    cases = iter([(first, 'tool_calls'), (json.dumps(DRAFT), 'stop'), ('unexpected', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '精简' + SOURCE}
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.failed'
        state = payload(database, session, 0)['_execution_progress']
        assert len(receipts) == len(state['calls']) == 1
        for account in state['layers'].values():
            assert account['settled']['requests'] == 1
            assert account['settled'].get('tools', 0) == 0
            assert account['reserved']['requests'] == 0


@pytest.mark.parametrize('output,expected', [(131072, 1), (131082, 3)])
def test_nested_request_protects_the_outer_output_and_converts_once(output, expected):
    observed = []

    def first(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_set(payload, "
                       "'$._execution_progress.layers.operation.limits.output', ?) WHERE role='user'", (output,))
            db.commit()
        return [{'id': 'rain', 'type': 'function', 'function': {
            'name': 'simplify_script', 'arguments': json.dumps({'script_text': SOURCE}),
        }}]

    def inner(_request):
        observed.append(payload(database, session, 0)['_execution_progress'])
        return json.dumps(DRAFT)

    cases = iter([(first, 'tool_calls'), (inner, 'stop'), ('天亮雨停。', 'stop')])
    handler = partial(provider, usage={'prompt_tokens': 200, 'completion_tokens': 10})
    with workload(cases, provider_handler=handler) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '精简' + SOURCE}
        assert client.post(url + '/turns', json=body).status_code == 202
        end = _finished(client, url)[-1]
        state = payload(database, session, 0)['_execution_progress']
        print(session, state['layers']['operation'])
        assert len(receipts) == len(state['requests']) == expected
        assert end['type'] == ('turn.completed' if expected == 3 else 'turn.failed')
        if observed:
            for account in observed[0]['layers'].values():
                assert account['reserved']['output'] == 65536
                assert account['reserved']['requests'] == 1
        for account in state['layers'].values():
            assert account['settled']['output'] == expected * 10
            assert account['reserved']['output'] == 0


def test_repair_rechecks_the_remaining_share_after_structured_input():
    def initial(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_set(payload, "
                       "'$._execution_progress.layers.operation.limits.requests', 3) WHERE role='user'")
            db.commit()
        return BROKEN

    call = [{'id': 'rain', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': SOURCE}),
    }}]
    cases = iter([(call, 'tool_calls'), (initial, 'stop'), (json.dumps(DRAFT), 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '精简' + SOURCE}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert events[-1]['type'] == 'turn.failed'
        state = payload(database, session, 0)['_execution_progress']
        assert len(receipts) == len(state['requests']) == 2
        actual = receipts[-1]['request']
        structured, = [r for r in state['requests'].values() if r.get('simplification_tool')]
        assert structured['validation'] == 'invalid_json'
        schema = json.dumps(actual['response_format'], ensure_ascii=False, separators=(',', ':'))
        content = sum(len(m['content']) for m in actual['messages'])
        print(session, structured['input'], len(schema), content)
        assert structured['input'] >= (len(schema) + content) // 2
        for account in state['layers'].values():
            assert not account['settled'].get('corrections')
            assert account['reserved']['requests'] == 0
