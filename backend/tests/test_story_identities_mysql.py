"""项目故事身份公开接口，使用 tests.isolated_mysql migrate 后的独立测试库。"""
import asyncio
from uuid import uuid4

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.dependencies import get_db
from app.main import app
from tests.services.test_task_mysql import isolated_database_url


@pytest_asyncio.fixture
async def studio():
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    app.dependency_overrides[get_db] = database
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client:
            yield client, sessions
    finally:
        app.dependency_overrides.pop(get_db)
        await engine.dispose()


async def project(client):
    key = uuid4().hex
    (await client.post('projects', json={'id': key, 'name': key, 'style': '真人都市'})).raise_for_status()
    return f'projects/{key}/story-identities'


def create():
    return {'request_id': str(uuid4()), 'expected_revision': 0,
            'attributes': {'display_name': '桥上陌生人', 'kind': None, 'experiences': ['出海', '返乡']}}


@pytest.mark.integration
@pytest.mark.asyncio
async def test_first_identity(studio):
    client, _ = studio
    path = await project(client)
    command = create()
    assert (await client.get(path)).raise_for_status().json()['data']['items'] == []
    receipt = (await client.post(path, json=command)).raise_for_status().json()['data']
    detail = (await client.get(path + '/' + receipt['id'])).raise_for_status().json()['data']
    assert receipt == detail
    assert detail['attributes'] == command['attributes']
    assert detail['revision'] == 1
    assert [f['value'] for f in detail['facts'] if f['field'] == 'experiences'] == ['出海', '返乡']
    assert any(f['field'] == 'identity' for f in detail['facts'])
    assert all(f['decision_id'] == command['request_id'] for f in detail['facts'])


@pytest.mark.integration
@pytest.mark.asyncio
async def test_concurrent_replay_and_revision(studio):
    client, _ = studio
    path = await project(client)
    command = create()
    first, replay = await asyncio.gather(*(client.post(path, json=command) for _ in range(2)))
    original = first.raise_for_status().json()['data']
    assert replay.raise_for_status().json()['data'] == original
    assert (await client.post(path, json={**command, 'attributes': {'display_name': '甲', 'kind': None}})).status_code == 409
    rename = {**create(), 'identity_id': original['id'], 'expected_revision': 1,
              'attributes': {**command['attributes'], 'display_name': '林渡', 'kind': 'person'}}
    updated = (await client.post(path, json=rename)).raise_for_status().json()['data']
    assert updated['id'] == original['id'] and updated['revision'] == 2
    assert [f for f in updated['facts'] if f['field'] == 'experiences'] == [
        f for f in original['facts'] if f['field'] == 'experiences']
    assert (await client.post(path, json=command)).json()['data'] == original
    assert (await client.post(path, json={**rename, 'request_id': str(uuid4())})).status_code == 409
    assert (await client.get(path)).json()['data']['items'] == [updated]


@pytest.mark.integration
@pytest.mark.asyncio
async def test_only_valid_explicit_project_settings(studio):
    client, _ = studio
    path = await project(client)
    foreign = await project(client)
    first = create()
    for invalid in ({'display_name': '林渡'}, {'kind': None, 'display_name': ' '},
                    {'kind': 'person', 'display_name': '林渡', 'identity': '伪造'},
                    {'kind': 'other', 'display_name': '林渡'}):
        assert (await client.post(path, json={**first, 'attributes': invalid})).status_code == 422
    assert not (await client.get(path)).json()['data']['items']
    item = (await client.post(path, json=first)).raise_for_status().json()['data']
    assert (await client.get(foreign + '/' + item['id'])).status_code == 404
    assert (await client.post(foreign, json={**create(), 'identity_id': item['id'], 'expected_revision': 1})).status_code == 404
    assert not (await client.get(foreign)).json()['data']['items']
    assert (await client.post(path, json=create())).raise_for_status().json()['data']['id'] != item['id']


@pytest.mark.integration
@pytest.mark.asyncio
async def test_graph_participates_in_caller_transaction(studio):
    from app.schemas.studio.story_identities import StoryQuery, StoryWrite
    from app.services.studio.story_identities import ProjectStoryGraph, ProjectStoryGraphReader, ProjectStoryGraphWriter

    client, sessions = studio
    path = await project(client)
    async with sessions() as db:
        graph = ProjectStoryGraph(db, path.split('/')[1])
        writer: ProjectStoryGraphWriter = graph
        reader: ProjectStoryGraphReader = graph
        receipt = await writer.submit(StoryWrite(**create()))
        result = await reader.identities(StoryQuery(identity_id=receipt.id))
        assert result.items == [receipt]
        await db.rollback()
    assert not (await client.get(path)).json()['data']['items']


@pytest.mark.integration
@pytest.mark.asyncio
async def test_read_author_decision_after_edit(studio):
    client, _ = studio
    path = await project(client)
    first = (await client.post(path, json=create())).raise_for_status().json()['data']
    change = {**create(), 'expected_revision': 1, 'identity_id': first['id'],
              'attributes': {'display_name': '林渡', 'kind': 'person'}}
    updated = (await client.post(path, json=change)).raise_for_status().json()['data']
    fact = next(f for f in updated['facts'] if f['field'] == 'identity')
    suffix = '/decisions/' + fact['decision_id']
    assert (await client.get(path + suffix)).raise_for_status().json()['data'] == first
    assert (fact['origin'], fact['confirmation'], fact['validity']) == ('manual', 'confirmed', 'valid')
    assert (await client.get(await project(client) + suffix)).status_code == 404
