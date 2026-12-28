"""M-07。两进程经同一画布接口保存，独立连接核实锁重叠并中断未提交事务。"""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pymysql
import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _application as application, _png, _tool, _windows
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload


def _application():
    from sqlalchemy import event
    from sqlalchemy.engine import Engine

    root = Path.home()
    writes = 0

    def pause(connection):
        identity = connection.exec_driver_sql('SELECT CONNECTION_ID()').scalar_one()
        (root / 'id').write_text(str(identity))
        _wait(lambda: not (root / 'gate').exists())

    @event.listens_for(Engine, 'after_cursor_execute')
    def observe(connection, cursor, statement, parameters, context, many):
        nonlocal writes
        if not (root / 'gate').exists():
            writes = 0
            return
        gate = (root / 'gate').read_text()
        if statement.startswith('UPDATE generation_canvases SET') and 'document' in statement:
            writes += 1
            if gate == 'manual' or (writes == 2 and gate == 'write'):
                pause(connection)
        if writes == 2 and statement.startswith('INSERT INTO canvas_edit_approval_executions'):
            if gate == 'receipt':
                pause(connection)
            elif gate == 'commit':
                connection.info['interrupt_commit'] = True

    @event.listens_for(Engine, 'commit')
    def committing(connection):
        if connection.info.pop('interrupt_commit', False):
            pause(connection)

    return application()


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_group_recovery():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=provider) as (api, _, receipts, _):
        api.patch('/api/v1/llm/models/model', json={'capability_profile': {
            'tool_calling': {'declaration': 'supported'}}}).raise_for_status()
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with TemporaryDirectory() as folder, pymysql.connect(
                **target.translate_connect_args(username='user'), autocommit=True) as db:
            root = Path(folder)
            # 即时执行也走逐组事务，此处暂不启动后台补领，以便重读提交断点。
            with _windows(root, application=__name__, worker_module=None) as other, db.cursor() as cursor:
                for gate in ('write', 'receipt', 'commit', 'manual', 'lost'):
                    _case(api, other, cursor, root, gate, cases, receipts)

            with _windows(root, application=__name__, worker_module=None) as other, db.cursor() as cursor:
                editor = root / 'editor'
                editor.mkdir()
                (editor / 'media').symlink_to(root / 'media', target_is_directory=True)
                with _windows(editor, application=__name__, worker_module=None) as window:
                    for gate in ('write', 'receipt', 'commit'):
                        for reverse in (False, True):
                            _case(window, other, cursor, root, gate, cases, receipts, reverse=reverse)


def _case(api, other, cursor, root, gate, cases, receipts, *, reverse=None):
    start = len(receipts)
    base = '/api/v1/studio'
    canvas = api.post(base + '/generation-canvases', json={'name': gate}).raise_for_status().json()['data']
    path = base + '/generation-canvases/' + canvas['id']
    session = base + '/chat/sessions/canvas/' + canvas['id']
    approve = session + '/proposals/edit'

    def read():
        return api.get(path).raise_for_status().json()['data']

    def turns():
        response = api.get(session + '/snapshot')
        return [] if response.status_code == 409 else response.raise_for_status().json()['data']['history']['turns']

    def change(key):
        return dict(kind='edit_field', change=dict(card_id=key, target=dict(kind='card_text'), text='新版' + key))

    cards = [dict(id=k, type='content.text', text='底稿' + k) for k in 'abc']
    if reverse is not None:
        sources = []
        for color in ('red', 'blue'):
            upload = api.post(base + '/files/upload', files={'file': (color + '.png', _png(color), 'image/png')})
            file_id = upload.raise_for_status().json()['data']['id']
            sources.append(dict(card_id=color, file_id=file_id))
            cards.append(dict(id=color, type='content.image', file_id=file_id))
        cards.append(dict(id='shot', type='direction.shot', production_positions=[
            dict(position_id='start', purpose='start_frame', external_sources=sources,
                 selection=dict(sources[0], modality='image'))]))
    api.put(path, json=dict(request_id='seed', expected_revision=canvas['revision'],
                            document=dict(canvas['document'], cards=cards))).raise_for_status()
    saved = read()
    revision = saved['revision']
    groups = [dict(title='独立', changes=[change('a')]), dict(title='关联', changes=[change('b'), change('c')])]
    cases.extend([_tool('read_canvas'), _tool('preview_canvas_changes', groups=groups), ('已准备', 'stop')])
    command = dict(request_id='edit', text='按组改写三张卡', context=dict(
        draft=saved['document'], revision=revision, scope='canvas'))
    assert api.post(session + '/turns', json=command).status_code == 202
    _wait(turns)
    turn, = turns()
    assert [len(g['edits']) for g in turn['proposal']['groups']] == [1, 2]
    choice = dict(decision_id='both', action='approve', expected_revision=revision, group_ids=['1', '2'])
    if reverse is not None:
        _switch(api, other, cursor, root, gate, reverse, saved, read, path, approve, choice, sources)
    elif gate == 'lost':
        with other.stream('POST', approve, json=choice) as response:
            assert response.status_code == 200
    else:
        manual = gate == 'manual'
        (root / 'id').unlink(missing_ok=True)
        (root / 'gate').write_text(gate)
        with ThreadPoolExecutor(2) as pool:
            try:
                first = pool.submit(other.put if manual else other.post, path if manual else approve,
                                    json=_manual(saved) if manual else choice, timeout=15)
                _wait(lambda: (root / 'id').exists() and (root / 'id').stat().st_size)
                identity = int((root / 'id').read_text())
                current = read()
                assert current['revision'] == revision + int(not manual)
                second = pool.submit(api.post if manual else api.put, approve if manual else path,
                                     json=choice if manual else _manual(current), timeout=15)

                def blocked():
                    cursor.execute('SELECT COUNT(*) FROM performance_schema.data_lock_waits w '
                                   'JOIN performance_schema.threads t ON t.thread_id=w.blocking_thread_id '
                                   'WHERE t.processlist_id=%s', identity)
                    return cursor.fetchone()[0]

                _wait(blocked)
                assert not first.done() and not second.done()
                if not manual:
                    cursor.execute('KILL CONNECTION %s', identity)
            finally:
                (root / 'gate').unlink()
            assert first.result().status_code == (200 if manual else 500)
            second.result().raise_for_status()
    before = read()
    audit = turns()[0]['approval_audit']
    initial = 'applied' if gate == 'lost' else 'conflict' if gate == 'manual' else 'approved'
    assert sorted((row['group_ids'], row['outcome']) for row in audit) == [(['1'], 'applied'), (['2'], initial)]
    assert len({row['decision_id'] for row in audit}) == 1
    decision = audit[0]['decision_id']
    result = api.post(approve, json=choice).raise_for_status().json()['data']
    after = read()
    if reverse is not None:
        _verify_switch(other, path, approve, choice, sources, before, after, result, decision, revision)
    else:
        assert before['document'] == after['document']
        assert result['receipt'] == dict(request_id=decision, canvas_id=canvas['id'],
                                         revision=revision + (1 if initial == 'approved' else 2))
        if gate != 'lost':
            conflict, = result['conflicts']
            assert conflict == dict(group_id='2', card_id='b', target=dict(kind='card_text'), current='手改',
                                    original='底稿b', suggested='新版b')
        assert after['revision'] == before['revision'] == revision + 2
        assert [c['text'] for c in after['document']['cards']] == [
            '新版a', '新版b' if gate == 'lost' else '手改', '新版c' if gate == 'lost' else '底稿c']
        assert other.post(approve, json=choice).raise_for_status().json()['data']['receipt'] == result['receipt']
        assert read()['revision'] == after['revision']
    final, = turns()
    outcomes = sorted((row['group_ids'], row['outcome']) for row in final['approval_audit'])
    assert outcomes == [(['1'], 'applied'), (['2'], 'applied' if reverse is not None or gate == 'lost' else 'conflict')]
    assert {row['decision_id'] for row in final['approval_audit']} == {decision}
    assert final['operation']['reserved_requests'] == 0
    assert final['operation']['settled_requests'] == len(receipts) - start == 3
    print(gate, reverse, canvas['id'], decision[:8], initial, outcomes, result['receipt']['revision'])


def _manual(current):
    document = deepcopy(current['document'])
    document['cards'][1]['text'] = '手改'
    return dict(request_id='manual', expected_revision=current['revision'], document=document)


def _switch(api, other, cursor, root, gate, reverse, saved, read, path, approve, choice, sources):
    editor = root / 'editor'

    def arm(folder, mode):
        (folder / 'id').unlink(missing_ok=True)
        (folder / 'gate').write_text(mode)

    def paused(folder):
        marker = folder / 'id'
        _wait(lambda: marker.exists() and marker.stat().st_size)
        return int(marker.read_text())

    def switch():
        current = read()
        doc = current['document']
        position = doc['cards'][-1]['production_positions'][0]
        assert position['selection'] == dict(sources[0], modality='image')
        position['selection'] = dict(sources[1], modality='image')
        return api.put(path, json=dict(request_id='pick', expected_revision=current['revision'], document=doc),
                       timeout=20)

    def blocked():
        cursor.execute('SELECT COUNT(*) FROM performance_schema.data_lock_waits w '
                       'JOIN performance_schema.threads t ON t.thread_id=w.blocking_thread_id '
                       'WHERE t.processlist_id=%s', blocker)
        return cursor.fetchone()[0]

    with ThreadPoolExecutor(2) as pool:
        arm(root, gate)
        try:
            if reverse:
                arm(editor, 'manual')
                pick = pool.submit(switch)
                blocker = paused(editor)
            approval = pool.submit(other.post, approve, json=choice, timeout=20)
            if not reverse:
                blocker = paused(root)
                pick = pool.submit(switch)
            _wait(blocked)
            assert not approval.done() and not pick.done()
            if reverse:
                (editor / 'gate').unlink()
                pick.result().raise_for_status()
            cursor.execute('KILL CONNECTION %s', paused(root))
        finally:
            for folder in (editor, root):
                (folder / 'gate').unlink(missing_ok=True)
        assert approval.result().status_code == 500
        assert pick.result().raise_for_status().json()['data']['revision'] == saved['revision'] + (1 if reverse else 2)


def _verify_switch(other, path, approve, choice, sources, before, after, result, decision, revision):
    assert before['revision'] == revision + 2
    assert after['revision'] == revision + 3
    assert result['receipt'] == dict(request_id=decision, canvas_id=after['id'], revision=revision + 3)
    assert other.post(approve, json=choice).raise_for_status().json()['data']['receipt'] == result['receipt']
    reopened = other.get(path).raise_for_status().json()['data']
    assert reopened['revision'] == after['revision'] and reopened['document'] == after['document']
    for state, texts in [(before, ['新版a', '底稿b', '底稿c']), (after, ['新版a', '新版b', '新版c'])]:
        cards = state['document']['cards']
        assert [card['text'] for card in cards[:3]] == texts
        assert cards[-1]['production_positions'][0]['selection'] == dict(sources[1], modality='image')
    for source in sources:
        url = '/api/v1/studio/files/' + source['file_id'] + '/download'
        assert other.get(url).raise_for_status().content == _png(source['card_id'])
    print('files', sources)
