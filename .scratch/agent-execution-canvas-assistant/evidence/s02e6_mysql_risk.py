"""M-07。两个窗口分别申请查回和重复风险重试，按原调用核实迟到实收。"""
from collections import deque
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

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

from s02e6_mysql_admission import race

BASE = '/api/v1/studio'


def start(client, cases, content, delivery, text):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-77'}).raise_for_status().json()['data']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    body = dict(request_id='original', text=text)
    cases.append((content, delivery))
    accepted = client.post(url + '/turns', json=body)
    assert accepted.status_code == 202, accepted.text
    return url, body, accepted.json()


def unknown(client, cases, text):
    url, body, accepted = start(client, cases, '', 'unknown', text)
    _wait(lambda: _events(client, url)[-1]['type'] == 'turn.interrupted')
    risk = _history(client, url)['pending_progress']['duplicate_call_id']
    assert risk
    return url, body, accepted, risk


def compete(client, other, db, cases, receipts, reverse):
    spare, previous, _, blocked = unknown(client, cases, '只用两个字形容街道')
    url, body, accepted, risk = unknown(client, cases, '只用两个字形容天气')
    assert risk != blocked
    windows = (other, client) if reverse else (client, other)
    retry = dict(source_request_id='original', mode='linked')
    command = dict(body, request_id='retry', retry=retry)
    assert other.post(url + '/turns', json=body).json() == accepted
    requests = [dict(body, request_id='alias'), command]
    replies = race(*windows, db, url, requests[::-1] if reverse else requests, existing_session=True)
    assert [r.status_code for r in replies] == [409, 409]
    assert len(receipts) == 2
    retry['accept_duplicate_call_id'] = risk
    cases.append(('微雨', 'stop'))
    duplicate = dict(command, request_id='alias') if reverse else command
    left, right = race(*windows, db, url, [command, duplicate], existing_session=True)
    assert left.status_code == 202 and right.status_code == (409 if reverse else 202)
    if not reverse:
        assert left.json() == right.json()
    _wait(lambda: len(_history(other, url)['turns']) == 2)
    assert other.post(spare + '/turns', json=dict(previous, request_id='copy', retry=retry)).status_code == 409
    assert other.post(url + '/turns', json=dict(command, request_id='again')).status_code == 409
    assert len(receipts) == 3 and body['text'] in str(receipts[-1]['request'])
    for window in windows:
        original, new = _history(window, url)['turns']
        assert original['duplicate_call_id'] == new['retry']['accept_duplicate_call_id'] == risk
        assert new['reply'] == '微雨' and original['operation']['id'] == new['operation']['id']
        assert new['operation']['reserved_requests'] == new['operation']['settled_requests'] == 1
        assert _history(window, spare)['pending_progress']['duplicate_call_id'] == blocked
        assert [e['type'] for e in _events(window, url)].count('turn.completed') == 1
    cases.append(('晴朗', 'stop'))
    assert client.post(spare + '/turns', json=dict(request_id='another', text='形容阳光')).status_code == 202
    _wait(lambda: len(_history(other, spare)['turns']) == 2)
    old, separate = _history(other, spare)['turns']
    assert old['duplicate_call_id'] == blocked and old['operation']['reserved_requests'] == 1
    assert separate['operation']['id'] != old['operation']['id'] and separate['reply'] == '晴朗'
    assert len(receipts) == 4
    print('approve', reverse, left.status_code, right.status_code, new['operation'], flush=True)


def verify_calls(db, url, risk, reverse):
    """仅在副本核实断连调用的实报，不给在线会话注入回执。"""
    from pydantic import TypeAdapter
    from app.agent_execution import CallRef
    from app.core.contracts.model_provider import ProviderChatEvent, ProviderChatResult
    from app.services.llm.execution_ledger import settle_request

    with db.cursor() as cursor:
        cursor.execute('SELECT execution_progress FROM canvas_assistant_turns WHERE canvas_id=%s ORDER BY sequence',
                       url.split('/')[-1])
        source, held, new = [json.loads(row[0]) for row in cursor.fetchall()]
        db.rollback()
    original, previous, retried = [next(iter(state['calls'])) for state in (source, held, new)]
    assert len({original, previous, retried}) == 3 and original == risk
    assert held['calls'][previous]['status'] == ('late' if reverse else 'success')
    assert new['calls'][retried]['status'] == 'success'
    call = source['calls'][risk]
    assert call['status'] == 'unknown' and call['reserved']['requests'] == 1
    ref = TypeAdapter(CallRef).validate_python(call['ref'])
    report = ProviderChatResult([ProviderChatEvent('completed', text='迟报', finish_reason='stop')],
                                {'prompt_tokens': 31, 'completion_tokens': 9})
    updated, _ = settle_request(source, ref, report, False)
    assert updated['calls'][risk]['status'] == 'late'
    assert updated['calls'][risk]['settled'] == {'requests': 1, 'input': 31, 'output': 9}
    assert settle_request(updated, ref, report, False)[0] == updated


def delayed(client, other, db, cases, receipts, reverse):
    release = Event()

    def hold(_):
        assert release.wait(20)
        return '旧答'

    url, original, _, risk = unknown(client, cases, '描述傍晚')
    body = dict(request_id='held', text='描述清晨')
    cases.append((hold, 'stop'))
    accepted = client.post(url + '/turns', json=body).raise_for_status().json()
    try:
        _wait(lambda: len(receipts) == 2)
        assert other.post(url + '/turns', json=body).json() == accepted
        assert other.post(url + '/turns', json=dict(body, request_id='other')).status_code == 409
        assert len(receipts) == 2
        if not reverse:
            release.set()
            _wait(lambda: len(_history(other, url)['turns']) == 2)
            assert _history(other, url)['turns'][1]['reply'] == '旧答'
        else:
            # 另一进程停止时，原执行者仍在等 HTTP 响应。
            other.post(url + '/turns/held/stop/snapshot').raise_for_status()
        cases.append(('新答', 'stop'))
        retry = dict(source_request_id='original', mode='linked', accept_duplicate_call_id=risk)
        command = dict(original, request_id='retry', retry=retry)
        assert other.post(url + '/turns', json=command).status_code == 202
        _wait(lambda: len(_history(other, url)['turns']) == 3)
    finally:
        release.set()
    _wait(lambda: _history(client, url)['turns'][1]['operation']['settled_requests'] == 1)
    for window in (client, other):
        source, old, new = _history(window, url)['turns']
        assert old['stopped'] == reverse and ('旧答' in old['reply']) != reverse
        assert source['operation']['id'] == new['operation']['id'] != old['operation']['id']
        assert new['reply'] == '新答' and new['operation']['settled_requests'] == 1
        assert new['operation']['reserved_requests'] == 1
        assert [e['type'] for e in _events(window, url)].count('turn.completed') == 2
    assert len(receipts) == 3
    verify_calls(db, url, risk, reverse)
    print('late', old['operation'], new['operation'], flush=True)


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_risk():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=provider) as (_, _, receipts, _):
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
                    for check in (compete, delayed):
                        for reverse in (False, True):
                            receipts.clear()
                            check(client, other, db, cases, receipts, reverse)
