"""在 S02a 独立 API 上重放 01 号轮次，按相同口径报告单次成本。"""

from http.server import BaseHTTPRequestHandler
import json
import subprocess
from time import monotonic, sleep

import pytest

from tests.agent_validation.lab_compaction import payload
from tests.simplification_baseline import workload


def _weather(requests, _case):
    class Weather(BaseHTTPRequestHandler):
        def do_POST(self):
            requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            for text, reason in [('rain', None), ('fall', 'stop')]:
                chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                self.wfile.flush()
                if reason is None:
                    sleep(.3)
            self.wfile.write(b'data: [DONE]\n\n')
    return Weather


def _changes(database):
    with database.open('rb') as stream:
        stream.seek(24)
        return int.from_bytes(stream.read(4), 'big')


def _size(value):
    return len(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode())


def test_weather():
    with workload(None, provider_handler=_weather) as (client, database, requests, launch):
        base = '/api/v1/studio'
        session = client.post(base + '/experiment-sessions', json={'lab_type': 'chat'}).json()['data']['id']
        url = base + '/chat/sessions/chat/' + session
        body = {'request_id': 'stream', 'text': 'weather'}

        def read():
            result = client.get(url + '/events', params={'follow': False})
            result.raise_for_status()
            return [json.loads(line[6:]) for line in result.text.splitlines() if line.startswith('data: ')]

        changes = _changes(database)
        start = monotonic()
        first = None
        assert client.post(url + '/turns', json=body).status_code == 202
        while monotonic() - start < 10:
            events = read()
            updates = [e['payload'] for e in events if e['type'] == 'message.updated']
            if updates and first is None:
                first = monotonic() - start
                assert events[-1]['type'] == 'message.updated'
            if events and events[-1]['type'] == 'turn.completed':
                break
            sleep(.02)
        else:
            pytest.fail(str(events))
        elapsed = monotonic() - start
        writes = _changes(database) - changes
        assert updates == [{'mode': 'replace', 'text': text} for text in ('rain', 'rainfall')]
        assert events[-1]['payload']['text'] == 'rainfall'
        snapshot = client.get(url + '/snapshot').json()['data']
        assert snapshot['history']['messages'][-1]['content'] == 'rainfall'
        assert not snapshot['history']['active_turn']
        state = payload(database, session, 'stream')['_execution_progress']
        assert state['layers']['operation']['settled']['requests'] == 1
        assert client.post(url + '/turns', json=body).status_code == 202
        assert read() == events
        assert payload(database, session, 'stream')['_execution_progress'] == state
        request, = requests
        assert request['stream']
        assert {t['function']['name'] for t in request['tools']} == {
            'read_tool_result', 'simplify_script', 'submit_analysis_task'}
        assert request['messages'][-1]['content'] == 'weather'
        for field in ('_execution_progress', 'operation_id', 'initiator', 'authorized_scope'):
            assert field not in str((events, snapshot))
        rss = subprocess.check_output(["ps", "-o", "rss=", "-p", str(launch.api_pid)], text=True).strip()
        print(session[:8], _size(request), writes, len(events), elapsed, first, _size(state), rss)
