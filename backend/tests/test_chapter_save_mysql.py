"""仅对独占的 MySQL 8 测试库运行。锁等待只用于调度，结果均从公开接口核实。"""
import asyncio
from contextlib import asynccontextmanager
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient, ReadError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.dependencies import get_db
from app.main import app
from tests.legacy_chapters import legacy_chapters
from tests.services.test_task_mysql import isolated_database_url

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def uid():
    return uuid4().hex


async def read(api, path):
    return (await api.get(path)).raise_for_status().json()['data']


@asynccontextmanager
async def devices():
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    app.dependency_overrides[get_db] = database
    try:
        url = 'http://test/api/v1/studio/'
        async with (AsyncClient(transport=ASGITransport(app=app), base_url=url) as a,
                    AsyncClient(transport=ASGITransport(app=app), base_url=url) as b):
            project = uid()
            (await a.post('projects', json=dict(id=project, name=project, style='真人都市'))).raise_for_status()
            yield engine, a, b, project
    finally:
        app.dependency_overrides.pop(get_db)
        await engine.dispose()


async def lose_response(send):
    """传输边界丢弃已提交的成功响应，调用方只能凭原请求号找回结果。"""
    async def disconnect(response):
        response.raise_for_status()
        await response.aclose()
        raise ReadError('response lost')

    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/',
                           event_hooks={'response': [disconnect]}) as device:
        with pytest.raises(ReadError, match='response lost'):
            await send(device)


async def race(engine, project, first, second, *, chapter=None):
    """逐一确认请求正在等待同一行，放锁后回收两个响应。"""
    pending = []
    try:
        async with engine.begin() as gate:
            lock = ('SELECT id FROM chapters WHERE id=:id FOR UPDATE' if chapter else
                    'SELECT id FROM projects WHERE id=:id FOR UPDATE')
            await gate.execute(text(lock), {'id': chapter or project})
            for request in (first, second):
                pending.append(asyncio.create_task(request()))
                async with asyncio.timeout(5):
                    while True:
                        count = await gate.scalar(text("""
                            SELECT COUNT(DISTINCT requesting_thread_id)
                            FROM performance_schema.data_lock_waits AS w
                            JOIN performance_schema.threads AS t ON w.blocking_thread_id=t.thread_id
                            WHERE t.processlist_id=CONNECTION_ID()
                        """))
                        if count == len(pending):
                            break
                        assert not pending[-1].done(), pending[-1].result().text
                        await asyncio.sleep(.01)
    finally:
        results = await asyncio.gather(*pending)
    return results


async def test_position():
    async with devices() as (engine, a, b, project):
        create = dict(id=uid(), project_id=project, request_id=uid(), index=1, title='初遇')
        other = dict(create, id=uid(), request_id=uid(), title='另章')
        ok, rejected = await race(engine, project, lambda: a.post('chapters', json=create),
                                  lambda: b.post('chapters', json=other))
        assert ok.status_code == 201 and rejected.status_code == 409
        assert (await b.get('chapters/' + other['id'])).status_code == 404
        assert await read(b, f"chapters/{other['id']}/receipts/{other['request_id']}") is None
        listing = await read(a, f'chapters?project_id={project}')
        assert [(c['id'], c['index']) for c in listing['items']] == [(create['id'], 1)]
        other_project = uid()
        (await b.post('projects', json=dict(id=other_project, name=other_project, style='真人都市'))).raise_for_status()
        assert (await b.post('chapters', json=dict(other, project_id=other_project))).status_code == 201
        assert (await b.post('chapters', json=dict(create, project_id=other_project, index=2))).status_code == 409
        assert (await read(a, 'chapters/' + create['id']))['project_id'] == project
        assert (await read(b, 'chapters/' + other['id']))['project_id'] == other_project


def content(row):
    return dict(title=row['title'], raw_text=row['raw_text'], condensed_text=row['condensed_text'],
                source_explanations=row['source_explanations'] or [], understanding=row['understanding'],
                manual_decisions=row['manual_decisions'])


def patch(before, **changes):
    return dict(request_id=uid(), expected_basis_version=before['basis_version'], **changes)


async def check(api, path, result, history):
    current = await read(api, path)
    # 回执只重放当次保存，章节详情另查当前画布与进行中或已交付的方案。
    assert result['undelivered_count'] is None
    assert dict(result, canvas_count=0, has_shooting_plan=False, undelivered_count=0) == current
    records = await read(api, path + '/history')
    assert [content(r) for r in records] == history
    return records


async def lost_then_retry(api, path, body, records):
    """客户端丢弃原响应。用回执取回结果，继续改稿后再核实旧授权。"""
    async def submit(payload):
        if 'project_id' in payload:
            return await api.post('chapters', json=payload)
        return await api.patch(path, json=payload)

    receipt = path + '/receipts/' + body['request_id']
    original = await read(api, receipt)
    assert original['has_shooting_plan'] is None
    assert content(original) == content(records[0])
    assert (await submit(body)).raise_for_status().json()['data'] == original
    assert (await submit(dict(body, title='替换输入'))).status_code == 409
    unchanged = patch(original, title=original['title'])
    assert (await api.patch(path, json=unchanged)).raise_for_status().json()['data'] == original
    assert await read(api, path + '/history') == records
    later = patch(original, title='后续' + original['title'])
    saved = (await api.patch(path, json=later)).raise_for_status().json()['data']
    assert (await submit(body)).raise_for_status().json()['data'] == original == await read(api, receipt)
    assert (await submit(dict(body, title='再次替换'))).status_code == 409
    assert content(saved) == dict(content(original), title=later['title'])
    latest = await check(api, path, saved, [content(saved)] + [content(r) for r in records])
    assert latest[1:] == records
    return saved


@pytest.mark.parametrize('same', [True, False])
async def test_creation_replay(same):
    async with devices() as (engine, a, b, project):
        body = dict(id=uid(), project_id=project, request_id=uid(), index=1, title='夜行', raw_text='进城。')
        path = 'chapters/' + body['id']
        other = body if same else dict(body, raw_text='出城。')
        _, replay = await race(engine, project, lambda: lose_response(lambda d: d.post('chapters', json=body)),
                               lambda: b.post('chapters', json=other))
        assert replay.status_code == (201 if same else 409)
        if same:
            assert replay.json()['data'] == await read(a, path + '/receipts/' + body['request_id'])
        record, = await read(b, path + '/history')
        assert record['raw_text'] == body['raw_text'] and record['title'] == body['title']
        await check(a, path, await read(a, path + '/receipts/' + body['request_id']), [content(record)])
        await lost_then_retry(b, path, body, [record])


async def competing_save(engine, a, b, before, changes, history):
    path = 'chapters/' + before['id']
    assert before == await read(b, path)
    first = patch(before, **changes)
    stale = patch(before, title='覆盖', raw_text='过期')
    _, rejected = await race(engine, before['project_id'],
                             lambda: lose_response(lambda d: d.patch(path, json=first)),
                             lambda: b.patch(path, json=stale), chapter=before['id'])
    assert rejected.status_code == 409, rejected.text
    assert await read(b, path + '/receipts/' + stale['request_id']) is None
    result = await read(b, path + '/receipts/' + first['request_id'])
    assert result == await read(a, path + '/receipts/' + first['request_id'])
    assert result['basis_version'] != before['basis_version']
    records = await check(b, path, result, [content(result)] + [content(row) for row in history])
    if history and 'saved_at' in history[0]:
        assert records[1:] == history
    return first, records


async def test_first_change_then_restore():
    async with devices() as (engine, a, b, project):
        legacy = legacy_chapters(project)[0]
        legacy.id = uid()
        path = 'chapters/' + legacy.id
        async with async_sessionmaker(engine).begin() as session:
            session.add(legacy)
        before = await read(a, path)
        invalid = patch(before, raw_text='无人。', source_identities=[dict(before['source_identities'][0], excerpt='错误')])
        assert (await a.patch(path, json=invalid)).status_code == 422
        assert await read(b, path + '/receipts/' + invalid['request_id']) is None
        assert before['undelivered_count'] == 0
        assert await read(b, path) == before
        assert await read(b, path + '/history') == []
        first, records = await competing_save(engine, a, b, before, dict(title='渡船'), [before])
        assert content(records[0]) == dict(content(before), title='渡船')
        saved = await lost_then_retry(b, path, first, records)
        history = await read(a, path + '/history')
        update, records = await competing_save(engine, a, b, await read(a, path), dict(raw_text='无人。'), history)
        assert records[0]['understanding']['identities'][0]['needs_review']
        assert records[0]['title'] == saved['title']
        await lost_then_retry(b, path, update, records)
        history = await read(a, path + '/history')
        restore = dict(restore_record_id=history[-2]['id'])
        request, records = await competing_save(engine, a, b, await read(a, path), restore, history)
        assert records[0]['title'] == '渡船'
        assert records[0]['manual_decisions'] == before['manual_decisions']
        assert records[0]['understanding']['identities'] == before['understanding']['identities']
        await lost_then_retry(b, path, request, records)


async def test_each_independent_basis_change():
    async with devices() as (engine, a, b, project):
        body = dict(id=uid(), project_id=project, request_id=uid(), index=1, title='相逢', raw_text='林渡。阿林。')
        path = 'chapters/' + body['id']
        (await a.post('chapters', json=body)).raise_for_status()
        primary = dict(id='lin', start=0, end=2, excerpt='林渡', source='manual', name='林渡', mentioned_only=False)
        quote = dict(start=3, end=5, excerpt='阿林')
        alias = dict(primary, id='alias', name='阿林', **quote)
        note = dict(id='note', text='此处是回忆', source_version='')
        for key, changes in [
            ('title', dict(title='重逢')),
            ('raw_text', dict(raw_text='林渡。阿林。渡口。')),
            ('condensed_text', dict(condensed_text='渡口重逢。')),
            ('source_explanations', dict(source_explanations=[note])),
            ('understanding', dict(source_identities=[dict(primary, aliases=[quote])])),
            ('manual_decisions', dict(source_identities=[primary, alias],
                                      identity_changes=[dict(source='alias', target='lin', reason='同一人')])),
        ]:
            before = await read(a, path)
            history = await read(a, path + '/history')
            if key == 'manual_decisions':
                preview = (await a.post(path + '/identity-preview', json=changes)).raise_for_status().json()['data']
                changes['identity_changes'][0]['confirmation'] = preview['confirmation']
            _, records = await competing_save(engine, a, b, before, changes, history)
            assert [k for k, v in content(before).items() if records[0][k] != v] == [key]
            if key == 'manual_decisions':
                assert records[0][key][0]['reason'] == '同一人'
            elif key == 'understanding':
                assert records[0][key]['identities'] == changes['source_identities']
            elif key == 'source_explanations':
                assert records[0][key][0]['text'] == note['text']
            else:
                assert records[0][key] == changes[key]


async def test_recreated_chapter_rejects_waiting_save_from_previous_instance():
    """同标题、同号、同正文重建。先到的旧保存不得抢在新实例前生效。"""
    async with devices() as (engine, a, b, project):
        body = dict(id=uid(), project_id=project, request_id=uid(), index=1, title='初遇', raw_text='相见。')
        path = 'chapters/' + body['id']
        before = (await a.post('chapters', json=body)).raise_for_status().json()['data']
        old_save = patch(before, raw_text='旧稿迟到')
        (await b.delete(path)).raise_for_status()
        replacement = (await b.post('chapters', json=dict(body, request_id=uid()))).raise_for_status().json()['data']
        new_save = patch(replacement, raw_text='新稿续写')
        stale, accepted = await race(engine, project, lambda: a.patch(path, json=old_save),
                                     lambda: b.patch(path, json=new_save), chapter=body['id'])
        assert stale.status_code == 409, stale.text
        saved = accepted.raise_for_status().json()['data']
        assert saved['raw_text'] == '新稿续写'
        for request in (body, old_save):
            assert await read(a, path + '/receipts/' + request['request_id']) is None
        assert await read(a, path + '/receipts/' + new_save['request_id']) == saved
        await check(a, path, saved, [content(saved), content(replacement)])
