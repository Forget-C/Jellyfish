"""R-04。只在结算提交或后继图写入时撤销旧租约，关闭进程后由新 API 重放原请求。"""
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
from tests.agent_validation.lab_mysql_answers import _windows
from tests.agent_validation.lab_reply import _events
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload

BASE = '/api/v1/studio'


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_canvas_response_restart():
    cases = iter([('细雨', 'stop'), ('微风', 'stop'), ('残片', 'cut_body'), ('未知', 'unknown'), ('微雨', 'stop'), ('重做', 'stop')])
    with workload(cases, mysql=True, provider_handler=provider) as (_, _, receipts, _), TemporaryDirectory() as root:
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        module = lab_mysql_isolation.__name__
        (Path(root) / 'member').write_text('alice')
        pending = []
        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
            }),))
            with _windows(Path(root), application=module, worker_module=module) as client:
                for index, expected in enumerate(('细雨', '微风', None, None)):
                    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-67'}).raise_for_status().json()['data']
                    url = BASE + '/chat/sessions/canvas/' + canvas['id']
                    body = dict(request_id=f'case{index}', text=f'只用两个字形容天气{index}')
                    if expected:
                        checkpoint = '' if index == 0 else 'AND NOT (OLD.pending_checkpoint <=> NEW.pending_checkpoint)'
                        cursor.execute(f"""CREATE TRIGGER expire_owner BEFORE UPDATE ON canvas_assistant_sessions
                            FOR EACH ROW BEGIN
                            IF JSON_CONTAINS_PATH(NEW.pending_request, 'one', '$.received') {checkpoint} THEN
                                SET NEW.pending_token='lost', NEW.pending_until=UTC_TIMESTAMP();
                            END IF;
                            END""")
                    receipt = client.post(url + '/turns', json=body)
                    assert receipt.status_code == 202, receipt.text
                    if expected:
                        _wait(lambda: cursor.execute("SELECT 1 FROM canvas_assistant_sessions WHERE pending_token='lost' AND canvas_id=%s",
                                                     (canvas['id'],)))
                        cursor.execute('DROP TRIGGER expire_owner')
                    else:
                        _wait(lambda: _events(client, url)[-1]['type'] == 'turn.interrupted')
                    assert len(receipts) == index + 1 and not _history(client, url)['turns']
                    pending.append((url, body, receipt.json(), expected))
        with _windows(Path(root), application=module, worker_module=module) as client:
            for url, body, receipt, expected in pending:
                assert client.post(url + '/turns', json=body).json() == receipt
                if expected:
                    _wait(lambda: len(_history(client, url)['turns']) == 1)
                    turn, = _history(client, url)['turns']
                    assert turn['reply'] == expected and turn['request_id'] == body['request_id']
                else:
                    assert not _history(client, url)['turns']
                    assert client.post(url + '/turns', json=dict(body, request_id='alias')).status_code == 409
                events = [item['type'] for item in _events(client, url)]
                assert events.count('turn.accepted') == 1 and len(receipts) == 4
                print(body['request_id'], events, len(receipts))

            # R-07。两项断连只能逐项核准，重新登录后再次读取原中断和实际剩余额。
            url, body, _, _ = pending[3]
            risk = _history(client, url)['pending_progress']['duplicate_call_id']
            retry = dict(source_request_id=body['request_id'], mode='linked')
            command = dict(body, request_id='linked', retry=retry)
            assert client.post(url + '/turns', json=command).status_code == 409
            retry['accept_duplicate_call_id'] = risk
            receipt = client.post(url + '/turns', json=command)
            assert receipt.status_code == 202, receipt.text
            _wait(lambda: len(_history(client, url)['turns']) == 2)
            assert client.post(url + '/turns', json=command).json() == receipt.json()
            assert client.post(url + '/turns', json=dict(command, request_id='repeat')).status_code == 409
            other, previous, _, _ = pending[2]
            redo = dict(previous, request_id='redo', retry=dict(source_request_id=previous['request_id'],
                        mode='independent', accept_duplicate_call_id=risk))
            assert client.post(other + '/turns', json=redo).status_code == 409
            redo['retry']['accept_duplicate_call_id'] = _history(client, other)['pending_progress']['duplicate_call_id']
            assert client.post(other + '/turns', json=redo).status_code == 202
            _wait(lambda: len(_history(client, other)['turns']) == 2)
        with _windows(Path(root), application=module, worker_module=module) as client:
            for path, linked, expected in ((url, True, '微雨'), (other, False, '重做')):
                original, new = _history(client, path)['turns']
                assert original['duplicate_call_id'] == new['retry']['accept_duplicate_call_id']
                assert new['reply'] == expected
                assert (original['operation']['id'] == new['operation']['id']) == linked
                assert new['operation']['reserved_requests'] == int(linked)
                assert new['operation']['settled_requests'] == 1
                print(new['request_id'], new['operation'])
            assert len(receipts) == 6
