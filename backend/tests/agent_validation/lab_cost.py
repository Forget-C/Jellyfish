"""72。由两个版本各自的 backend 重放，打印同一业务交付的观测值。"""
from http.server import BaseHTTPRequestHandler
import json
import subprocess
from time import monotonic, sleep

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_stream import _changes, _size, _weather
from tests.simplification_baseline import workload


def _dense(requests, _case):
    class Dense(BaseHTTPRequestHandler):
        def do_POST(self):
            requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            for i, text in enumerate(['阵', '转'] + ['小雨'] * 512 + ['晴']):
                reason = 'stop' if text == '晴' else None
                chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                self.wfile.flush()
                if i < 2:
                    sleep(.3)
            self.wfile.write(b'data: [DONE]\n\n')
    return Dense


def _call(key, name='read_tool_result', **args):
    return ([{'id': key, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)}}], 'tool_calls')


def _review(source, correction):
    draft = {'simplified_script_text': '雨停。' if correction else '雨' * 12000,
             'simplification_summary': '保留变化。'}
    calls = [_call('short', 'simplify_script', script_text=source), (json.dumps(draft, ensure_ascii=False), 'stop')]
    if correction:
        calls.extend([_call('wrong', turn_id='0', tool_call_id='missing'), _call('catalogue', turn_id='0'),
                      _call('check', turn_id='0', tool_call_id='short')])
    else:
        calls.extend(_call(f'p{i}', turn_id='0', tool_call_id='short', offset=i) for i in (101, 6101, 9101))
    return iter([*calls, ('核实完毕。', 'stop')])


@pytest.mark.parametrize('case', ['weather', 'dense', 'stop', 'pages', 'correction'])
def test_cost(case):
    review = case in ('pages', 'correction')
    source = '天亮时，雨终于停了。' if review else 'weather'
    cases = _review(source, case == 'correction') if review else None
    handler = provider if review else (_dense if case == 'dense' else _weather)
    with workload(cases, provider_handler=handler) as (client, database, receipts, launch):
        if review:
            profile(database, tool_calling={'declaration': 'supported'}, max_input_tokens=65536)
        base = '/api/v1/studio'
        session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
        url = base + '/chat/sessions/chat/' + session
        body = {'request_id': '0' if review else 'stream', 'text': source}

        def read(cursor=0):
            result = client.get(url + '/events', params={'follow': False, 'after': cursor})
            result.raise_for_status()
            return [json.loads(line[6:]) for line in result.text.splitlines() if line.startswith('data: ')]

        changes = _changes(database)
        prefixes = []
        start = monotonic()
        first = None
        assert client.post(url + '/turns', json=body).status_code == 202
        while monotonic() - start < 15:
            events = read()
            updates = [e['payload'] for e in events if e['type'] == 'message.updated']
            if updates and first is None:
                first = monotonic() - start
            if not review and len(prefixes) < len(updates) and len(prefixes) < (2 if case == 'dense' else 1):
                saved = client.get(url + '/snapshot').json()['data']
                prefixes.append((saved['cursor'], saved['history']['partial_reply']))
                if case == 'stop':
                    stop = url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/stream/stop'
                    assert client.post(stop).is_success
            if events and events[-1]['type'] in ('turn.completed', 'turn.failed', 'turn.stopped'):
                break
            sleep(.02)
        else:
            pytest.fail('缺少终态')
        elapsed = monotonic() - start
        if case == 'stop':
            sleep(.5)
        writes = _changes(database) - changes
        state = payload(database, session, body['request_id'])['_execution_progress']
        assert client.post(url + '/turns', json=body).status_code == 202
        assert read() == events
        assert events[-1]['type'] == ('turn.stopped' if case == 'stop' else 'turn.completed')
        history = client.get(url + '/snapshot').json()['data']['history']
        assert not history['active_turn']
        assert payload(database, session, body['request_id'])['_execution_progress'] == state
        requests = [r['request'] for r in receipts] if review else receipts
        messages = [r['messages'] for r in requests]
        tools = [m for ms in messages for m in ms if m['role'] == 'tool']
        rss = subprocess.check_output(['ps', '-o', 'rss=', '-p', str(launch.api_pid)], text=True).strip()
        print(case, session[:8], events[-1]['type'], first, elapsed, writes, len(events), len(updates),
              sum(len(u['text']) for u in updates), _size(state), rss, list(map(_size, requests)),
              sum(map(_size, messages)), len(tools), sum(map(_size, tools)), state['layers']['operation']['settled'],
              len(requests[0]['tools']))
        final = history['messages'][-1]['content']
        assert final == events[-1]['payload']['text']
        if review:
            assert final == '核实完毕。' and len(requests) == 6
            assert len(tools) == 10
            results = [ms[-1]['content'] for ms in messages[3:]]
            if case == 'correction':
                assert 'unavailable' in results[0] and 'short' in results[1] and '雨停。' in results[2]
            else:
                pages = [json.loads(r) for r in results]
                print('pages', [(len(p.get('content', '')), p.get('next_offset')) for p in pages])
                receipt = payload(database, session, '0')['_chat_tool_results']['short']
                raw = receipt.get('original', receipt['content'])
                for part, start_at in zip(pages, (101, 6101, 9101), strict=True):
                    assert part['content'] and part['content'] == raw[start_at:part['next_offset']]
            return
        assert len(requests) == 1
        assert [part for _, part in prefixes] == (['阵', '阵转'] if case == 'dense' else ['rain'])
        for cursor, text in prefixes:
            tail = read(cursor)
            assert tail == read(cursor)
            for event in tail:
                if event['type'] == 'message.updated':
                    update = event['payload']
                    text = text + update['text'] if update['mode'] == 'append' else update['text']
            assert text == final
        expected = '阵转' + '小雨' * 512 + '晴' if case == 'dense' else ('rain' if case == 'stop' else 'rainfall')
        assert final == expected
