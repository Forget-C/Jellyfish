"""Replay S02e.6 R-03, observe checkpoints, then approve and restart once more."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

import pymysql

from tests.agent_validation import lab_mysql_answers
from tests.agent_validation.lab_background import _history
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url


def test_graph_recovery(monkeypatch):
    target = isolated_mysql_url(os.environ[TARGET_ENV])
    popen = subprocess.Popen

    def launch(args, **kwargs):
        if args[0] == sys.executable and kwargs.get('env'):
            env = kwargs['env']
            env['PYTHONPATH'] = str(Path.cwd())
            check = ('import app, os, pathlib; p = pathlib.Path(app.__file__).resolve(); print(p); '
                     'assert p.parent == pathlib.Path(os.environ["PYTHONPATH"]).resolve() / "app"')
            assert popen([sys.executable, '-c', check], cwd=kwargs['cwd'], env=env).wait() == 0
        return popen(args, **kwargs)

    monkeypatch.setattr(subprocess, 'Popen', launch)
    windows = lab_mysql_answers._windows
    stages = iter(['read', 'specialist', 'delegate', 'preview', 'question', 'answer', 'pending'])

    @contextmanager
    def observe(root, **options):
        from app.services.generation_canvas.assistant_checkpoint import CanvasGraphSnapshot

        stage = next(stages)
        with windows(root, **options) as client:
            yield client
            with pymysql.connect(**target.translate_connect_args(username='user')) as db, db.cursor() as cursor:
                cursor.execute('SELECT canvas_id,pending_checkpoint,pending_request FROM canvas_assistant_sessions')
                (canvas, snapshot, request), = cursor.fetchall()
                if stage in ('answer', 'pending'):
                    assert not snapshot
                else:
                    graph = CanvasGraphSnapshot('graph', snapshot)
                    point = graph.get_tuple(graph.config)
                    progress = json.loads(request)['execution_progress']
                    print(stage, point.metadata, list(progress), len(progress['calls']), flush=True)
            if stage != 'pending':
                return
            url = '/api/v1/studio/chat/sessions/canvas/' + canvas
            path = '/api/v1/studio/generation-canvases/' + canvas
            decision = dict(expected_revision=1, group_ids=['1'], action='approve', decision_id='approve-once')
            endpoint = url + '/proposals/graph'
            assert client.get(path).raise_for_status().json()['data']['revision'] == 1
            applied = client.post(endpoint, json=decision).raise_for_status().json()['data']['receipt']
            assert applied['revision'] == 2
        with windows(root, **options) as client:
            turn, = _history(client, url)['turns']
            audit, = turn['approval_audit']
            assert audit['outcome'] == 'applied'
            assert client.post(endpoint, json=decision).raise_for_status().json()['data']['receipt'] == applied
            current = client.get(path).raise_for_status().json()['data']
            assert current['revision'] == 2
            assert current['document']['cards'][0]['prompt']['segments'][0]['text'] == '缓慢推近'
            assert _history(client, url)['turns'] == [turn]
            print(canvas, turn['request_id'], audit['outcome'], current['revision'])

    monkeypatch.setattr(lab_mysql_answers, '_windows', observe)
    original = Path(__file__).resolve().parents[2] / 'agent-execution-canvas-assistant/evidence/s02e6_mysql_graph.py'
    runpy.run_path(str(original))['test_graph_restart']()
