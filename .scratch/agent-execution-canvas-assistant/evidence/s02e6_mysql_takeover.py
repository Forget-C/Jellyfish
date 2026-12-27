"""M-04。原执行者仍在运行时，原进程或另一进程领取同一轮次。"""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from functools import partial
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


def compete(client, other, db, cases, receipts, boundary, member, early):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-74'}).raise_for_status().json()['data']
    key = canvas['id']
    path = BASE + '/generation-canvases/' + key
    url = BASE + '/chat/sessions/canvas/' + key
    segment = dict(id='first', kind='text', text='快速推近')
    card = dict(id='target', type='model.video', prompt=dict(segments=[segment]))
    draft = dict(canvas['document'], cards=[card])
    save = dict(request_id='initial', expected_revision=0, document=draft)
    client.put(path, json=save).raise_for_status()
    context = dict(revision=1, draft=draft, scope='selection', card_ids=['target'])
    body = dict(request_id='graph', text='分析这张卡', context=context)
    release = Event()

    def hold(_):
        assert release.wait(20)
        if early:
            edit = dict(card_id='target', target=dict(kind='video_prompt_segment', segment_id='first'), text='旧提案')
            group = dict(title='字段', changes=[dict(kind='edit_field', change=edit)])
            return '迟到正文', _tool('preview_canvas_changes', groups=[group])[0]
        return '迟到正文', _tool('ask_canvas_question', question='旧问题', options=['旧甲', '旧乙'])[0]

    cases.append(_tool('read_canvas'))
    cases.append((hold, 'tool_calls') if boundary == 'sent' else ('原件', 'stop'))
    with db.cursor() as c, ThreadPoolExecutor(1) as pool:
        c.execute('TRUNCATE TABLE owners')
        if boundary != 'sent':
            # 结算或后续图检查点事务仍持行锁时，让第二个 API 排队。只改变过期时间。
            checkpoint = '' if boundary == 'received' else 'AND NOT (OLD.pending_checkpoint <=> NEW.pending_checkpoint)'
            c.execute("SELECT GET_LOCK('gate',0)")
            c.execute(f"""CREATE TRIGGER gate BEFORE UPDATE ON canvas_assistant_sessions
                FOR EACH ROW BEGIN
                IF JSON_CONTAINS_PATH(NEW.pending_request, 'one', '$.received') {checkpoint}
                   AND JSON_UNQUOTE(JSON_EXTRACT(NEW.pending_request,'$.received.result.choices[0].text'))='原件'
                   AND (SELECT COUNT(*) FROM owners)=1 AND OLD.pending_until > UTC_TIMESTAMP() AND OLD.pending_token=NEW.pending_token THEN
                    SET NEW.pending_until=UTC_TIMESTAMP();
                    SET @result=GET_LOCK('gate',12);
                    SET @result=RELEASE_LOCK('gate');
                END IF;
                END""")
        receipt = client.post(url + '/turns', json=body).raise_for_status().json()
        try:
            _wait(lambda: len(receipts) == 2)
            if boundary == 'sent':
                sleep(2.1)
                c.execute('UPDATE canvas_assistant_sessions SET pending_until=UTC_TIMESTAMP() WHERE canvas_id=%s', key)
                member.write_text('manager')
                try:
                    assert other.post(url + '/turns', json=body).status_code == 403
                finally:
                    member.write_text('alice')
                previous = _history(other, url)['pending_progress']['execution_budget']
                assert previous['used_seconds'] > 0
            else:
                _wait(lambda: c.execute("SELECT 1 FROM performance_schema.metadata_locks WHERE OBJECT_TYPE='USER LEVEL LOCK' AND LOCK_STATUS='PENDING'"))
            future = pool.submit(other.post, url + '/turns', json=body, timeout=16)
            if boundary != 'sent':
                _wait(lambda: c.execute('SELECT 1 FROM performance_schema.data_lock_waits'))
                c.execute("SELECT RELEASE_LOCK('gate')")
            response = future.result()
            assert response.json() == receipt, response.text
            c.execute('SELECT token FROM owners ORDER BY seq')
            owners = [row[0] for row in c.fetchall()]
            assert len(owners) == len(set(owners)) == 2, len(owners)
            if boundary == 'sent':
                _wait(lambda: _events(other, url)[-1]['type'] == 'turn.interrupted')
                budget = _history(other, url)['pending_progress']['execution_budget']
                assert budget['used_seconds'] >= previous['used_seconds']
                assert budget['remaining_seconds'] == 300 - budget['used_seconds']
                if early:
                    release.set()
                    _wait(lambda: c.execute(
                        "SELECT 1 FROM canvas_assistant_sessions WHERE canvas_id=%s "
                        "AND JSON_SEARCH(pending_request,'one','late',NULL,'$.execution_progress.calls.*.status') IS NOT NULL",
                        key))
                other.post(url + '/turns/graph/stop/snapshot').raise_for_status()
                segment.update(text='人工保留')
                other.put(path, json=dict(save, request_id='edit', expected_revision=1)).raise_for_status()
                cases.extend([_tool('ask_canvas_question', question='氛围？', options=['紧张', '疏离']), ('新答', 'stop')])
                other.post(url + '/turns', json=dict(request_id='next', text='确定氛围')).raise_for_status()
                _wait(lambda: _history(other, url)['pending_question'])
                answer = dict(question_id=_history(other, url)['pending_question']['id'], answer='疏离')
                other.post(url + '/turns/next/answer', json=answer).raise_for_status()
                _wait(lambda: len(_history(other, url)['turns']) == 2)
                assert _history(other, url)['turns'][0]['operation']['reserved_requests'] == int(not early)
            else:
                c.execute('DROP TRIGGER gate')
        finally:
            release.set()
            c.execute("SELECT RELEASE_LOCK('gate')")
        _wait(lambda: (turns := _history(other, url)['turns']) and turns[0]['operation']['settled_requests'] == 2)
        for window in (client, other):
            history = _history(window, url)
            turn, *later = history['turns']
            assert not history['pending_question'] and not turn['proposal']
            assert turn['operation']['reserved_requests'] == 0
            assert turn['operation']['remaining_requests'] == 142
            events = [e['type'] for e in _events(window, url)]
            assert events.count('turn.completed') == len(history['turns'])
            assert turn['stopped'] == (boundary == 'sent') and events.count('question.asked') == int(boundary == 'sent')
            if boundary == 'sent':
                assert later[0]['reply'] == '新答' and later[0]['question_answers'] == [answer]
                assert '人工保留' in window.get(path).raise_for_status().text
                assert 'proposal.created' not in events
                started = [e['payload']['tool_call_id'] for e in _events(window, url) if e['type'] == 'tool.started']
                assert started == ['read_canvas', 'ask_canvas_question', 'ask_canvas_question']
                for stale in ('旧问题', '迟到正文', '旧提案'):
                    assert stale not in str(history) and stale not in str(_events(window, url))
                    assert all(stale not in str(item['request']) for item in receipts)
                assert '疏离' in str(receipts[-1]['request'])
                assert not c.execute('SELECT 1 FROM tasks')
            else:
                assert turn['reply'] == '原件' and not later
        assert len(receipts) == (4 if boundary == 'sent' else 2)
        c.execute("SELECT execution_progress FROM canvas_assistant_turns WHERE canvas_id=%s AND request_id='graph'", key)
        state = json.loads(c.fetchone()[0])
        models = [state['calls'][k] for k in state['requests']]
        assert len(models) == 2
        assert all(call['ref']['owner'] == owners[0] for call in models)
        totals = [call['settled'] for call in models]
        assert totals == [{'requests': 1, 'input': 31, 'output': 9}] * 2
        assert sum(call['status'] == 'late' for call in models) == int(boundary == 'sent')
        print('same', client is other, boundary, 'early', early, len(receipts), turn['operation'], flush=True)


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_takeover():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=partial(provider, usage=dict(prompt_tokens=31, completion_tokens=9))) as (_, _, receipts, _):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user')) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
                'image_inputs': {'declaration': 'supported'},
            }),))
            db.commit()
            module = lab_mysql_isolation.__name__
            with TemporaryDirectory() as root, _windows(Path(root), application=module, worker_module=module) as client:
                member = Path(root) / 'member'
                member.write_text('alice')
                second = Path(root) / 'second'
                second.mkdir()
                (second / 'member').write_text('alice')
                with _windows(second, application=module, worker_module=module) as other:
                    db.autocommit(True)
                    cursor.execute('CREATE TABLE owners (seq INT AUTO_INCREMENT PRIMARY KEY, token VARCHAR(64))')
                    cursor.execute("""CREATE TRIGGER record_owner AFTER UPDATE ON canvas_assistant_sessions
                        FOR EACH ROW BEGIN
                        IF NEW.pending_token IS NOT NULL AND NOT (OLD.pending_token <=> NEW.pending_token) THEN
                            INSERT INTO owners (token) VALUES (NEW.pending_token);
                        END IF;
                        END""")
                    for boundary in ('sent', 'received', 'publish'):
                        for first, window in ((client, client), (client, other), (other, other), (other, client)):
                            receipts.clear()
                            compete(first, window, db, cases, receipts, boundary,
                                    member if window is client else second / 'member', first is other)
