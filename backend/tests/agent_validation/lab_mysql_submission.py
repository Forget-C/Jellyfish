"""M-05。实际任务受理和停止在两个 MySQL 连接上争用同一会话。"""
import asyncio
import base64
from io import BytesIO
import json
from threading import Event

import httpx
from PIL import Image
import pytest
from sqlalchemy import select, text

from app.models.task import Task
from app.task_worker import TaskWorker
from tests.agent_validation.lab_background import _submit
from tests.agent_validation.lab_chain import delayed_archive
from tests.agent_validation.lab_safety import setup, tool
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.simplification_baseline import RESULT, TEXT
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


async def cards(client, url):
    history = (await client.get(url + '/snapshot')).raise_for_status().json()['data']['history']
    return [m for m in history['messages'] if m['role'] == 'task']


async def stop(client, url, key):
    path = url.replace('/sessions/chat/', '/sessions/lab/')
    (await client.post(f'{path}/turns/{key}/stop')).raise_for_status()


async def wait_query(client, query):
    async with asyncio.timeout(6):
        while True:
            async with client.canvas_sessions.kw['bind'].connect() as db:
                if row := (await db.execute(text(query))).first():
                    return tuple(row)
            await asyncio.sleep(.01)


async def race_submission(client, url, cases, receipts, kind, call, question):
    # 插入任务卡前延迟，正式任务与消息都还未提交。停止请求须等待同一会话锁。
    async with client.canvas_sessions.kw['bind'].begin() as db:
        await db.execute(text("""CREATE TRIGGER pause_card BEFORE INSERT ON experiment_messages FOR EACH ROW
            BEGIN IF NEW.role='task' THEN DO SLEEP(1); END IF; END"""))
    key = 'race-' + kind
    body = {'request_id': key, 'text': question}
    before = len(receipts)
    cases.append((call, 'tool_calls'))
    receipt = (await client.post(url + '/turns', json=body)).raise_for_status().json()['data']
    await wait_query(client, """SELECT id FROM information_schema.processlist
        WHERE db=DATABASE() AND state='User sleep'""")
    stopping = asyncio.create_task(stop(client, url, key))
    connections = await wait_query(client, """SELECT w.requesting_thread_id,w.blocking_thread_id
        FROM performance_schema.data_lock_waits w JOIN performance_schema.data_locks l
        ON w.requesting_engine_lock_id=l.engine_lock_id WHERE l.object_schema=DATABASE()
        AND l.object_name='experiment_sessions' AND w.requesting_thread_id!=w.blocking_thread_id""")
    await stopping
    async with client.canvas_sessions.kw['bind'].begin() as db:
        await db.execute(text('DROP TRIGGER pause_card'))
    await wait_for_chat_event(client, url, key, 'turn.stopped')
    card, = [m for m in await cards(client, url) if m['payload']['turn_id'] == key]
    assert card['status'] == 'queued' and card['payload']['tool_call_id'] == call[0]['id']
    assert (await client.post(url + '/turns', json=body)).json()['data'] == receipt
    events = [e for e in await read_chat_events(client, url) if e['turn_id'] == key]
    if kind == 'analysis':
        accepted, = [e for e in events if e['type'] == 'message.recorded']
        assert accepted['detail']['message']['task_id'] == card['task_id']
    else:
        accepted, = [e for e in events if e['type'] == 'task.accepted']
        assert accepted['payload']['task_id'] == card['task_id']
    assert accepted['cursor'] < next(e['cursor'] for e in events if e['type'] == 'turn.stopped')
    assert len(receipts) == before + 1
    print(key, connections, card['task_id'], flush=True)
    return card


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-mysql'], indirect=True)
async def test_submission_and_stop(lab, local_agent, monkeypatch, tmp_path):
    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    await setup(client, endpoint)
    _, release = delayed_archive(monkeypatch, tmp_path / 'files')
    release.set()
    submissions = [('analysis', _submit(TEXT), '提交后台精简\n' + TEXT),
                   ('image', tool('generate_image', prompt='rain', submit_only=True), '/imagegen 雨景，只提交')]
    for kind, call, question in submissions:
        for action in ('stop', 'revoke'):
            await before_submission(client, url, local_agent, kind, call, question, action)
        card = await race_submission(client, url, cases, receipts, kind, call, question)
        image = BytesIO()
        Image.new('RGB', (8, 8), 'blue').save(image, format='PNG')
        cases.append((json.dumps(RESULT), 'stop') if kind == 'analysis'
                     else (base64.b64encode(image.getvalue()).decode(), 'image'))
        count = len(receipts)
        async with httpx.AsyncClient(trust_env=False) as http:
            worker = TaskWorker(client.canvas_sessions, client=http, identity_provider=identity)
            try:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=True)
        final, = [c for c in await cards(client, url) if c['id'] == card['id']]
        assert final['status'] == 'succeeded', final
        assert len(receipts) == count + 1
        if kind == 'analysis':
            assert final['payload']['result'] == RESULT
        else:
            artifact, = final['media_receipt']['artifacts']
            path = '/api/v1/studio/files/' + artifact['file_id'] + '/download'
            assert (await client.get(path)).content == image.getvalue()
        await cancel_before_recovery(client, url, local_agent, kind, call, question)
        assert final in await cards(client, url)
        if kind == 'image':
            assert (await client.get(path)).content == image.getvalue()
    final_cards = await cards(client, url)
    assert [card['status'] for card in final_cards] == ['succeeded', 'cancelled'] * 2
    async with client.canvas_sessions() as db:
        identifiers = await db.scalars(select(Task.id).where(Task.target_id == url.rsplit('/', 1)[1]))
        assert sorted(identifiers) == sorted(card['task_id'] for card in final_cards)
    assert len(receipts) == 12


async def before_submission(client, url, local_agent, kind, call, question, action):
    identity, receipts, cases, _ = local_agent
    entered, release = Event(), Event()

    def pending(_request):
        entered.set()
        assert release.wait(8)
        return call

    key = action + kind
    body = {'request_id': key, 'text': question}
    cases.append((pending, 'tool_calls'))
    before = len(receipts)
    receipt = (await client.post(url + '/turns', json=body)).raise_for_status().json()['data']
    try:
        assert await asyncio.to_thread(entered.wait, 6)
        if action == 'stop':
            await stop(client, url, key)
        else:
            identity.denied.clear()
            identity.valid = False
    finally:
        release.set()
    if action == 'revoke':
        await identity.restore_for_replay()
    await wait_for_chat_event(client, url, key, 'turn.stopped' if action == 'stop' else 'turn.failed')
    assert (await client.post(url + '/turns', json=body)).json()['data'] == receipt
    assert not [m for m in await cards(client, url) if m['payload']['turn_id'] == key]
    assert len(receipts) == before + 1
    print(key, receipt['cursor'], flush=True)


async def cancel_before_recovery(client, url, local_agent, kind, call, question):
    identity, receipts, cases, _ = local_agent
    key = 'lost-' + kind
    body = {'request_id': key, 'text': question}
    before = len(receipts)
    cases.extend([(call, 'tool_calls'), ('', 'unknown')])
    engine = client.canvas_sessions.kw['bind']
    # 正式任务与原卡已提交，模拟工具返回存档事务中断。
    async with engine.begin() as db:
        await db.execute(text("""CREATE TRIGGER lose_result BEFORE UPDATE ON experiment_messages FOR EACH ROW
            BEGIN IF NEW.role='user' AND JSON_CONTAINS_PATH(NEW.payload,'one','$._chat_tool_results')
              AND NOT JSON_CONTAINS_PATH(OLD.payload,'one','$._chat_tool_results') THEN
              DO GET_LOCK(CONCAT('receipt-',JSON_UNQUOTE(NEW.payload->'$.turn_id')),0);
              SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='tool receipt interrupted';
            END IF; END"""))
    receipt = (await client.post(url + '/turns', json=body)).raise_for_status().json()['data']
    await wait_query(client, f"SELECT 1 WHERE IS_USED_LOCK('receipt-{key}') IS NOT NULL")
    async with engine.begin() as db:
        await db.execute(text('DROP TRIGGER lose_result'))
    original, = [c for c in await cards(client, url) if c['payload']['turn_id'] == key]
    assert original['status'] == 'queued' and len(receipts) == before + 1
    path = '/api/v1/film/tasks/' + original['task_id']
    identity.valid = False
    try:
        assert (await client.post(path + '/cancel', json={})).status_code == 403
    finally:
        identity.valid = True
    assert original in await cards(client, url)
    (await client.post(path + '/cancel', json={})).raise_for_status()
    async with engine.begin() as db:
        result = await db.execute(text("""UPDATE experiment_sessions SET chat_lease_until=UTC_TIMESTAMP()-INTERVAL 1 SECOND
            WHERE id=:session AND active_turn=:turn"""), {'session': url.split('/')[-1], 'turn': key})
        assert result.rowcount == 1
    async with httpx.AsyncClient(trust_env=False) as http:
        worker = TaskWorker(client.canvas_sessions, client=http, identity_provider=identity)
        try:
            await worker.tick()
            await asyncio.gather(*worker.chat_jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    event = await wait_for_chat_event(client, url, key, 'turn.failed', 'turn.completed')
    assert event['payload']['error_code'] == 'LAB_DISPATCH_UNKNOWN', event
    assert (await client.post(url + '/turns', json=body)).json()['data'] == receipt
    retry = await client.post(url + '/turns', json={**body, 'request_id': key + '-new'})
    assert retry.status_code == 409 and 'LAB_DISPATCH_UNKNOWN' in retry.text, retry.text
    assert len(receipts) == before + 2
    delivered = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    assert delivered['task_id'] == original['task_id'] and delivered['status'] == 'queued'
    current, = [c for c in await cards(client, url) if c['payload']['turn_id'] == key]
    assert current['id'] == original['id'] and current['status'] == 'cancelled'
    assert (await client.get(path + '/result')).json()['data']['status'] == 'cancelled'
    print(key, original['task_id'], event['payload']['error_code'], flush=True)
