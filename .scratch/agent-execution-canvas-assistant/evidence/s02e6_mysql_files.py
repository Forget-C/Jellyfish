"""M-08。同一原件经对话、画布及独立报告使用，交换重置、撤权与提交顺序。"""
import base64
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

import httpx
import pymysql
import pytest

from tests.agent_validation import lab_mysql_isolation
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _blocked, _download, _png, _windows
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload


BASE = '/api/v1/studio'


def check(client, other, db, cases, receipts, root):
    def read(path):
        return other.get(path).raise_for_status().json()['data']

    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-78'}).raise_for_status().json()['data']
    path = BASE + '/generation-canvases/' + canvas['id']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    raw = _png('red')
    encoded = base64.b64encode(raw).decode()
    file_id = client.post(BASE + '/files/upload', files={'file': ('same.png', raw, 'image/png')}).raise_for_status().json()['data']['id']
    file = BASE + '/files/' + file_id
    assert _download(other, file_id) == raw
    command = dict(request_id='first', text='核对图片颜色', attachment_file_ids=[file_id])
    cases.append(('红色', 'stop'))
    assert client.post(url + '/turns', json=command).status_code == 202
    _wait(lambda: _history(other, url)['turns'])
    assert len(receipts) == 1 and encoded in str(receipts[0]['request'])
    assert read(path)['document'] == canvas['document']

    def usages():
        member = root / 'member'
        member.write_text('manager')
        try:
            return {row['usage_kind'] for row in read(file)['usages']}
        finally:
            member.write_text('alice')

    assert usages() == {'canvas_assistant_attachment'}
    asset = dict(id='asset', type='content.image', file_id=file_id)
    review = dict(id='check', type='review.check', check_model_id='vision',
                  acceptance_requirements=[dict(id='red', content='画面可见红色区域')])
    edge = dict(id='observe', source_card='asset', source_port='check_basis', target_card='check', target_port='check_basis')
    draft = dict(canvas['document'], cards=[asset, review], edges=[edge], input_order={'check': {'check_basis': ['observe']}})
    client.put(path, json=dict(request_id='save', expected_revision=0, document=draft)).raise_for_status()
    checks = path + '/checks/check'
    inspect = checks + '/contents/asset'
    preview = read(inspect)
    assert preview['estimated_calls'] == 1 and preview['content']['file_id'] == file_id, preview

    def answer(request):
        content = request['messages'][1]['content']
        item, = json.loads(content[0]['text'])['requirements']
        return json.dumps(dict(results=[dict(item_id=item['item_id'], outcome='conforming',
                          message='已观察画面', visible_evidence='左上角有红色区域')]))

    cases.append((answer, 'stop'))
    body = dict(request_id='check', expected_revision=preview['revision'], basis_hash=preview['basis']['basis_hash'], expected_calls=1)
    client.post(inspect + '/runs', json=body).raise_for_status()
    reports = checks + '/reports'
    _wait(lambda: read(reports)[0]['results'])
    print(canvas['id'], file_id, flush=True)
    assert len(receipts) == 2 and encoded in str(receipts[1]['request'])
    assert read(reports)[0]['results'][0]['observed_media'][0]['file_id'] == file_id

    before = usages()
    print('shared', before, flush=True)
    assert {'canvas_content', 'canvas_assistant_attachment'} <= before
    revoked = root / 'alice.revoked'
    entered, release = Event(), Event()

    def hold(_):
        entered.set()
        assert release.wait(15)
        return '撤权后迟答'

    def denied():
        for address in (file + '/download', path, reports, url + '/snapshot'):
            assert other.get(address).status_code == 403
        assert other.post(url + '/turns', json=command).status_code == 403

    cases.append((hold, 'stop'))
    try:
        assert client.post(url + '/turns', json=dict(command, request_id='active')).status_code == 202
        assert entered.wait(10)
        assert len(receipts) == 3 and encoded in str(receipts[-1]['request'])
        assert other.post(url + '/reset').status_code == 409
        revoked.touch()
        denied()
    finally:
        release.set()

    def idle():
        db.commit()
        with db.cursor() as cursor:
            return cursor.execute('SELECT 1 FROM canvas_assistant_sessions WHERE canvas_id=%s AND pending_token IS NULL',
                                  (canvas['id'],))

    _wait(idle)
    revoked.unlink()
    assert '撤权后迟答' not in str(_history(other, url))

    def verify_retained():
        assert _download(other, file_id) == raw
        assert read(path)['document']['cards'][0]['file_id'] == file_id
        report, = read(reports)
        assert report['content']['file_id'] == report['results'][0]['observed_media'][0]['file_id'] == file_id
        assert usages() == before - {'canvas_assistant_attachment'}

    with ThreadPoolExecutor(2) as pool, db.cursor() as cursor:
        cursor.execute('SELECT canvas_id FROM canvas_assistant_sessions WHERE canvas_id=%s FOR UPDATE', canvas['id'])
        try:
            reset = pool.submit(other.post, url + '/reset', timeout=15)
            _blocked(cursor, 1)
            stale = pool.submit(client.post, url + '/turns', json=dict(command, request_id='stale'), timeout=15)
            _blocked(cursor, 2)
            assert not reset.done() and not stale.done()
        finally:
            db.commit()
        print('reset', reset.result().status_code, stale.result().status_code, flush=True)
        assert reset.result().is_success and stale.result().status_code == 409
        assert not _history(client, url)['turns'] and len(receipts) == 3
        verify_retained()

        cursor.execute('SELECT canvas_id FROM canvas_assistant_sessions WHERE canvas_id=%s FOR UPDATE', canvas['id'])
        try:
            sending = pool.submit(client.post, url + '/turns', json=dict(command, request_id='lost'),
                                  headers={'X-Conversation-Generation': '1'}, timeout=15)
            _blocked(cursor, 1)
            revoked.touch()
            denied()
        finally:
            db.commit()
        print('revoked', sending.result().status_code, flush=True)
        assert sending.result().status_code in (202, 403)
        _wait(idle)
        revoked.unlink()
        verify_retained()
        assert len(receipts) == 3




@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_canvas_files():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=provider) as (_, _, receipts, _):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user')) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
                'image_inputs': {'declaration': 'supported'},
            }),))
            cursor.execute("""INSERT INTO providers
                (id, tenant_id, provider_key, name, base_url, api_key, api_secret, description, status, created_by)
                SELECT 'visual', tenant_id, 'aliyun_bailian', 'visual', base_url, api_key, api_secret, description, status, created_by
                FROM providers WHERE id='provider'""")
            cursor.execute("""INSERT INTO models (id, name, category, provider_id, params, description, created_by)
                VALUES ('vision', 'qwen3-vl-plus', 'text', 'visual', '{}', '', '')""")
            db.commit()
            module = lab_mysql_isolation.__name__
            with TemporaryDirectory() as root, _windows(Path(root), application=module, worker_module=module) as client:
                member = Path(root) / 'member'
                member.write_text('alice')
                with httpx.Client(base_url=client.base_url, trust_env=False) as other:
                    check(client, other, db, cases, receipts, Path(root))
