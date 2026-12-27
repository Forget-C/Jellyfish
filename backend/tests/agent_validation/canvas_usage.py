"""S02e.6 X-07。受控专项实收、主答复核及原调用迟报。"""

from contextlib import closing
from dataclasses import replace
from http.server import BaseHTTPRequestHandler
import json
import sqlite3
from time import monotonic, sleep

import pytest
from pydantic import TypeAdapter

from tests.simplification_baseline import workload


def _provider(requests, report):
    class Provider(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            requests.append(body)
            message = {'role': 'assistant', 'content': '保留雨景'}
            usage = {'prompt_tokens': 10, 'completion_tokens': 1}
            reason = 'stop'
            if len(requests) == 1:
                reason = 'tool_calls'
                message = {'role': 'assistant', 'tool_calls': [{
                    'id': 'read', 'type': 'function', 'function': {'name': 'read_canvas', 'arguments': '{}'},
                }]}
            elif len(requests) == 2:
                reason = 'tool_calls'
                tasks = [{'id': 'shot', 'role': 'storyboard-design', 'task': '规划雨景'}]
                message = {'role': 'assistant', 'tool_calls': [{
                    'id': 'delegate', 'type': 'function', 'function': {
                        'name': 'delegate_canvas_tasks', 'arguments': json.dumps({'tasks': tasks}),
                    },
                }]}
            elif len(requests) == 3:
                message['content'] = '雨景'
                usage = report
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps({
                'id': f'chatcmpl-{len(requests)}', 'model': 'gpt-4o', 'object': 'chat.completion',
                'created': 1, 'usage': usage,
                'choices': [{'index': 0, 'message': message, 'finish_reason': reason}],
            }).encode())

    return Provider


@pytest.mark.parametrize('report, source', [
    (None, 'chat_messages+utf8_bytes'),
    ({'prompt_tokens': 0}, 'utf8_bytes'),
    ({'completion_tokens': 0}, 'chat_messages'),
    ({'prompt_tokens': 0, 'completion_tokens': 0}, None),
    ({'prompt_tokens': 0, 'completion_tokens_details': {'reasoning_tokens': 2}}, None),
])
def test_nested_usage(report, source):
    with workload(report, provider_handler=_provider, isolated_images=True) as (client, database, requests, _):
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE models SET capability_profile=? WHERE id='model'",
                       (json.dumps({"tool_calling": {"declaration": "supported"}}),))
            db.commit()
        base = '/api/v1/studio'
        canvas = client.post(base + '/generation-canvases', json={'name': 's02e6'}).raise_for_status().json()['data']
        url = base + '/chat/sessions/canvas/' + canvas['id']
        body = {'request_id': 's02e6-usage', 'text': '准备分镜', 'context': {
            'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas',
        }}
        assert client.post(url + '/turns', json=body).status_code == 202
        start = monotonic()
        while monotonic() - start < 10:
            result = client.get(url + '/events', params={'follow': False}).raise_for_status()
            events = [json.loads(line[6:]) for line in result.text.splitlines() if line.startswith('data: ')]
            if events and events[-1]['type'] in ('turn.completed', 'turn.interrupted'):
                break
            sleep(.02)
        else:
            pytest.fail(str([item['type'] for item in events]))
        assert events[-1]['type'] == 'turn.completed'
        assert events[-1]['payload']['text'] == '保留雨景'
        assert client.post(url + '/turns', json=body).status_code == 202
        history = client.get(url + '/snapshot').raise_for_status().json()['data']['history']
        turn, = history['turns']
        assert turn['reply'] == '保留雨景'
        _, first, nested, review = requests
        assert 'delegate_canvas_tasks' in {tool['function']['name'] for tool in first['tools']}
        assert json.loads(nested['messages'][-1]['content'])['任务'] == '规划雨景'
        assert any('雨景' in m['content'] for m in review['messages'] if m['role'] == 'tool')
        # 只把本次执行保存的真实进展作为无模型 V1 输入，业务结果由事件和重读核验。
        with closing(sqlite3.connect(database)) as db:
            state = json.loads(db.execute('SELECT execution_progress FROM canvas_assistant_turns').fetchone()[0])
        key, = [k for k, request in state['requests'].items() if request.get('specialist')]
        usage = state['calls'][key]['usage']
        assert usage['cached'] is usage['cost_micros'] is None
        assert usage['source'] == source
        assert usage['input'] == (report or {}).get('prompt_tokens')
        assert usage['output'] == (report or {}).get('completion_tokens')
        if usage['input'] is None:
            assert usage['estimated_input'] > 0
        if source and 'utf8_bytes' in source:
            assert usage['estimated_output'] == 6
        if report and 'completion_tokens_details' in report:
            assert state['calls'][key]['reserved']['output'] > 0
        for layer in state['layers'].values():
            assert layer['settled']['requests'] == 4
        if usage['output'] is None:
            _late_usage(state, key)


def _late_usage(state, key):
    from app.agent_execution import CallRef
    from app.core.contracts.model_provider import ProviderChatEvent, ProviderChatResult
    from app.core.integrations.media_provider import ProviderDataError
    from app.services.llm.execution_ledger import settle_request

    ref = TypeAdapter(CallRef).validate_python(state['calls'][key]['ref'])
    answer = ProviderChatEvent('completed', text='迟到的不同正文', finish_reason='stop')
    report = ProviderChatResult([answer], {'prompt_tokens': 0, 'completion_tokens': 2})
    with pytest.raises(ProviderDataError, match='unmatched'):
        settle_request(state, replace(ref, owner='unmatched'), report, False)
    updated, reason = settle_request(state, ref, report, False)
    assert reason == 'stop' and updated['requests'] == state['requests']
    assert updated['calls'][key]['settled'] == {'requests': 1, 'input': 0, 'output': 2}
    for other, call in state['calls'].items():
        if other != key:
            assert updated['calls'][other] == call
    # 其余三笔主图各报输入 10、输出 1。
    for layer in updated['layers'].values():
        assert layer['settled']['requests'] == 4
        assert layer['settled']['input'] == 30 and layer['settled']['output'] == 5
        assert not any(layer['reserved'].values())
    assert settle_request(updated, ref, report, False)[0] == updated
    with pytest.raises(ProviderDataError, match='conflict'):
        settle_request(updated, ref, ProviderChatResult([], {'completion_tokens': 3}), False)
