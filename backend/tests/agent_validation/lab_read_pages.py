"""I-07：核对实际下一请求中的多项回读和首个未读位置。"""
import json

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.agent_validation.lab_tool_calls import read
from tests.simplification_baseline import TEXT, workload


def _draft():
    call = [{'id': 'short', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': TEXT}),
    }}]
    draft = {'simplified_script_text': '雨' * 12000, 'simplification_summary': '保留场景。'}
    return [(call, 'tool_calls'), (json.dumps(draft, ensure_ascii=False), 'stop')]


@pytest.mark.parametrize('more', [False, True])
def test_shared_page_space(more):
    starts = [0, 6000, 9000]
    first = [read(f'part{i}', turn_id='0', tool_call_id='short', offset=start)[0]
             for i, start in enumerate(starts)]
    offsets = []

    def follow(request):
        for message in request['messages'][-3:]:
            offsets.append(json.loads(message['content'])['next_offset'])
        return [read(f'more{i}', turn_id='0', tool_call_id='short', offset=end)[0]
                for i, end in enumerate(offsets)]

    cases = [*_draft(), (('已读摘要。', first), 'tool_calls'),
             (follow, 'tool_calls') if more else ('已交付。', 'stop'), ('不应发送', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, context_window=8192, max_output_tokens=6144)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '精简并回读三段：' + TEXT}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        row = payload(database, session, 0)
        records = row['_chat_tool_results']
        state = row['_execution_progress']
        assert len(receipts) == 4
        messages = receipts[-1]['request']['messages']
        for message, start in zip(messages[-3:], starts, strict=True):
            part = json.loads(message['content'])
            assert part['content'] == records['short']['original'][start:part['next_offset']]
            assert 0 < len(part['content']) < 512
            assert records[message['tool_call_id']]['delivered_by']
        settled = state['layers']['operation']['settled']
        assert settled['tools'] == (7 if more else 4) and settled['requests'] == 4
        assert all(s['input'] + s['output'] <= 8192 for s in state['requests'].values())
        terminal = events[-1]['payload']
        if more:
            assert events[-1]['type'] == 'turn.failed'
            assert terminal['error'] == 'ASSISTANT_CONTEXT_LIMIT_EXCEEDED'
            assert '已读摘要。' in terminal['text']
            for i, offset in enumerate(offsets):
                assert f'工具结果 short 自字符偏移量 {offset} 起' in terminal['text']
                assert 'delivered_by' not in records[f'more{i}']
            history = client.get(url + '/snapshot').json()['data']['history']
            assert history['messages'][-1]['content'] == terminal['text']
        else:
            assert events[-1]['type'] == 'turn.completed'
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url) == events and len(receipts) == 4
        print(session, offsets, [s['input'] for s in state['requests'].values()])


def test_index_offset_and_repeated_read():
    ref = {'turn_id': '0', 'tool_call_id': 'short', 'offset': 101}
    cases = [*_draft(), (read('index') + read('after', offset=1), 'tool_calls'),
             (read('first', **ref), 'tool_calls'), (read('again', **ref), 'tool_calls'), ('结束。', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, max_input_tokens=8192)
        session, url = _chat(client)
        assert client.post(url + '/turns', json={'request_id': '0', 'text': '精简并核实：' + TEXT}).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        assert len(receipts) == 6
        sent = {m['tool_call_id']: json.loads(m['content']) for m in receipts[-1]['request']['messages']
                if m['role'] == 'tool'}
        assert sent['index'] == {'results': [{'turn_id': '0', 'tool_call_id': 'short', 'tool': 'simplify_script'}],
                                 'next_offset': None}
        assert sent['after'] == {'results': [], 'next_offset': None}
        assert sent['first']['content'] and sent['first']['next_offset'] > 101
        assert sent['again'] == {'status': 'already_read', 'next_offset': sent['first']['next_offset']}
        row = payload(database, session, 0)
        assert row['_execution_progress']['layers']['operation']['settled']['tools'] == 5
        assert not row['_execution_progress']['layers']['operation']['settled'].get('corrections')


def test_read_with_another_required_result():
    source, draft = _draft()
    source[0][0]['id'] = 'second'
    batch = read('page', turn_id='0', tool_call_id='short') + source[0]
    cases = [*_draft(), (batch, 'tool_calls'), draft, ('结束。', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, context_window=8192, max_output_tokens=6272)
        session, url = _chat(client)
        assert client.post(url + '/turns', json={'request_id': '0', 'text': '精简两稿并核实：' + TEXT}).status_code == 202
        event = _finished(client, url)[-1]
        assert event['type'] == 'turn.completed', event
        assert len(receipts) == 5
        sent = {m['tool_call_id']: json.loads(m['content']) for m in receipts[-1]['request']['messages']
                if m['role'] == 'tool'}
        assert sent['second']['status'] == 'succeeded'
        assert sent['page']['content'] and sent['page']['next_offset'] < 480
        row = payload(database, session, 0)
        assert row['_chat_tool_results']['page']['delivered_by'] == row['_chat_tool_results']['second']['delivered_by']


def test_operation_input_remaining_limits_page_before_reservation():
    from contextlib import closing
    import sqlite3

    def restricted(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("""UPDATE experiment_messages SET payload=json_set(payload,
                       '$._execution_progress.layers.operation.limits.input', 4800) WHERE role='user'""")
            db.commit()
        return read('page', turn_id='0', tool_call_id='short')

    cases = [*_draft(), (restricted, 'tool_calls'), ('结束。', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, max_input_tokens=8192)
        session, url = _chat(client)
        assert client.post(url + '/turns', json={'request_id': '0', 'text': '精简并核实：' + TEXT}).status_code == 202
        event = _finished(client, url)[-1]
        assert event['type'] == 'turn.completed', event
        assert len(receipts) == 4
        page = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert page['content'] and page['next_offset'] < 2048
        row = payload(database, session, 0)
        assert row['_execution_progress']['layers']['operation']['settled']['input'] <= 4800


def test_new_page_advances_only_the_stalled_source():
    ref = {'turn_id': '0', 'tool_call_id': 'short'}

    def follow(request):
        page = json.loads(request['messages'][-1]['content'])
        assert page['status'] == 'already_read'
        return read('next', offset=page['next_offset'], **ref)

    cases = [*_draft(), (read('initial', **ref), 'tool_calls'), (read('same', **ref), 'tool_calls'),
             (follow, 'tool_calls'), ('核对完成', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, max_input_tokens=8192)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '精简并核对两段。' + TEXT}
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.completed'
        assert len(receipts) == 6
        page = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        row = payload(database, session, 0)
        records = row['_chat_tool_results']
        start = json.loads(records['initial']['content'])['next_offset']
        assert page['content'] and page['content'] == records['short']['original'][start:page['next_offset']]
        assert row['_execution_progress']['layers']['operation']['settled']['tools'] == 4
