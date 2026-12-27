"""S02a lost receipt, conflict and explicit second version on one conversation."""
from time import monotonic, sleep

import pytest

from tests.agent_validation.lab_stream import _weather
from tests.simplification_baseline import workload


def test_canvas_versions():
    with workload(None, provider_handler=_weather, isolated_images=True) as (client, _, requests, _):
        base = '/api/v1/studio'
        canvas = client.post(base + '/generation-canvases', json={'name': 's02e6-05'}).raise_for_status().json()['data']
        url = base + '/chat/sessions/canvas/' + canvas['id']

        def completed(count):
            start = monotonic()
            while monotonic() - start < 10:
                history = client.get(url + '/snapshot').raise_for_status().json()['data']['history']
                if len(history['turns']) == count:
                    return history
                sleep(.02)
            pytest.fail('Turn did not complete')

        first = {'request_id': 'original', 'text': '给我建议', 'stream_reply': True}
        client.post(url + '/turns', json=first).raise_for_status()
        history = completed(1)
        same = dict(first, text=' 给我建议 ', attachment_file_ids=[])
        assert client.post(url + '/turns', json=same).status_code == 202
        another = dict(first, text='请明确另做一版建议')
        assert client.post(url + '/turns', json=another).status_code == 409
        assert completed(1) == history
        assert len(requests) == 1
        assert client.post(url + '/turns', json=dict(another, request_id='another')).status_code == 202
        turns = completed(2)['turns']
        assert turns[0] == history['turns'][0]
        assert [(item['request_id'], item['text'], item['reply']) for item in turns] == [
            ('original', '给我建议', 'rainfall'), ('another', '请明确另做一版建议', 'rainfall')]
        assert len(requests) == 2
        assert '请明确另做一版建议' in str(requests[1]['messages'])
