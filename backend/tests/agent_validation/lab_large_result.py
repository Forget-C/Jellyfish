"""I-05 以回环端实收核对即时精简的交付版本和逐字回读。"""
import json

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.agent_validation.lab_tool_calls import read
from tests.simplification_baseline import workload


@pytest.mark.parametrize('window,size,mode', [
    (16384, 5000, 'original'),
    (8192, 5000, 'summary'),
    (65536, 17000, 'summary'),
    (8192, 5000, 'fallback'),
])
def test_large_draft(window, size, mode):
    source = '雨夜，灯光渐暗。'
    call = [{'id': 'short', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': source}),
    }}]
    draft = {'simplified_script_text': '雨' * size + '灯灭。', 'simplification_summary': '保留结尾。'}
    if mode == 'fallback':
        draft['simplification_summary'] *= 1000
    cases = [(call, 'tool_calls'), (json.dumps(draft, ensure_ascii=False), 'stop'),
             (read('check', turn_id='0', tool_call_id='short', offset=size), 'tool_calls'),
             ('已核实结尾。', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, max_input_tokens=window)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '请精简：' + source}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert events[-1]['type'] == 'turn.completed', events[-1]
        assert len(receipts) == 4
        first, second = [r['request']['messages'][-1]['content'] for r in receipts[2:]]
        sent = json.loads(first)
        row = payload(database, session, 0)
        saved = row['_chat_tool_results']['short']
        assert saved['content'] == first and saved['delivered_by']
        original = saved.get('original', first)
        assert json.loads(original) == draft
        if mode == 'original':
            assert sent == draft and 'original' not in saved
        else:
            assert '灯灭。' not in first
            assert sent['status'] == 'succeeded'
            assert sent['characters'] == len(original)
            assert sent['result_reference'] == {'turn_id': '0', 'tool_call_id': 'short'}
            if mode == 'fallback':
                assert sent['summary_unavailable'] and 'simplification_summary' not in sent
            else:
                assert sent['simplification_summary'] == draft['simplification_summary']
                assert sent['excerpt'] and draft['simplified_script_text'].startswith(sent['excerpt'])
        page = json.loads(second)
        assert '灯灭。' in page['content'] == original[size:page['next_offset']]
        settled = row['_execution_progress']['layers']['operation']['settled']
        assert settled['requests'] == 4 and settled['tools'] == 2
        history = client.get(url + '/snapshot').json()['data']['history']
        assert history['messages'][-1]['content'] == '已核实结尾。'
        assert '灯灭。' not in str([history, events])
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url) == events and len(receipts) == 4


def test_read_fallback_reference_in_another_turn():
    source = '雨停了，路灯亮起。'
    call = [{'id': 'short', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': source}),
    }}]
    draft = {'simplified_script_text': '雨' * 5000, 'simplification_summary': '保留转折。' * 1000 + '灯亮。'}
    cases = [(call, 'tool_calls'), (json.dumps(draft, ensure_ascii=False), 'stop'), ('已取得引用', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, max_input_tokens=8192)
        _, url = _chat(client)
        assert client.post(url + '/turns', json={'request_id': 'a', 'text': '请精简：' + source}).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        fallback = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert fallback['summary_unavailable'] and fallback['status'] == 'succeeded'
        cases.extend([(read('tail', **fallback['result_reference'], offset=fallback['characters'] - 10), 'tool_calls'),
                      ('已核实结尾', 'stop')])
        body = {'request_id': 'b', 'text': '回读刚才精简说明的结尾'}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert events[-1]['type'] == 'turn.completed' and events[-1]['turn_id'] == 'b'
        tail = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert '灯亮。' in tail['content'] and tail['next_offset'] is None
        assert len(receipts) == 5
