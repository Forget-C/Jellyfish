"""S02a public queue, cancellation and FIFO dispatch against a held model response."""
import json
from threading import Event
from time import monotonic, sleep

import pytest

from tests.agent_validation.lab_stream import _weather
from tests.simplification_baseline import workload


@pytest.mark.parametrize('change_approval', [False, True])
def test_canvas_queue(change_approval):
    entered, release = Event(), Event()

    def held(requests, case):
        class Held(_weather(requests, case)):
            def do_POST(self):
                if not entered.is_set():
                    entered.set()
                    assert release.wait(15)
                super().do_POST()
        return Held

    with workload(None, provider_handler=held, isolated_images=True) as (client, _, requests, _):
        base = '/api/v1/studio'
        canvas = client.post(base + '/generation-canvases', json={'name': 's02e6-06'}).raise_for_status().json()['data']
        url = base + '/chat/sessions/canvas/' + canvas['id']

        def history():
            return client.get(url + '/snapshot').raise_for_status().json()['data']['history']

        def save(document, revision, request_id):
            result = client.put(base + '/generation-canvases/' + canvas['id'], json={
                'document': document, 'expected_revision': revision, 'request_id': request_id,
            }).raise_for_status()
            return result.json()['data']['revision']

        draft = dict(canvas['document'], cards=[{'id': 'focus', 'type': 'content.text', 'text': '旧目标'}])
        revision = save(draft, canvas['revision'], 'add')
        first = {'request_id': 'first', 'text': '本轮建议', 'stream_reply': True}
        other = dict(first, request_id='other', text='再提供另一种思路')
        cancel = dict(first, request_id='cancel', text='不应外发的指令')
        stale = dict(first, request_id='stale', text='只分析旧目标', context={
            'scope': 'selection', 'card_ids': ['focus'], 'draft': draft, 'revision': revision,
        })
        assert client.post(url + '/turns', json=first).status_code == 202
        try:
            assert entered.wait(5)
            assert client.post(url + '/turns', json=other).status_code == 409
            for body in (cancel, stale, other, other):
                item = client.post(url + '/queue', json=body).raise_for_status().json()['data']
                assert item['state'] == 'queued' and item['turn_id'] is None
            state = history()
            assert state['pending_request']['request_id'] == 'first' and state['pending_question'] is None
            assert [item['request_id'] for item in state['queue']] == ['cancel', 'stale', 'other']
            assert client.post(url + '/queue', json=dict(other, text='另一稿')).status_code == 409
            assert client.post(url + '/queue', json=dict(other, request_id='alias')).status_code == 409
            assert client.post(url + '/queue', json=dict(first, request_id='retry')).status_code == 409
            assert client.delete(url + '/queue/cancel').raise_for_status().json()['data']['state'] == 'removed'
            assert client.post(url + '/queue', json=cancel).raise_for_status().json()['data']['state'] == 'removed'
            if change_approval:
                client.patch(base + '/generation-canvases/' + canvas['id'] + '/assistant/approval',
                             json={'approval_mode': 'automatic'}).raise_for_status()
            save(canvas['document'], revision, 'remove')
        finally:
            release.set()
        deadline = monotonic() + 10
        while (state := history())['queue'] and monotonic() < deadline:
            sleep(.05)
        if change_approval:
            events = [json.loads(line[5:]) for line in client.get(url + '/events?follow=false').text.splitlines()
                      if line.startswith('data:')]
            assert [item['request_id'] for item in state['turns']] == ['first']
            assert sum(event['type'] == 'queue.target_changed' for event in events) == 2
            assert len(requests) == 1 and not state['queue']
            return
        assert [item['request_id'] for item in state['turns']] == ['first', 'other'] and not state['queue']
        assert stale['text'] not in str(requests)
        assert len(requests) == 2 and other['text'] in str(requests[1]) and cancel['text'] not in str(requests)
        assert client.post(url + '/turns', json=cancel).status_code == 409
        assert client.post(url + '/queue', json=other).raise_for_status().json()['data']['state'] == 'completed'
        assert client.delete(url + '/queue/other').status_code == 409
        events = [json.loads(line[5:]) for line in client.get(url + '/events?follow=false').text.splitlines()
                  if line.startswith('data:')]
        assert [event['type'] for event in events if event['type'].startswith('queue.')] == [
            'queue.added', 'queue.added', 'queue.added', 'queue.removed', 'queue.target_changed', 'queue.admitted', 'queue.completed']
