"""R-03。逐步重启 API 和 Worker，核对同一轮次的原回执与工具反馈。"""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from time import sleep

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
def test_graph_restart():
    edit = dict(card_id='target', target=dict(kind='video_prompt_segment', segment_id='first'), text='缓慢推近')
    group = dict(title='字段', changes=[dict(kind='edit_field', change=edit)])
    task = dict(id='a', role='storyboard-design', task='安排镜头', card_ids=['target'])
    release = Event()

    def held_read(_):
        assert release.wait(10)
        sleep(2.1)
        return _tool('read_canvas')[0]

    cases = iter([(held_read, 'tool_calls'), _tool('delegate_canvas_tasks', tasks=[task]), ('由远及近', 'stop'),
                  _tool('preview_canvas_changes', groups=[group]),
                  _tool('ask_canvas_question', question='氛围如何？', options=['紧张逼近', '保持疏离']),
                  ('准备了修改建议', 'stop')])
    with workload(cases, mysql=True, provider_handler=provider) as (_, _, receipts, _), TemporaryDirectory() as root:
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        module = lab_mysql_isolation.__name__
        (Path(root) / 'member').write_text('alice')

        def restart():
            return _windows(Path(root), application=module, worker_module=module)

        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
            }),))
            used = 1
            for name, count in [('read_canvas', 1), ('specialist_received', 3), ('delegate_canvas_tasks', 3), ('preview_canvas_changes', 4)]:
                with restart() as client:
                    if count == 1:
                        canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-66'}).raise_for_status().json()['data']
                        path = BASE + '/generation-canvases/' + canvas['id']
                        url = BASE + '/chat/sessions/canvas/' + canvas['id']
                        card = dict(id='target', type='model.video', prompt=dict(segments=[dict(id='first', kind='text', text='快速推近')]))
                        draft = dict(canvas['document'], cards=[card])
                        save = dict(request_id='initial', expected_revision=0, document=draft)
                        revision = client.put(path, json=save).raise_for_status().json()['data']['revision']
                        context = dict(revision=revision, draft=draft, scope='selection', card_ids=['target'])
                        body = dict(request_id='graph', text='设计分镜并把这张卡的推近放慢', context=context)
                    if name == 'specialist_received':
                        cursor.execute("""CREATE TRIGGER expire_owner BEFORE UPDATE ON canvas_assistant_sessions
                            FOR EACH ROW BEGIN
                            IF JSON_LENGTH(JSON_SEARCH(NEW.pending_request, 'all', 'success', NULL,
                               '$.execution_progress.calls.*.status')) = 3 THEN
                                SET NEW.pending_token='lost', NEW.pending_until=UTC_TIMESTAMP();
                            END IF;
                            END""")
                    else:
                        cursor.execute("""CREATE TRIGGER expire_owner AFTER INSERT ON canvas_assistant_events
                            FOR EACH ROW BEGIN
                            IF NEW.kind='tool.completed' AND JSON_UNQUOTE(JSON_EXTRACT(NEW.payload,'$.id'))=%s THEN
                                UPDATE canvas_assistant_sessions SET pending_token='lost', pending_until=UTC_TIMESTAMP()
                                WHERE canvas_id=NEW.canvas_id;
                            END IF;
                            END""", (name,))
                    response = client.post(url + '/turns', json=body)
                    assert response.status_code == 202, response.text
                    if count == 1:
                        receipt = response.json()
                        _wait(lambda: len(receipts) == 1)
                        try:
                            assert client.post(url + '/turns', json=body).json() == receipt
                            assert _history(client, url)['pending_progress']['streaming']
                            assert len(receipts) == 1
                        finally:
                            release.set()
                    assert response.json() == receipt
                    _wait(lambda: cursor.execute("SELECT 1 FROM canvas_assistant_sessions WHERE pending_token='lost'"))
                    cursor.execute('DROP TRIGGER expire_owner')
                    progress = _history(client, url)['pending_progress']
                    budget = progress['execution_budget']
                    print(name, len(receipts), budget, flush=True)
                    assert budget['limit_seconds'] == 300 and used <= budget['used_seconds'] < 300
                    used = budget['used_seconds']
                    assert budget['remaining_seconds'] == 300 - used
                    assert progress['revision'] == revision and progress['target_card_ids'] == ['target']
                    assert progress['request_id'] == 'graph' and not progress['streaming']
                    assert [r['card_id'] for r in progress['read_cards']] == ['target']
                    if count >= 3 and name != 'specialist_received':
                        task_record, = progress['subtasks']
                        assert task_record['id'] == 'a' and task_record['result'] == '由远及近'
                    assert len(receipts) == count
        with restart() as client:
            assert client.post(url + '/turns', json=body).json() == receipt
            _wait(lambda: _history(client, url)['pending_question'])
            question = _history(client, url)['pending_question']
            paused = _history(client, url)['pending_progress']['execution_budget']
            assert not paused['running'] and used <= paused['used_seconds']
            assert len(receipts) == 5
        with restart() as client:
            assert client.post(url + '/turns', json=body).json() == receipt
            state = _history(client, url)
            assert state['pending_question'] == question and not state['turns']
            assert state['pending_progress']['execution_budget'] == paused
            assert len(receipts) == 5
            answer = dict(question_id=question['id'], answer='保持疏离')
            endpoint = url + '/turns/graph/answer'
            accepted = client.post(endpoint, json=answer).raise_for_status().json()
            _wait(lambda: _history(client, url)['turns'])
            turn, = _history(client, url)['turns']
            assert turn['question_answers'] == [answer]
            assert len(receipts) == 6
            assert turn['request_id'] == 'graph' and turn['proposal']['state'] == 'pending'
            suggestion, = turn['proposal']['groups']
            assert suggestion['id'] == '1' and suggestion['review_cards'] == ['target']
            assert turn['proposal']['before'] == '快速推近' and turn['proposal']['after'] == '缓慢推近'
            events = _events(client, url)
            completed = [e['payload']['tool_call_id'] for e in events if e['type'] == 'tool.completed']
            assert completed == ['read_canvas', 'delegate_canvas_tasks', 'preview_canvas_changes', 'ask_canvas_question']
            for kind in ('question.asked', 'turn.completed', 'proposal.created', 'canvas.cards_read'):
                assert sum(e['type'] == kind for e in events) == 1
            for index, name, content in zip((1, 3, 4, 5), completed, ('快速推近', '由远及近', '缓慢推近', '保持疏离')):
                feedback = receipts[index]['request']['messages'][-1]
                assert feedback['tool_call_id'] == name and content in feedback['content']
            assert json.loads(receipts[2]['request']['messages'][-1]['content'])['任务'] == '安排镜头'
            print(completed, paused, len(receipts))
        with restart() as client:
            assert client.post(endpoint, json=answer).json() == accepted
            history = _history(client, url)
            assert history['turns'] == [turn] and not history['pending_question']
            assert len(receipts) == 6
