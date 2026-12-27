"""R-05。只中断租约及事务提交，不写入任何业务结果。"""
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
from tests.agent_validation.lab_reply import _events
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload

BASE = '/api/v1/studio'


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_receipts():
    cards, groups = [], []
    for key in ('a', 'b'):
        cards.append(dict(id=key, type='model.video', prompt=dict(segments=[dict(id='first', kind='text', text='快速推近')])))
        edit = dict(card_id=key, target=dict(kind='video_prompt_segment', segment_id='first'), text='缓慢推近' + key)
        groups.append(dict(title='字段' + key, changes=[dict(kind='edit_field', change=edit)]))
    cards.append(dict(id='m', type='model.text', model_id='model',
                      prompt=dict(segments=[dict(id='body', kind='text', text='Frozen prompt')])))
    cases = iter([_tool('read_canvas'), _tool('preview_canvas_changes', groups=groups), ('准备了修改建议', 'stop'),
                  _tool('read_canvas'), ('已收到指令', 'stop'),
                  ('第一版', 'stop'), ('第二版', 'stop')])
    with workload(cases, mysql=True, provider_handler=provider) as (_, _, receipts, _), TemporaryDirectory() as root:
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        module = lab_mysql_isolation.__name__
        (Path(root) / 'member').write_text('alice')

        def restart():
            return _windows(Path(root), application=module, worker_module=module)

        def read(client):
            return client.get(path).raise_for_status().json()['data']

        def command(current, name, text, ids):
            context = dict(revision=current['revision'], draft=current['document'], scope='selection', card_ids=ids)
            return dict(request_id=name, text=text, context=context)

        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
            }),))
            with restart() as client:
                canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-69'}).raise_for_status().json()['data']
                path = BASE + '/generation-canvases/' + canvas['id']
                url = BASE + '/chat/sessions/canvas/' + canvas['id']
                save = dict(request_id='initial', expected_revision=0, document=dict(canvas['document'], cards=cards))
                client.put(path, json=save).raise_for_status()
                body = command(read(client), 'edit', '把这两张卡的推近放慢', ['a', 'b'])
                cursor.execute("""CREATE TRIGGER lost AFTER INSERT ON canvas_assistant_events
                    FOR EACH ROW BEGIN
                    IF NEW.kind='tool.completed' AND JSON_UNQUOTE(JSON_EXTRACT(NEW.payload,'$.id'))='preview_canvas_changes' THEN
                        UPDATE canvas_assistant_sessions SET pending_token='lost', pending_until=UTC_TIMESTAMP()
                        WHERE canvas_id=NEW.canvas_id;
                    END IF;
                    END""")
                receipt = client.post(url + '/turns', json=body).raise_for_status().json()
                _wait(lambda: cursor.execute("SELECT 1 FROM canvas_assistant_sessions WHERE pending_token='lost'"))
                assert len(receipts) == 2 and not _history(client, url)['turns']
            cursor.execute('DROP TRIGGER lost')
            with restart() as client:
                assert client.post(url + '/turns', json=body).json() == receipt
                _wait(lambda: _history(client, url)['turns'])
                turn, = _history(client, url)['turns']
                assert len(turn['proposal']['groups']) == 2 and len(receipts) == 3
                cursor.execute("""CREATE TRIGGER lost BEFORE UPDATE ON generation_canvases
                    FOR EACH ROW BEGIN
                    IF NEW.revision > 2 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='second write paused'; END IF;
                    END""")
                endpoint = url + '/proposals/edit'
                choice = dict(action='approve', expected_revision=1, decision_id='approve-two',
                              group_ids=[g['id'] for g in turn['proposal']['groups']])
                response = client.post(endpoint, json=choice)
                print('interrupted', response.status_code, read(client)['revision'], flush=True)
                assert response.status_code == 500, response.text
                assert read(client)['revision'] == 2
                partial = _history(client, url)['turns'][0]
                pending, done = partial['approval_audit']
                assert pending['decision_id'] == done['decision_id']
                assert pending['group_ids'] == ['2'] and pending['outcome'] == 'approved'
                assert done['group_ids'] == ['1'] and done['outcome'] == 'applied'
                print('decision', done['decision_id'], flush=True)
                assert len(receipts) == 3
            cursor.execute('DROP TRIGGER lost')
            with restart() as client:
                _wait(lambda: read(client)['revision'] == 3)
                replay = client.post(endpoint, json=choice).raise_for_status().json()['data']
                assert replay['receipt']
                current = read(client)
                assert current['revision'] == 3 and len(receipts) == 3
                assert [c['prompt']['segments'][0]['text'] for c in current['document']['cards'][:2]] == ['缓慢推近a', '缓慢推近b']
                audit = _history(client, url)['turns'][0]['approval_audit']
                assert audit == [done, dict(pending, outcome='applied')]
                generate = command(current, 'versions', '请按当前配置生成两版', ['m'])
                cursor.execute("""CREATE TRIGGER lost BEFORE INSERT ON canvas_assistant_events
                    FOR EACH ROW BEGIN
                    IF NEW.kind IN ('generation.updated','execution.succeeded') THEN
                        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='publication paused';
                    END IF;
                    END""")
                accepted = client.post(url + '/turns', json=generate).raise_for_status().json()

                def runs(client):
                    return client.get(path + '/runtime').raise_for_status().json()['data']['runs']

                def first_finished():
                    published = runs(client)
                    if not published:
                        return False
                    node = published[0]['nodes'][0]
                    assert node['status'] not in ('failed', 'cancelled'), (node, receipts[-1]['request'].get('stream'))
                    return node['status'] == 'succeeded'

                _wait(first_finished)
                first, = runs(client)
                print('accepted', first['id'], len(receipts), flush=True)
                assert not [e for e in _events(client, url) if e.get('subject') == 'generation']
                assert len(receipts) == 6 and receipts[-1]['request']['messages'][-1]['content'] == 'Frozen prompt'
                assert _history(client, url)['turns'][-1]['generation']['versions'][0]['run_id'] == first['id']
            cursor.execute('DROP TRIGGER lost')
            with restart() as client:
                assert client.post(url + '/turns', json=generate).json() == accepted
                # 只定位事务提交时刻。关闭事件响应，不读取正文或保存新游标。
                _wait(lambda: cursor.execute(
                    "SELECT 1 FROM canvas_assistant_events WHERE canvas_id=%s AND source_id='versions' "
                    "AND kind='execution.succeeded'", (canvas['id'],)))
                with client.stream('GET', url + '/events', params={'follow': False}) as lost:
                    lost.raise_for_status()
                original, second = runs(client)
                assert original == first
                print('published', second['id'], len(receipts), flush=True)
            with restart() as client:
                assert client.post(url + '/turns', json=generate).json() == accepted
                assert client.post(endpoint, json=choice).json()['data']['receipt'] == replay['receipt']
                assert runs(client) == [first, second]
                edit_turn, generation = _history(client, url)['turns']
                assert [g['state'] for g in edit_turn['proposal']['groups']] == ['applied', 'applied']
                assert [v['run_id'] for v in generation['generation']['versions']] == [first['id'], second['id']]
                assert generation['generation']['state'] == 'completed'
                events = _events(client, url)
                assert sum(e['type'] == 'execution.succeeded' and e['subject'] == 'generation' for e in events) == 1
                assert [e['payload']['tool_call_id'] for e in events if e['type'] == 'tool.completed'] == [
                    'read_canvas', 'preview_canvas_changes', 'read_canvas']
                feedback = receipts[2]['request']['messages'][-1]
                assert feedback['tool_call_id'] == 'preview_canvas_changes' and '缓慢推近a' in feedback['content']
                assert sum(e['type'] == 'approval.decided' and e['subject'] == 'edit' for e in events) == 1
                assert [e['group_ids'] for e in events if e['type'] == 'execution.succeeded'
                        and e['subject'] == 'edit'] == [['1'], ['2']]
                assert edit_turn['approval_audit'] == audit
                assert len(receipts) == 7 and receipts[-1]['request']['messages'][-1]['content'] == 'Frozen prompt'
                assert first['nodes'][0]['task_id'] != second['nodes'][0]['task_id']
                for run in (first, second):
                    task_id = run['nodes'][0]['task_id']
                    result = client.get(f'/api/v1/film/tasks/{task_id}/result').raise_for_status().json()['data']
                    assert result['operation_source'] == 'assistant'
                    print('task', task_id, flush=True)
