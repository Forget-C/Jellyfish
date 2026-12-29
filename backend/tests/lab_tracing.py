"""Compare laboratory requests with independent loopback OTLP receipts."""
from contextlib import closing
import sqlite3
import json
import pytest

from tests.agent_validation.lab_safety import archived_image, setup as configure, tool as declare
from tests.test_agent_tool_access import local_agent  # pylint: disable=unused-import
from tests.chat_events import wait_for_chat_event
from tests.model_tracing import setup  # pylint: disable=unused-import
from tests.test_lab_chat_compaction_api import lab, canvas_client, canvas_file_store  # pylint: disable=unused-import

from tests.agent_validation.lab_stream import _weather
from tests.agent_validation.lab_runtime_summary import _history
from tests.agent_validation.lab_read_pages import _draft
from tests.agent_validation.lab_tool_calls import read
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import ask, profile
from tests.agent_validation.lab_reply import _chat
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, TEXT, workload


def models(batches):
    calls = [attributes([s], s.name) for b in batches for r in b.resource_spans
             for scope in r.scope_spans for s in scope.spans]
    return [call for call in calls if call.get('openinference.span.kind') == 'LLM']


def test_compaction(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    cases = [('答复', 'stop')] * 4 + [('早期摘要', 'stop'), ('最终答复', 'stop')]
    with workload(iter(cases), api_env=endpoint, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        _, url = _chat(client)
        for index in range(4):
            ask(client, url, str(index) * 32, f'问题{index}')
        assert client.post(url + '/compact').json()['data'] is True
        ask(client, url, 'a' * 32, '继续')
        history = client.get(url + '/snapshot').json()['data']['history']['messages']
        assert history[0]['content'] == '问题0' and history[-1]['content'] == '最终答复'
        assert len(receipts) == 6
        assert '问题0' in str(receipts[4]['request']['messages'])
        sent = str(receipts[5]['request']['messages'])
        assert '早期摘要' in sent and '问题1' in sent and '问题0' not in sent
    calls = models(batches)
    compact, = [c for c in calls if c.get('lab.purpose') == 'history_compaction']
    assert compact['turn.id'] == '0' * 32
    reply, = [c for c in calls if c.get('turn.id') == 'a' * 32]
    assert 'lab.purpose' not in reply


def test_nested_readback(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    turn = 'd' * 32
    cases = _draft()
    cases[0][0][0]['id'] = 'call_1'
    starts = [0, 6000, 9000]
    reads = [read(f'call_{i}', turn_id=turn, tool_call_id='call_1', offset=start)[0]
             for i, start in enumerate(starts, 2)]
    cases.extend([(reads, 'tool_calls'), ('已交付。', 'stop')])
    with workload(iter(cases), api_env=endpoint, provider_handler=provider) as (client, database, receipts, _):
        profile(database, context_window=8192, max_output_tokens=6144)
        _, url = _chat(client)
        ask(client, url, turn, '精简并回读三段：' + TEXT)
        assert len(receipts) == 4 and TEXT in str(receipts[1]['request']['messages'])
        summary = receipts[2]['request']['messages'][-1]['content']
        assert json.loads(summary)['result_reference'] == {'turn_id': turn, 'tool_call_id': 'call_1'}
        pages = receipts[3]['request']['messages'][-3:]
        for message, start in zip(pages, starts, strict=True):
            part = json.loads(message['content'])
            assert 0 < len(part['content']) == part['next_offset'] - start < 512
        history = client.get(url + '/snapshot').json()['data']['history']
        assert history['messages'][-1]['content'] == '已交付。'
    tools = [attributes([s], s.name) for b in batches for r in b.resource_spans
             for scope in r.scope_spans for s in scope.spans if s.name == 'tool.request']
    simplify, = [t for t in tools if t.get('tool.name') == 'simplify_script']
    assert simplify['tool.output.characters'] > simplify['tool.feedback.characters'] == len(summary)
    calls = [c for c in models(batches) if c.get('turn.id') == turn]
    assert len(calls) == 4
    delivered = json.loads(next(c['input.value'] for c in calls if 'call_4' in c['input.value']))
    for msg, actual in zip(delivered[-3:], pages, strict=True):
        tool, = [t for t in tools if t.get('tool.call.id') == actual['tool_call_id']]
        assert tool['tool.name'] == 'read_tool_result'
        assert msg['tool_call_id'] == tool['tool.call.id']
        assert msg['characters'] == len(actual['content']) < tool['tool.feedback.characters']


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_nested_image(setup, lab, monkeypatch):
    sdk, sink, receipts, cases, config = setup
    client, url = lab
    await configure(client, config.base_url, image_inputs=True)
    file_id = await archived_image(client, url, monkeypatch)
    call = declare('inspect_artifact', file_id=file_id, question='核对颜色')
    call[0]['id'] = 'call_1'
    cases.extend([(call, 'tool_calls'), ('红色', 'stop'), ('主答', 'stop')])
    turn = 'e' * 32
    assert (await client.post(url + '/turns', json={'request_id': turn, 'text': '解读参考图'})).status_code == 202
    event = await wait_for_chat_event(client, url, turn, 'turn.completed', 'turn.failed')
    assert event['type'] == 'turn.completed'
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert history['messages'][-1]['content'] == '主答' and [m['role'] for m in history['messages']].count('task') == 1
    first, inner, last = [r['request']['messages'] for r in receipts]
    assert 'data:image/' in str(inner) and 'data:image/' not in str([first, last])
    assert last[-1]['content'] == '红色'
    sdk.force_flush()
    spans = sink.get_finished_spans()
    assert all('data:image/' not in s.to_json() and 'iVBOR' not in s.to_json() and file_id not in s.to_json()
               for s in spans)
    inspect, = [s for s in spans if s.attributes.get('tool.name') == 'inspect_artifact']
    assert inspect.attributes['turn.id'] == turn
    assert inspect.attributes['output.value'] == '红色'
    calls = [s for s in spans if s.attributes.get('turn.id') == turn
             and s.attributes.get('openinference.span.kind') == 'LLM']
    assert json.loads(calls[-1].attributes['input.value'])[-1]['content'] == last[-1]['content']
    assert len(calls) == 3 and any(s.parent and s.parent.span_id == inspect.context.span_id for s in calls)


def test_reconnect(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    body = {'request_id': 'b' * 32, 'text': 'weather'}
    with workload(None, api_env=endpoint, provider_handler=_weather) as (client, _, receipts, _):
        _, url = _chat(client)
        assert client.post(url + '/turns', json=body).status_code == 202
        with client.stream('GET', url + '/events') as response:
            lines = response.iter_lines()
            first = next(lines)
            assert first.startswith('id: ')
            assert 'rain' in next(line for line in lines if 'message.updated' in line and line.startswith('data:'))
        with client.stream('GET', url + '/events', params={'after': int(first[4:])}) as response:
            assert 'rainfall' in next(line for line in response.iter_lines()
                                      if 'turn.completed' in line and line.startswith('data:'))
        assert client.post(url + '/turns', json=body).status_code == 202
        history = client.get(url + '/snapshot').json()['data']['history']
        assert not history['active_turn'] and history['messages'][-1]['content'] == 'rainfall'
        assert len(receipts) == 1
        request = receipts[0]
        assert request['messages'][-1]['content'] == 'weather'
    call, = models(batches)
    assert call['turn.id'] == body['request_id']


def test_runtime_summary(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    cases = [(f'原答{i}', 'stop') for i in range(4)] + [('自动整理稿', 'stop'), ('新答复', 'stop')]
    with workload(iter(cases), api_env=endpoint, provider_handler=provider) as (client, database, receipts, _):
        session, url = _chat(client)
        _history(client, url, database, session)
        ask(client, url, 'c' * 32, '新问题')
        assert len(receipts) == 6
        assert '早期材料' in str(receipts[4]['request']['messages'])
        sent = str(receipts[5]['request']['messages'])
        assert '自动整理稿' in sent and '新问题' in sent and '早期材料' not in sent
    calls = [c for c in models(batches) if c.get('turn.id') == 'c' * 32]
    assert len(calls) == 2 and [c.get('lab.purpose') for c in calls].count('runtime_summary') == 1


def test_remote_context(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    with workload(iter([('完成', 'stop')]), api_env=endpoint, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        _, url = _chat(client)
        with closing(sqlite3.connect(database)) as db:
            params = {'use_responses_api': True, 'previous_response_id': 'resp_private_marker'}
            db.execute('UPDATE models SET params=?', (json.dumps(params),))
            db.commit()
        ask(client, url, 'f' * 32, '继续')
        assert len(receipts) == 1
        receipt = receipts[0]
        assert receipt['request']['previous_response_id'] == 'resp_private_marker'
        assert '继续' in str(receipt['request']['input'])
    call, = models(batches)
    assert call['turn.id'] == 'f' * 32 and call['model.remote_continuation']
    assert 'resp_private_marker' not in str(batches)
    visible = json.loads(call["input.value"])
    assert [m["role"] for m in visible] == [m["role"] for m in receipt["request"]["input"]]
    assert visible[-1]["content"] == "继续"


@pytest.mark.parametrize("canvas_client", ["app-handler-file"], indirect=True)
async def test_recovered_submission(setup, lab, local_agent, monkeypatch):
    from app import observability
    from app.services import task_service
    from tests.agent_validation import lab_tasks

    sdk, sink, *_ = setup
    monkeypatch.setattr(task_service, "trace_receipt", observability.trace_receipt)
    await lab_tasks.test_worker_recovers_original_analysis_acceptance(lab, local_agent, monkeypatch, False)
    task_id = json.loads(local_agent[1][-1]["request"]["messages"][-1]["content"])["task_id"]
    sdk.force_flush()
    submissions = [s.attributes for s in sink.get_finished_spans()
                   if s.name == "tool.request" and s.attributes.get("tool.name") == "submit_analysis_task"]
    assert [(s["task.id"], s["receipt.reused"]) for s in submissions] == [(task_id, False), (task_id, True)]
