"""R-04. Reopen the original answer before and after reaching the graph capacity limit."""
import base64
from random import Random
from threading import Event
from time import sleep

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _tool, _png
from tests.agent_validation.lab_reply import _events
from tests.simplification_baseline import workload


BASE = '/api/v1/studio'


def _stream_tool(name, **arguments):
    calls, _ = _tool(name, **arguments)
    calls[0]['index'] = 0
    return [({'role': 'assistant', 'content': '分析中 '}, None), ({'tool_calls': calls}, None), ({}, 'tool_calls')], 'chunks'


def test_capacity_replay():
    tasks = [dict(id='a', role='storyboard-design', task='安排镜头', card_ids=['target']),
             dict(id='b', role='storyboard-design', task='优化镜头', card_ids=['target'], depends_on=['a'])]

    release = Event()

    class Paced(list):
        def __iter__(self):
            assert release.wait(10)
            for item in super().__iter__():
                sleep(.3)
                yield item

    def final(size):
        yield {'role': 'assistant', 'content': '维持'}, None
        yield {'content': '疏离。'}, None
        yield {'content': '\n```text\n' + base64.b64encode(Random(70).randbytes(size * 1024)).decode() + '\n```'}, None
        yield {}, 'stop'

    sizes = (32, 7800, 8400)
    cases = iter(item for size in sizes for item in [
        _stream_tool('read_canvas'),
        _stream_tool('delegate_canvas_tasks', tasks=tasks),
        *[([({'role': 'assistant', 'content': text}, None), ({}, 'stop')], 'chunks') for text in ('由远及近', '停在中景')],
        _stream_tool('ask_canvas_question', question='氛围如何？', options=['紧张逼近', '保持疏离']),
        (Paced(final(size)), 'chunks'),
    ])
    with workload(cases, provider_handler=provider, isolated_images=True) as (client, _, receipts, _):
        client.patch('/api/v1/llm/models/model', json={'capability_profile': {
            name: {'declaration': 'supported'} for name in ('image_inputs', 'native_streaming', 'tool_calling')
        }}).raise_for_status()
        upload = client.post(BASE + '/files/upload', files={'file': ('blue.png', _png('blue'), 'image/png')})
        file_id = upload.raise_for_status().json()['data']['id']
        pending = []
        for i, size in enumerate(sizes):
            release.clear()
            canvas = client.post(BASE + '/generation-canvases', json={'name': 'R-04'}).raise_for_status().json()['data']
            url = BASE + '/chat/sessions/canvas/' + canvas['id']
            draft = dict(canvas['document'], cards=[dict(id='target', type='model.video'),
                dict(id='notes', type='content.text', text='黄昏逆光' * 1400)])
            context = dict(revision=0, draft=draft, scope='canvas')
            body = dict(attachment_file_ids=[file_id], request_id='large', text='设计分镜并安排镜头', context=context, stream_reply=True)
            receipt = client.post(url + '/turns', json=body).raise_for_status().json()
            _wait(lambda: any('question' in e['type'] for e in _events(client, url)))
            question = _history(client, url)['pending_question']
            assert len(receipts) == i * 6 + 5
            answer = dict(question_id=question['id'], answer='保持疏离')
            endpoint = url + '/turns/large/answer'
            accepted = client.post(endpoint, json=answer).raise_for_status().json()
            _wait(lambda: len(receipts) == i * 6 + 6)
            try:
                assert client.post(url + '/turns', json=body).json() == receipt
                assert client.post(endpoint, json=answer).json() == accepted
                active = _history(client, url)
                assert not active['pending_question']
                assert file_id in str(active['pending_progress']['attachments'])
                assert len(receipts) == i * 6 + 6
            finally:
                release.set()
            assert '保持疏离' in str(receipts[-1]['request']['messages'][-1])
            assert '黄昏逆光' in str(receipts[-5]['request']['messages'][-1])
            _wait(lambda: _events(client, url)[-1]['type'] in ('turn.completed', 'turn.interrupted'))
            pending.append((size, url, body, receipt, endpoint, answer, accepted))
            print(size, _events(client, url)[-1]['type'], len(receipts), flush=True)
        for size, url, body, receipt, endpoint, answer, accepted in pending:
            assert client.post(url + '/turns', json=body).json() == receipt
            assert client.post(endpoint, json=answer).json() == accepted
            state = _history(client, url)
            assert not state['pending_question']
            if size == 8400:
                saved = state['pending_progress']
                print(saved['reply'][-110:])
                assert '检查点容量' in saved['reply'][-200:]
                assert not state['turns']
                assert '保留上一个执行图检查点' in saved['reply']
            else:
                saved, = state['turns']
                assert saved['question_answers'] == [answer]
            assert file_id in str(saved['attachments'])
            assert '维持疏离。' in saved['reply']
            assert [t['id'] for t in saved['subtasks']] == ['a', 'b']
            events = _events(client, url)
            modes = [e['payload']['mode'] for e in events if e['type'] == 'message.updated']
            assert 'replace' in modes and 'append' in modes, modes
            assert sum(e['type'] == 'tool.completed' for e in events) == 3
            assert len(receipts) == 18
