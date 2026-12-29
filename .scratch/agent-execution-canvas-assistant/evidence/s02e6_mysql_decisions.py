"""M-03。独立连接交错答复、追加及审批。"""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from time import sleep

import httpx
import pymysql
import pytest

from tests.agent_validation import lab_mysql_isolation
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _blocked, _tool, _windows
from tests.agent_validation.lab_reply import _events
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload

from s02e6_mysql_admission import race

BASE = '/api/v1/studio'


def answer(client, other, db, cases, receipts, member, reverse, budget):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-73'}).raise_for_status().json()['data']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    options = ['紧张逼近', '保持疏离']
    args = dict(continue_for=300) if budget else dict(options=options)
    calls, reason = _tool('ask_canvas_question', question='是否继续？' if budget else '氛围如何？', **args)
    if budget:
        # 给第一轮和续轮留出可观察的整秒消耗，下一张报价可区分一次和两次入账。
        def offer(_):
            sleep(2.1)
            return '初步设计', calls

        def followup(_):
            sleep(1.1)
            return '最终设计', _tool('ask_canvas_question', question='是否继续细化？', continue_for=300)[0]

        cases.extend([(offer, reason), (followup, reason)])
    else:
        cases.extend([(('初步设计', calls), reason), ('最终设计', 'stop')])
    body = dict(request_id='source', text='设计一个镜头')
    assert client.post(url + '/turns', json=body).status_code == 202
    _wait(lambda: _history(client, url)['pending_question'])
    question = _history(other, url)['pending_question']
    assert question == _history(client, url)['pending_question']
    commands = [dict(question_id=question['id'], answer=item) for item in options]
    if budget:
        assert question['continuation'] == 'new_turn', question
        commands = [dict(question_id=question['id'], answer='继续', continuation='continue')] * 2
    if reverse:
        commands.reverse()
        client, other = other, client
    endpoint = '/turns/source/answer'
    member.write_text('manager')
    assert other.post(url + endpoint, json=commands[0]).status_code == 403
    member.write_text('alice')
    if budget:
        assert other.post(url + endpoint, json=dict(commands[0], seconds=600)).status_code == 422
    first, second = race(client, other, db, url, commands, endpoint)
    assert [first.status_code, second.status_code] == [202, 202 if budget else 409], (first.text, second.text)
    if budget:
        assert first.json() == second.json()
        target = first.json()['data']['turn_id']
        _wait(lambda: (_history(client, url)['pending_question'] or {}).get('id') not in (None, question['id']))
        state = _history(other, url)
        next_question = state['pending_question']
        assert next_question['continuation'] == 'new_turn'
        used = state['pending_progress']['execution_budget']['used_seconds']
        original = int(re.search(r'追加 (\d+) 秒', question['text'])[1])
        extra = int(re.search(r'追加 (\d+) 秒', next_question['text'])[1])
        print('追加', original, '续轮用时', used, '下一次报价', extra, flush=True)
        assert original >= 3 and used >= 1 and used <= extra <= used + 1
        assert other.post(url + '/turns/' + target + '/answer', json=commands[0]).status_code == 422
        assert _history(client, url)['pending_question'] == next_question
        defer = dict(question_id=next_question['id'], answer='暂缓', continuation='defer')
        assert other.post(url + '/turns/' + target + '/answer', json=defer).status_code == 202
    _wait(lambda: len(_history(client, url)['turns']) == (2 if budget else 1))
    turns = _history(other, url)['turns']
    print(question, commands[0], first.status_code, second.status_code, flush=True)
    assert turns[-1]['reply'].endswith('最终设计') and len(receipts) == 2
    assert commands[0]['answer'] in str(receipts[1]['request'])
    assert turns[0]['question_answers'] == [commands[0]]
    assert _history(client, url)['turns'] == turns
    assert client.post(url + endpoint, json=commands[0]).json() == first.json()
    if budget:
        assert turns[0]['continued_turn_id'] == first.json()['data']['turn_id'] == turns[1]['request_id']
        assert '初步设计' in turns[0]['reply']
        assert '追加 ' in question['text'] and '只做预演' in question['text']
        messages = str(receipts[1]['request']['messages'])
        assert question['id'] in messages and question['text'] in messages and '剩余 300 秒' in messages
        assert turns[1]['question_answers'] == [defer]
        assert client.post(url + endpoint, json=dict(commands[0], continuation='defer')).status_code == 409
    else:
        assert other.post(url + endpoint, json=commands[1]).status_code == 409
    assert len(receipts) == 2


def review(client, other, db, cases, receipts, automatic_first, *, prompt=False):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-73'}).raise_for_status().json()['data']
    path = BASE + '/generation-canvases/' + canvas['id']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    card = dict(id='target', type='content.text', text='快速推近')
    if prompt:
        card = dict(id='target', type='model.video', prompt=dict(segments=[dict(id='first', kind='text', text='快速推近')]))
    draft = dict(canvas['document'], cards=[card])
    save = dict(request_id='initial', expected_revision=0, document=draft)
    revision = client.put(path, json=save).raise_for_status().json()['data']['revision']
    client.patch(path + '/assistant/approval', json=dict(approval_mode='automatic')).raise_for_status()
    context = dict(revision=revision, draft=draft, scope='selection', card_ids=['target'])
    edit = dict(card_id='target', target=dict(kind='card_text'), text='缓慢推近')
    if prompt:
        edit['target'] = dict(kind='video_prompt_segment', segment_id='first')
    group = dict(title='字段', changes=[dict(kind='edit_field', change=edit)])
    groups = [group]
    if automatic_first is None:
        groups.append(dict(title='备注', changes=[dict(kind='add_card', reference='note',
                      card=dict(kind='add_text_card', text='远景留白'))]))
    cases.extend([_tool('read_canvas'), _tool('preview_canvas_changes', groups=groups), ('准备了修改建议', 'stop')])
    command = dict(request_id='explicit', text='把这张卡的推近放慢' if prompt else '把这张卡的正文改为缓慢推近', context=context)
    client.post(url + '/turns', json=command).raise_for_status()
    _wait(lambda: _history(client, url)['turns'])
    turn, = _history(other, url)['turns']
    assert turn['proposal']['state'] == 'pending'
    completed, = [e for e in _events(other, url) if e['type'] == 'turn.completed']
    assert completed['detail']['automatic_approval'] is (not prompt)
    endpoint = url + '/proposals/explicit'
    auto = dict(action='approve', approval_mode='automatic', expected_revision=revision)
    if prompt:
        # S11 将已有视频提示词改写留给本人确认。并发审批用内容正文继续验证。
        assert client.post(endpoint, json=dict(auto, group_ids=["1"])).status_code == 409
        assert client.get(path).json()['data']['revision'] == revision
        assert len(receipts) == 3
        return
    reject = dict(action='reject', approval_mode='manual', expected_revision=revision)
    if automatic_first is None:
        # 自动先取得入口画布锁，释放后人工拿画布锁并等审批对象锁，自动最终核权再等画布。
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        cases.append(('{"decision":"approve","reason":"旧证据"}', 'stop'))
        with pymysql.connect(**target.translate_connect_args(username='user')) as gate, gate.cursor() as lock, \
                ThreadPoolExecutor(2) as pool, db.cursor() as cursor:
            lock.execute('SELECT id FROM approval_subjects WHERE scope_id=%s FOR UPDATE', canvas['id'])
            assert lock.fetchone()
            cursor.execute('SELECT id FROM generation_canvases WHERE id=%s FOR UPDATE', canvas['id'])
            try:
                automatic = pool.submit(client.post, endpoint, json=dict(auto, group_ids=['1']), timeout=30)
                _blocked(cursor, 1)
                manual = pool.submit(other.post, endpoint, json=dict(reject, group_ids=['2']), timeout=30)
                _blocked(cursor, 2)
                db.rollback()
                _blocked(lock, 1)
                _wait(lambda: lock.execute("""SELECT 1 FROM performance_schema.data_lock_waits a
                    JOIN performance_schema.data_lock_waits b ON a.requesting_thread_id=b.blocking_thread_id
                    WHERE a.blocking_thread_id=PS_CURRENT_THREAD_ID()"""))
                assert len(receipts) == 3
            finally:
                db.rollback()
                gate.rollback()
            manual.result().raise_for_status()
            result = automatic.result()
        current, = _history(other, url)['turns']
        states = [g['state'] for g in current['proposal']['groups']]
        print('另一组人工拒绝', result.status_code, states, len(receipts), flush=True)
        assert states == ['pending', 'rejected']
        assert result.raise_for_status().json()['data']['automatic_review']['status'] == 'unavailable'
        assert client.get(path).json()['data']['revision'] == revision
        assert len(receipts) == 3
        cases.clear()
        return
    release = Event()
    entered = Event()

    def hold(request):
        assert not request.get('tools')
        assert json.loads(request['messages'][-1]['content'])['group_id'] == '1'
        entered.set()
        assert release.wait(20)
        return '{"decision":"approve","reason":"用户明确指定了原操作"}'

    cases.append((hold, 'stop'))
    with ThreadPoolExecutor(2) as pool, db.cursor() as cursor:
        automatic = pool.submit(client.post, endpoint, json=auto, timeout=30)
        try:
            assert entered.wait(10)
            cursor.execute('SELECT id FROM generation_canvases WHERE id=%s FOR UPDATE', canvas['id'])
            assert cursor.fetchone()
            if automatic_first:
                release.set()
                _blocked(cursor, 1)
            manual = pool.submit(other.post, endpoint, json=reject, timeout=30)
            if not automatic_first:
                _blocked(cursor, 1)
                release.set()
            _blocked(cursor, 2)
            assert not manual.done() and not automatic.done()
        finally:
            release.set()
            db.rollback()
        result = automatic.result(), manual.result()
    codes = [r.status_code for r in result]
    turn, = _history(other, url)['turns']
    print('automatic first', automatic_first, codes, turn['proposal']['state'], turn['approval_audit'], flush=True)
    assert codes == ([200, 409] if automatic_first else [409, 200]), [r.text[:500] for r in result]
    assert turn['proposal']['state'] == ('applied' if automatic_first else 'rejected')
    current = client.get(path).raise_for_status().json()['data']
    assert current['revision'] == revision + int(automatic_first)
    assert current['document']['cards'][0]['text'] == ('缓慢推近' if automatic_first else '快速推近')
    assert client.get(path + '/runtime').raise_for_status().json()['data']['runs'] == []
    if not automatic_first:
        assert client.post(endpoint, json=auto).status_code == 409
        assert _history(client, url)['turns'][0]['proposal']['state'] == 'rejected'
    assert len(receipts) == 4


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_canvas_decisions():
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
                with httpx.Client(base_url=client.base_url, trust_env=False) as other:
                    review(client, other, db, cases, receipts, None, prompt=True)
                    receipts.clear()
                    review(client, other, db, cases, receipts, None)
                    for budget in (False, True):
                        for reverse in (False, True):
                            receipts.clear()
                            answer(client, other, db, cases, receipts, member, reverse, budget)
                    for automatic_first in (False, True):
                        receipts.clear()
                        review(client, other, db, cases, receipts, automatic_first)
