"""从公开接口核实直接创建请求在 MySQL 下的竞争和重放。"""
import asyncio
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.dependencies import get_db
from app.main import app
from tests.services.test_task_mysql import isolated_database_url


@pytest.mark.integration
@pytest.mark.asyncio
async def test_concurrent_direct_creation():
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client:
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '落日',
                                                 'index': 1, 'raw_text': '  '})).raise_for_status()
            path = f'chapters/{chapter}/canvases'
            params = {'project_id': project, 'request_id': str(uuid4())}
            assert (await client.post(path, params=params)).status_code == 422
            (await client.patch(f'chapters/{chapter}', json={'raw_text': '她关上门。'})).raise_for_status()
            assert (await client.post(path, params={**params, 'project_id': 'other'})).status_code == 404
            first, second = await asyncio.gather(*(client.post(path, params=params) for _ in range(2)))
            created = first.raise_for_status().json()['data']
            assert created == second.raise_for_status().json()['data']
            assert created['project_id'] == project
            assert not created.get('scene')
            document = created['document']
            assert document['fixed_source']['chapter_id'] == chapter
            assert document['fixed_source']['whole_chapter']
            assert document['name']
            assert [card['text'] for card in document['cards']] == ['她关上门。']
            (await client.patch(f'chapters/{chapter}', json={'raw_text': '她走进房间。'})).raise_for_status()
            replay = (await client.post(path, params=params)).raise_for_status().json()['data']
            assert replay['id'] == created['id']
            assert replay['document'] == document
            assert replay['source_changed']
            listing = (await client.get(path, params={
                'project_id': project, 'focus': created['id'],
            })).raise_for_status().json()['data']
            assert listing['pagination']['total'] == 1
            assert [item['id'] for item in listing['items']] == [created['id']]
            chapters = (await client.get('chapters', params={'project_id': project})).raise_for_status().json()['data']
            assert chapters['items'][0]['canvas_count'] == 1
    finally:
        app.dependency_overrides.pop(get_db)
        await engine.dispose()
