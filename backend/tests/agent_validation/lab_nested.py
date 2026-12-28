"""实验室工具中的真实同步推理与外层异步轮次共用操作。"""
from contextlib import closing
from functools import partial
from hashlib import sha256
from time import monotonic, sleep
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import ask, payload
from tests.simplification_baseline import workload


@pytest.mark.parametrize('change', ['missing_usage', 'usage', 'capability', 'budget', 'tools', 'invalid', 'unprovided', 'collision'])
def test_nested(change):
    source = '天亮时，雨终于停了。'
    result = {'simplified_script_text': '天亮雨停。', 'simplification_summary': '保留转折。'}
    observations = []

    def call(name, args):
        return [{'id': 'a', 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)}}]

    def nested(_request):
        observations.append(payload(database, session, 0)['_execution_progress'])
        return json.dumps(result)

    def first(_request):
        with closing(sqlite3.connect(database)) as db:
            if change == 'capability':
                db.execute("UPDATE models SET capability_profile=json_set(capability_profile, '$.max_input_tokens', 12)")
            if change in ('budget', 'tools'):
                key, value = ('output', 65536) if change == 'budget' else ('tools', 0)
                path = '$._execution_progress.layers.operation.limits.' + key
                db.execute("UPDATE experiment_messages SET payload=json_set(payload, ?, ?) WHERE role='user'",
                           (path, value))
            db.commit()
        return call('simplify_script', {'script_text': {'invalid': ' ', 'unprovided': '无关原稿'}.get(change, source)})

    cases = [(first, 'tool_calls'), (nested, 'stop'), ('雨停。', 'stop')]
    if change == 'collision':
        cases.insert(2, (call('simplify_script', {'script_text': '另一份原文。'}), 'tool_calls'))
    usage = None if change == 'missing_usage' else {'prompt_tokens': 200, 'completion_tokens': 10}
    with workload(iter(cases), provider_handler=partial(provider, usage=usage)) as (client, database, receipts, _):
        with closing(sqlite3.connect(database)) as db:
            caps = {'native_streaming': {'declaration': 'unsupported'}, 'tool_calling': {'declaration': 'supported'}}
            db.execute("UPDATE models SET capability_profile=?", (json.dumps(caps),))
            db.commit()
        base = '/api/v1/studio'
        session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
        url = base + '/chat/sessions/chat/' + session
        if change in ('budget', 'capability', 'tools', 'invalid', 'unprovided', 'collision'):
            assert client.post(url + '/turns', json={'request_id': '0', 'text': source}).status_code == 202
            end = monotonic() + 8
            while monotonic() < end:
                events = client.get(url + '/events', params={'follow': False}).text
                if 'event: turn.failed' in events or 'event: turn.completed' in events:
                    break
                sleep(.03)
            assert 'event: turn.failed' in events
            if change == 'collision':
                assert len(receipts) == 3
                return
            state = payload(database, session, 0)['_execution_progress']
            assert len(receipts) == 1
            for layer in state['layers'].values():
                assert layer['settled']['requests'] == 1
                assert layer['settled'].get('tools', 0) == int(change == 'budget')
            return
        ask(client, url, 0, source)
        outer, inner, final = [r['request'] for r in receipts]
        assert source in str(inner['messages'])
        assert json.loads(final['messages'][-1]['content']) == result
        state = payload(database, session, 0)['_execution_progress']
        assert any(item['function']['name'] == 'simplify_script' for item in outer['tools'])
        assert len(state['calls']) == 4
        for request in (outer, inner, final):
            raw = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode()
            record, = [r for r in state['requests'].values() if r['digest'] == sha256(raw).hexdigest()]
            assert record['operation'] == state['operation_id'] and record['output'] == request['max_tokens']
        print(change, session, state['layers']['operation'])
        for layer in state['layers'].values():
            assert layer['settled']['requests'] == 3
            assert layer['settled']['tools'] == 1
            if usage:
                assert layer['settled']['input'] == 600 and layer['settled']['output'] == 30
        pending = observations[0]['layers']['operation']
        assert pending['reserved']['requests'] == pending['settled']['tools'] == 1
        assert pending['reserved']['output'] == inner['max_tokens'] + (0 if usage else outer['max_tokens'])
        history = client.get(url + '/snapshot').json()['data']['history']
        assert history['messages'][-1]['content'] == '雨停。'
        saved = payload(database, session, 0)['_chat_tool_results']
        assert list(saved) == ['a']
        for _ in range(2):
            ask(client, url, 0, source)
            assert client.get(url + '/snapshot').json()['data']['history'] == history
            replay = payload(database, session, 0)
            assert replay['_chat_tool_results'] == saved
            assert replay['_execution_progress'] == state
            assert len(receipts) == 3


@pytest.mark.parametrize('field, detail', [
    ('simplified_script_text', '精简正文为空，请核对原文后重新提交'),
    ('simplification_summary', '缺少精简说明，请核对模型输出后重新提交'),
])
def test_immediate_simplification_requires_complete_draft(field, detail):
    """同步模型已回包不代表精简已交付，不能让主模型以残稿续答。"""
    from tests.agent_validation.lab_compaction import profile
    from tests.agent_validation.lab_reply import _chat, _finished

    source = '天色渐亮，雨停了。'
    call = [{'id': 'simplify', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': source}),
    }}]
    draft = {'simplified_script_text': '天亮雨停。', 'simplification_summary': '保留转折。'}
    draft[field] = '  '
    cases = iter([(call, 'tool_calls'), (json.dumps(draft), 'stop'), ('不应继续', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling={'declaration': 'supported'})
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '现在精简原文：' + source}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert len(receipts) == 2
        assert events[-1]['type'] == 'turn.failed'
        assert events[-1]['payload']['error'] == detail
        assert not any(event['type'] == 'tool.completed' for event in events)
        state = payload(database, session, 0)['_execution_progress']
        assert state['layers']['operation']['settled']['requests'] == 2
        assert state['layers']['operation']['settled']['tools'] == 1
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url) == events
        assert len(receipts) == 2


def test_same_tool_and_request_ids_keep_the_current_sessions_draft():
    """同名调用各自交付给原会话。以提供方收到的输入及业务重读核实。"""
    from tests.agent_validation.controlled import CHAPTER
    from tests.agent_validation.lab_compaction import profile
    from tests.agent_validation.lab_reply import _chat, _finished

    samples = [('天色渐亮，雨终于停了。', '天亮雨停。'), ('夜幕降临，旅客纷纷离去。', '入夜客散。')]
    cases = []
    for source, text in samples:
        call = [{'id': 'same', 'type': 'function', 'function': {
            'name': 'simplify_script', 'arguments': json.dumps({'script_text': source}),
        }}]
        draft = {'simplified_script_text': text, 'simplification_summary': '保留转折。'}
        cases.extend([(call, 'tool_calls'), (json.dumps(draft), 'stop'), (text, 'stop')])

    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        chapter = client.get(CHAPTER).raise_for_status().json()['data']
        sessions = [_chat(client) for _ in samples]
        operations = set()
        for (session, url), (source, text) in zip(sessions, samples):
            ask(client, url, 0, '现在直接精简所给原文：' + source)
            events = _finished(client, url)
            assert [(e['type'], e['payload']['tool']) for e in events if e['category'] == 'tool'] == [
                ('tool.started', 'simplify_script'), ('tool.completed', 'simplify_script')]
            outer, inner, final = [r['request'] for r in receipts[-3:]]
            assert outer['model'] == inner['model'] == final['model'] == 'gpt-4o'
            assert source in str(inner['messages'])
            assert all(other not in str(inner['messages']) for other, _ in samples if other != source)
            assert json.loads(final['messages'][-1]['content'])['simplified_script_text'] == text
            operations.add(payload(database, session, 0)['_execution_progress']['operation_id'])
        assert len(operations) == 2
        for (_, url), (_, text) in zip(sessions, samples):
            history = client.get(url + '/snapshot').json()['data']['history']
            assert history['messages'][-1]['content'] == text
            assert not any(message['role'] == 'task' for message in history['messages'])
        assert client.get(CHAPTER).raise_for_status().json()['data'] == chapter
        assert len(receipts) == 6


def test_tool_delivery_requires_the_matching_main_response():
    """取证、模型回执和最终业务文本分别核对，保留首个送达版本。"""
    from tests.agent_validation.lab_compaction import profile
    from tests.agent_validation.lab_reply import _chat, _finished
    from tests.agent_validation.lab_tool_calls import read

    source = '夜色渐浓，人群缓缓散去。'
    call = [{'id': 'short', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': source}),
    }}]
    draft = {'simplified_script_text': '夜深人散。', 'simplification_summary': '保留时间变化。'}
    observations = []

    def inspect(_request):
        observations.append(payload(database, session, 0)['_chat_tool_results'])
        return read('check', turn_id='0', tool_call_id='short')

    cases = [(call, 'tool_calls'), (json.dumps(draft), 'stop'), (inspect, 'tool_calls'), ('暂不采用。', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        ask(client, url, 0, source)
        events = _finished(client, url)
        assert client.post(url + '/turns', json={'request_id': '0', 'text': source}).status_code == 202
        assert _finished(client, url) == events
        history = client.get(url + '/snapshot').json()['data']['history']
        assert history['messages'][-1]['content'] == '暂不采用。'
        assert '保留时间变化' not in str([history, events])
        _, _, first, second = [r['request'] for r in receipts]
        original = first['messages'][-1]['content']
        assert json.loads(original) == draft
        assert json.loads(second['messages'][-1]['content'])['content'] == original
        assert observations[0]['short']['content'] == original
        assert 'delivered_by' not in observations[0]['short']
        row = payload(database, session, 0)
        state = row['_execution_progress']
        assert state['layers']['operation']['settled']['tools'] == 2
        for tool_id, request in [('short', first), ('check', second)]:
            saved = row['_chat_tool_results'][tool_id]
            assert saved['content'] == request['messages'][-1]['content']
            raw = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode()
            assert state['requests'][saved['delivered_by']]['digest'] == sha256(raw).hexdigest()


@pytest.mark.parametrize('reference', ['上轮原文', '未经引用'])
def test_immediate_simplification_requires_an_explicit_previous_source(reference):
    from tests.agent_validation.lab_compaction import profile
    from tests.agent_validation.lab_reply import _chat, _finished

    source = '暮色里，一群飞鸟渐渐远去。'
    args = {'script_text': source, 'previous_reference': reference}
    tool = [{'id': 'previous', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps(args),
    }}]
    draft = {'simplified_script_text': '暮色中群鸟飞远。', 'simplification_summary': '保留时序。'}
    cases = [('收到原文。', 'stop'), (tool, 'tool_calls'), (json.dumps(draft), 'stop'),
             (draft['simplified_script_text'], 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        ask(client, url, 0, source)
        cmd = {'request_id': '1', 'text': '请直接精简上轮原文。'}
        assert client.post(url + '/turns', json=cmd).status_code == 202
        event = _finished(client, url)[-1]
        settled = payload(database, session, 1)['_execution_progress']['layers']['operation']['settled']
        if reference == '上轮原文':
            assert event['type'] == 'turn.completed' and event['payload']['text'] == draft['simplified_script_text']
            assert len(receipts) == 4 and source in str(receipts[2]['request']['messages'])
            assert settled['tools'] == 1
        else:
            assert event['type'] == 'turn.failed' and len(receipts) == 2
            assert not settled.get('tools')
