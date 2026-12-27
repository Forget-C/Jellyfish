"""S02a 聊天受控端实收、轮次事件与重开历史。仅在合成库收紧或撤回策略。"""

from contextlib import closing
import json
import sqlite3
from threading import Event
from time import monotonic, sleep

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_stream import _weather
from tests.simplification_baseline import workload


def _chat(client):
    base = '/api/v1/studio'
    session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
    return session, base + '/chat/sessions/chat/' + session


def _events(client, url):
    response = client.get(url + '/events', params={'follow': False})
    response.raise_for_status()
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith('data: ')]


def _finished(client, url):
    deadline = monotonic() + 10
    while monotonic() < deadline:
        events = _events(client, url)
        if events and events[-1]['type'] in ('turn.completed', 'turn.failed'):
            return events
        sleep(.03)
    pytest.fail(str(events))


@pytest.mark.parametrize('change', ['missing_policy', 'other_operation'])
def test_chat_rechecks_authority_before_nested_dispatch(change):
    def change_state(_request):
        with closing(sqlite3.connect(database)) as db:
            if change == 'missing_policy':
                db.execute("UPDATE experiment_messages SET payload=json_remove(payload, "
                           "'$._execution_progress.limits.input') WHERE role='user'")
            else:
                db.execute("UPDATE experiment_messages SET payload=json_set(payload, "
                           "'$._execution_progress.operation_id', 'other') WHERE role='user'")
            db.commit()
        return [{'id': 'a', 'type': 'function', 'function': {
            'name': 'simplify_script', 'arguments': json.dumps({'script_text': '雨停了。'}),
        }}]

    cases = iter([(change_state, 'tool_calls'), ('unexpected', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '立即精简雨停了。'}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert len(receipts) == 1
        assert events[-1]['type'] == 'turn.failed'
        state = payload(database, session, 0)['_execution_progress']
        assert state['layers']['operation']['settled']['requests'] == 1


@pytest.mark.parametrize('tools', [False, True])
@pytest.mark.parametrize('stream', [False, True])
def test_plain_chat_without_media_models(stream, tools):
    handler = _weather if stream else provider
    with workload(iter([('rainfall', 'stop')]), provider_handler=handler) as (client, database, receipts, _):
        profile(database, native_streaming=stream, tool_calling=tools)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': 'weather'}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        updates = [e['payload']['text'] for e in events if e['type'] == 'message.updated']
        assert updates == (['rain', 'rainfall'] if stream else [])
        assert events[-1]['type'] == 'turn.completed'
        assert events[-1]['payload']['text'] == 'rainfall'
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _events(client, url) == events
        history = client.get(url + '/snapshot').json()['data']['history']
        assert not history['active_turn']
        assert history['messages'][-1]['content'] == 'rainfall'
        state = payload(database, session, 0)['_execution_progress']
        assert state['layers']['operation']['settled']['requests'] == 1
        receipt, = receipts
        request = receipt if stream else receipt['request']
        assert bool(request.get('tools')) == tools
        assert bool(request.get('stream')) == stream
        print(session, tools, stream, updates)


def test_task_events_visible_before_non_streaming_reply():
    waiting, release = Event(), Event()

    def answer(_request):
        waiting.set()
        assert release.wait(10)
        return '已受理'

    calls = [{'id': 'submit', 'type': 'function', 'function': {
        'name': 'submit_analysis_task',
        'arguments': json.dumps({'operation': 'script_simplify', 'script_text': '雨停了。'}),
    }}]
    with workload(iter([(calls, 'tool_calls'), (answer, 'stop')]), provider_handler=provider) as (client, database, receipts, _):
        session, url = _chat(client)
        profile(database)
        try:
            body = {'request_id': '0', 'text': '后台精简\n雨停了。'}
            assert client.post(url + '/turns', json=body).status_code == 202
            assert waiting.wait(8)
            events = _events(client, url)
            types = [event['type'] for event in events]
            card, = [e['detail']['message'] for e in events if e['type'] == 'message.recorded']
            assert 'tool.started' in types and 'tool.completed' in types
            assert 'turn.completed' not in types and 'message.updated' not in types
            history = client.get(url + '/snapshot').json()['data']['history']
            task, = [message for message in history['messages'] if message['role'] == 'task']
            assert card['task_id'] == task['task_id']
            assert task['status'] == card['status'] == 'queued'
            assert task['task_id'] in str(receipts[-1]['request']['messages'][-1])
            print(session, task['task_id'], types)
        finally:
            release.set()
        assert _finished(client, url)[-1]['payload']['text'] == '已受理'
        assert len(receipts) == 2


def test_stream_only_model_does_not_offer_non_streaming_analysis():
    with workload(None, provider_handler=_weather) as (client, database, receipts, _):
        profile(database, native_streaming=True, non_streaming=False)
        _, url = _chat(client)
        assert client.post(url + '/turns', json={'request_id': '0', 'text': 'weather'}).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        request, = receipts
        names = {entry['function']['name'] for entry in request.get('tools', [])}
        assert 'read_tool_result' in names
        assert not {'submit_analysis_task', 'simplify_script'} & names
