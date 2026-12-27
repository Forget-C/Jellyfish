"""Replay a free canvas turn using S02a's isolated HTTP provider and API."""
import json
import sqlite3
import subprocess
from time import monotonic, sleep

import pytest

from tests.agent_validation.lab_stream import _changes, _weather
from tests.simplification_baseline import workload


def test_canvas_stream_replay():
    with workload(None, provider_handler=_weather, isolated_images=True) as (client, database, requests, launch):
        base = '/api/v1/studio'
        canvas = client.post(base + '/generation-canvases', json={'name': 's02e6'}).raise_for_status().json()['data']
        url = base + '/chat/sessions/canvas/' + canvas['id']
        body = {'request_id': 's02e6-stream', 'text': '给我建议', 'stream_reply': True}

        def read():
            result = client.get(url + '/events', params={'follow': False}).raise_for_status()
            return [json.loads(line[6:]) for line in result.text.splitlines() if line.startswith('data: ')]

        before = _changes(database)
        start = monotonic()
        first = None
        assert client.post(url + '/turns', json=body).status_code == 202
        while monotonic() - start < 10:
            events = read()
            updates = [item['payload']['text'] for item in events if item['type'] == 'message.updated']
            if updates and first is None:
                first = monotonic() - start
            if events and events[-1]['type'] == 'turn.completed':
                break
            sleep(.02)
        else:
            pytest.fail(str([item['type'] for item in events]))
        elapsed = monotonic() - start
        changes = _changes(database) - before
        assert updates[0] == 'rain'
        assert events[-1]['payload']['text'] == 'rainfall'
        snapshot = client.get(url + '/snapshot').raise_for_status()
        assert snapshot.json()['data']['history']['turns'][-1]['reply'] == 'rainfall'
        assert client.post(url + '/turns', json=body).status_code == 202
        assert read() == events
        request, = requests
        assert request['stream'] and request['model'] == 'gpt-4o'
        rss = int(subprocess.check_output(['ps', '-o', 'rss=', '-p', str(launch.api_pid)]))
        # Measure storage separately from public assertions. Older baselines lack the column.
        with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as connection:
            columns = connection.execute("PRAGMA table_info(canvas_assistant_turns)")
            if any(row[1] == "execution_progress" for row in columns):
                print("progress bytes", connection.execute(
                    "SELECT length(CAST(execution_progress AS BLOB)) FROM canvas_assistant_turns"
                ).fetchall())
        print('S02e6', first, elapsed, changes, len(events), len(snapshot.content), rss)
