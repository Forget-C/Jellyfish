"""通过实际文本试模检验逐字段用量、回执与实收次数。"""

from contextlib import closing
from http.server import BaseHTTPRequestHandler
import json
import sqlite3
from time import sleep

from tests.agent_validation.lab_text_trial import _submit
from tests.simplification_baseline import workload


def _metered(requests, _case):
    class Metered(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            requests.append(body)
            case = body.get('messages', body.get('input'))[0]['content']
            if case == 'timeout':
                sleep(.6)
                return
            if case.isdigit():
                self.send_error(int(case))
                return
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            if case == 'headers':
                sleep(.6)
                return
            reports = {
                'split': [{'prompt_tokens': 8, 'prompt_tokens_details': {'cached_tokens': 3}},
                          {'completion_tokens': 0, 'cost_micros': 0}],
                'partial': [{'prompt_tokens': 0, 'completion_tokens_details': {'reasoning_tokens': 5}}],
                'none': [],
            }
            for text, reason in [('雨', None), ('停', 'stop')]:
                chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                self.wfile.flush()
                if not reason:
                    sleep(.4)
            for report in reports[case]:
                self.wfile.write(f'data: {json.dumps({"choices": [], "usage": report})}\n\n'.encode())
            self.wfile.write(b'data: [DONE]\n\n')
    return Metered


def test_stream_usage_per_request():
    with workload(None, provider_handler=_metered) as (client, database, requests, _):
        session = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session
        cases = ('split', 'partial', 'none', '429', '400')
        for case in cases:
            event = _submit(client, url, case, 'model', case)
            assert event['type'] == ('turn.failed' if case.isdigit() else 'turn.completed')
            snapshot = client.get(url + '/snapshot').json()['data']['history']['messages']
            if not case.isdigit():
                assert snapshot[-1]['content'] == '雨停'
        assert [r['messages'][0]['content'] for r in requests] == list(cases)
        with closing(sqlite3.connect(database)) as db:
            progress = [json.loads(row[0])['_execution_progress'] for row in db.execute(
                "SELECT payload FROM experiment_messages WHERE role='user' ORDER BY sequence")]
        calls = []
        for state in progress:
            call, = state['calls'].values()
            calls.append(call)
            for layer in state['layers'].values():
                assert layer['settled']['requests'] == 1
                assert not layer['reserved'].get('requests')
        split, partial, missing, limited, failed = calls
        assert split['settled'] == {'requests': 1, 'input': 8, 'output': 0}
        assert split['usage']['cached'] == 3 and split['usage']['cost_micros'] == 0
        assert partial['settled']['input'] == 0 and partial['reserved']['output'] > 0
        assert missing['usage']['source'] == 'utf8_bytes' and missing['settled']['output'] == 6
        assert missing['usage']['cost_micros'] is None and missing['usage']['cached'] is None
        assert limited['status'] == 'rate_limited' and failed['status'] == 'failed'
        _late_usage(progress[2])
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE models SET params=? WHERE id='model'", (json.dumps({'use_responses_api': True}),))
            db.commit()
            assert _submit(client, url, 'responses429', 'model', '429')['type'] == 'turn.failed'
            assert len(requests) == 6 and requests[-1]['input'][0]['content'] == '429'
            last = db.execute("SELECT payload FROM experiment_messages WHERE role='user' ORDER BY sequence DESC LIMIT 1")
            call, = json.loads(last.fetchone()[0])['_execution_progress']['calls'].values()
            assert call['status'] == 'rate_limited' and call['settled']['requests'] == 1


def _late_usage(state):
    """V1 直接沿用本次缺报的真实执行记录，核实终结后补录契约。"""
    from dataclasses import replace

    import pytest
    from pydantic import TypeAdapter

    from app.agent_execution import CallRef
    from app.core.contracts.model_provider import ProviderChatResult
    from app.core.integrations.media_provider import ProviderDataError
    from app.services.llm.execution_ledger import settle_request

    original, = state['calls'].values()
    ref = TypeAdapter(CallRef).validate_python(original['ref'])
    report = ProviderChatResult([], {'prompt_tokens': 11, 'completion_tokens': 2})
    with pytest.raises(ProviderDataError):
        settle_request(state, replace(ref, owner='wrong-owner'), report, False)
    updated, reason = settle_request(state, ref, report, False)
    assert reason == 'stop' and updated['requests'] == state['requests']
    assert updated['calls'][ref.call_id]['status'] == 'success'
    for layer in updated['layers'].values():
        assert layer['settled'] == {'requests': 1, 'input': 11, 'output': 2}
        assert not any(layer['reserved'].values())
    assert settle_request(updated, ref, report, False)[0] == updated
    with pytest.raises(ProviderDataError):
        settle_request(updated, ref, ProviderChatResult([], {'completion_tokens': 3}), False)


def test_timeout_after_provider_received_request():
    with workload(None, provider_handler=_metered) as (client, database, requests, _):
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("UPDATE models SET params=? WHERE id='model'", (json.dumps({'timeout': .2}),))
        session = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session
        for case in ('timeout', 'headers'):
            assert _submit(client, url, case, 'model', case)['type'] == 'turn.failed'
        assert [r['messages'][0]['content'] for r in requests] == ['timeout', 'headers']
        with closing(sqlite3.connect(database)) as db:
            rows = db.execute("SELECT payload FROM experiment_messages WHERE role='user' ORDER BY sequence")
            unknown, sent = [next(iter(json.loads(row[0])['_execution_progress']['calls'].values())) for row in rows]
        assert unknown['status'] == 'unknown' and unknown['reserved']['requests'] == 1
        assert not unknown['settled']
        assert sent['status'] == 'sent' and sent['settled'] == {'requests': 1}
        assert sent['reserved']['input'] > 0 and sent['reserved']['output'] > 0
