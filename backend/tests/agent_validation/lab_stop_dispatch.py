"""L-04 对照首发前与已发在途停止的实收和结算。"""
from functools import partial
from threading import Event
from time import monotonic, sleep

from tests.simplification_baseline import workload
from .controlled import provider
from .lab_compaction import payload, profile
from .lab_reply import _chat, _events, _finished


def test_stop_before_dispatch_and_after_receipt():
    entered, release = Event(), Event()

    def late(_request):
        entered.set()
        assert release.wait(10)
        return '迟到正文'

    handler = partial(provider, usage={'prompt_tokens': 27, 'completion_tokens': 4})
    with workload(iter([(late, 'stop'), ('新答复', 'stop')]), provider_handler=handler) as (
            client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        stop = url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/'
        for key in ('before', 'during'):
            body = {'request_id': key, 'text': key}
            assert client.post(url + '/turns', json=body).status_code == 202
            if key == 'during':
                assert entered.wait(8)
            assert client.post(stop + key + '/stop').is_success
            assert _events(client, url)[-1]['type'] == 'turn.stopped'
            assert len(receipts) == int(key == 'during')
        try:
            pending = payload(database, session, 'during')['_execution_progress']
            assert pending['layers']['operation']['reserved']['output'] > 0
            assert client.post(url + '/turns', json={'request_id': 'fresh', 'text': '新问题'}).status_code == 202
            assert _finished(client, url)[-1]['payload']['text'] == '新答复'
        finally:
            release.set()
        deadline = monotonic() + 8
        while monotonic() < deadline:
            state = payload(database, session, 'during')['_execution_progress']
            call, = state['calls'].values()
            if call['status'] == 'late':
                break
            sleep(.05)
        print(session, call['status'], call['settled'], call['reserved'])
        assert call['status'] == 'late'
        assert call['settled'] == {'input': 27, 'output': 4, 'requests': 1} and not call['reserved']
        history = client.get(url + '/snapshot').json()['data']['history']
        assert history['messages'][-1]['content'] == '新答复'
        assert '迟到正文' not in str((history, _events(client, url)))
        assert len(receipts) == 2
