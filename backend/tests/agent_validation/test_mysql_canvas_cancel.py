"""M-05。第二版实收后取消，首尾版与操作计量独立重读。"""
from functools import partial
from threading import Event
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pymysql
import pytest

from tests.agent_validation import lab_mysql_isolation
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _tool, _windows
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload

BASE = '/api/v1/studio'


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
@pytest.mark.parametrize("stream", [True, False])
def test_cancel_middle_version(stream):
    entered, release = Event(), Event()

    def delayed(_request):
        entered.set()
        assert release.wait(15)
        return output("迟到正文")

    def output(text):
        return [(dict(content=text), "stop")] if stream else text

    mode = "chunks" if stream else "stop"

    cases = iter([_tool("read_canvas"), ("已提交", "stop"), (output("首版"), mode),
                  (delayed, mode), (output("末版"), mode)])
    handler = partial(provider, usage=dict(prompt_tokens=20, completion_tokens=5))
    with workload(cases, mysql=True, provider_handler=handler) as (_, _, receipts, _), TemporaryDirectory() as root:
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        module = lab_mysql_isolation.__name__
        (Path(root) / 'member').write_text('alice')
        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': "supported" if stream else "unsupported"},
                'tool_calling': {'declaration': 'supported'},
            }),))
        with _windows(Path(root), application=module, worker_module=module) as client:
            verify(client, receipts, target, entered, release, stream)


def verify(client, receipts, target, entered, release, stream):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e7-74'}).raise_for_status().json()['data']
    path = BASE + '/generation-canvases/' + canvas['id']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    card = dict(id='m', type='model.text', model_id='model',
                prompt=dict(segments=[dict(id='body', kind='text', text='Frozen prompt')]))
    save = dict(request_id='initial', expected_revision=0, document=dict(canvas['document'], cards=[card]))
    client.put(path, json=save).raise_for_status()
    current = client.get(path).raise_for_status().json()['data']
    context = dict(revision=current['revision'], draft=current['document'], scope='selection', card_ids=['m'])
    command = dict(request_id='versions', text='请按当前配置生成三版', context=context)
    accepted = client.post(url + '/turns', json=command).raise_for_status().json()

    def runs():
        return client.get(path + '/runtime').raise_for_status().json()['data']['runs']

    def result(key):
        return client.get(f'/api/v1/film/tasks/{key}/result').raise_for_status().json()['data']

    _wait(lambda: runs() and runs()[0]['nodes'][0]['status'] == 'succeeded')
    first = runs()[0]
    try:
        assert entered.wait(10)
        pending = runs()[1]
        assert len(receipts) == 4
        client.post(path + '/runs/' + pending['id'] + '/cancel').raise_for_status()
    finally:
        release.set()
    _wait(lambda: len(runs()) == 3 and runs()[-1]['nodes'][0]['status'] == 'succeeded')
    snapshot = runs()
    assert snapshot[0] == first
    ids = [run['nodes'][0]['task_id'] for run in snapshot]
    frozen = list(map(result, ids))
    assert [t['status'] for t in frozen] == ['succeeded', 'cancelled', 'succeeded']
    history = _history(client, url)
    assert '迟到正文' not in str((history, frozen, snapshot))
    with pymysql.connect(**target.translate_connect_args(username='user')) as db, db.cursor() as cursor:
        def progress(key):
            cursor.execute('SELECT execution_progress FROM tasks WHERE id=%s', key)
            return json.loads(cursor.fetchone()[0])
        op = progress(ids[0])['layers']['operation']
        call, = progress(ids[1])['calls'].values()
        print(ids, op, call['status'], call['reserved'], call['settled'])
        if stream:
            assert op["settled"]["requests"] == 2 and op["reserved"]["requests"] == 1
            assert call["status"] == "reserved"
        else:
            assert op["settled"] == dict(requests=3, input=60, output=15)
            assert call["status"] == "late" and call["settled"] == dict(requests=1, input=20, output=5)
            assert not any(op["reserved"].values())
    assert client.post(url + '/turns', json=command).json() == accepted
    assert runs() == snapshot and list(map(result, ids)) == frozen
    assert len(receipts) == 5
