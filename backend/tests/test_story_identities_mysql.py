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
    engine = create_async_engine(isolated_database_url(), isolation_level="READ COMMITTED")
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


@pytest.mark.integration
@pytest.mark.asyncio
async def test_alias_conditions_preserve_independent_evidence(studio):
    client, _ = studio
    path = await project(client)
    command = {**create(), 'attributes': {'display_name': '林渡', 'kind': 'person',
                                          'aliases': ['林先生', '林先生', '老林']},
               'alias_conditions': [{'speaker': '船夫', 'place': '码头'}, {'stage': '少年'}, {'note': '场合未知'}]}
    first = (await client.post(path, json=command)).raise_for_status().json()['data']
    aliases = [fact for fact in first['facts'] if fact['field'] == 'aliases']
    assert aliases[0]['condition']['speaker'] == '船夫'
    edit = {**command, 'identity_id': first['id'], 'expected_revision': 1, 'request_id': str(uuid4())}
    edit['alias_conditions'][1]['stage'] = '青年'
    assert (await client.post(path, json=command)).status_code == 409
    second = (await client.post(path, json=edit)).raise_for_status().json()['data']
    updated = [fact for fact in second['facts'] if fact['field'] == 'aliases']
    assert updated[0] == aliases[0] and updated[2] == aliases[2]
    assert updated[1]['decision_id'] == edit['request_id']
    for invalid in ([], [{'wrong': 'x'}, {}, {}], [{'stage': ' '}, {}, {}]):
        assert (await client.post(path, json={**edit, 'alias_conditions': invalid})).status_code == 422


@pytest.mark.integration
@pytest.mark.asyncio
async def test_project_candidate_pages(studio):
    client, _ = studio
    path = await project(client)
    foreign = await project(client)
    search = path + '/search'
    query = {'name': '林先生', 'kind': 'person', 'keyword': '渡', 'filters': {'occupations': '船夫'}}
    body = {'queries': [query, {'name': '林先生', 'exact': True}], 'limit': 1}
    assert (await client.post(search, json=body)).raise_for_status().json()['data']['empty']
    for target in (path, path, foreign):
        item = {**create(), 'attributes': {'display_name': '林渡', 'kind': 'person', 'occupations': ['船夫'],
                                           'aliases': ['林 先生']}}
        (await client.post(target, json=item)).raise_for_status()
    first, exact = (await client.post(search, json=body)).json()['data']['pages']
    assert first['status'] == 'more' and exact['status'] == 'no_match'
    assert any(hit['value'] == '林 先生' for hit in first['hits'][0])
    next_body = {'queries': [{**query, 'cursor': first['next_cursor']}], 'limit': 1}
    last = (await client.post(search, json=next_body)).json()['data']['pages'][0]
    assert last['status'] == 'complete' and last['items'][0]['id'] != first['items'][0]['id']
    assert (await client.post(foreign + '/search', json=next_body)).status_code == 409
    assert (await client.post(search, json={**next_body, 'limit': 2})).status_code == 409
    assert (await client.post(search, json={**body, 'limit': 0})).status_code == 422
    assert (await client.post(search, json={'queries': [{}] * 11})).status_code == 422
    assert (await client.post(search, json={'queries': [{'filters': {'bogus': 'x'}}]})).status_code == 422
    limited = (await client.post(search, json={**body, 'scan_limit': 1})).json()['data']['pages']
    assert limited[1]['status'] == 'limited'
    (await client.post(path, json=create())).raise_for_status()
    assert (await client.post(search, json=next_body)).status_code == 409


@pytest.mark.integration
@pytest.mark.asyncio
async def test_attribute_statements(studio):
    client, _ = studio
    path = await project(client)
    command = {**create(), 'attributes': {'display_name': '渡', 'kind': 'person', 'occupations': ['渔夫', '木匠']},
               'statements': {'occupations': ['denied', 'disputed']}}
    receipt = (await client.post(path, json=command)).raise_for_status().json()['data']
    assert [f['statement'] for f in receipt['facts'] if f['field'] == 'occupations'] == ['denied', 'disputed']
    for invalid in ({'occupations': ['denied']}, {'model': ['disputed']}, {'kind': ['denied']}):
        response = await client.post(path, json={**command, 'request_id': str(uuid4()), 'statements': invalid})
        assert response.status_code == 422
    assert (await client.post(path, json={**command, 'statements': {}})).status_code == 409


@pytest.mark.integration
@pytest.mark.asyncio
async def test_kind_change_requires_dispositions(studio):
    client, _ = studio
    path = await project(client)
    first = {**create(), 'attributes': {'display_name': '渡', 'kind': 'person', 'occupations': ['渔夫', '木匠'],
                                       'aliases': ['老渡'], 'species': '水族', 'identification': '蓝衣'}}
    before = (await client.post(path, json=first)).raise_for_status().json()['data']
    one, two = [f for f in before['facts'] if f['field'] == 'occupations']
    change = {**create(), 'identity_id': before['id'], 'expected_revision': 1,
              'attributes': {'display_name': '渡', 'kind': 'creature', 'aliases': ['老渡'], 'species': '水族',
                             'identification': '蓝衣，曾为渔夫'}}
    assert (await client.post(path, json=change)).status_code == 422
    change['dispositions'] = {one['id']: 'abilities', two['id']: 'remove'}
    assert (await client.post(path, json=change)).status_code == 422
    change['dispositions'][one['id']] = 'identification'
    after = (await client.post(path, json=change)).raise_for_status().json()['data']
    assert after['id'] == before['id']
    assert next(f for f in after['facts'] if f['field'] == 'identification')['sources'] == [first['request_id']]
    assert all(f in after['facts'] for f in before['facts'] if f['field'] in ('aliases', 'species'))
    assert (await client.post(path, json=first)).json()['data'] == before
    stale = {**first, 'identity_id': before['id'], 'request_id': str(uuid4()), 'expected_revision': 1}
    assert (await client.post(path, json=stale)).status_code == 409
    assert (await client.get(path + '/' + before['id'])).json()['data'] == after


@pytest.mark.integration
@pytest.mark.asyncio
async def test_append_identification_keeps_original_decisions(studio):
    client, _ = studio
    path = await project(client)
    first = {**create(), 'attributes': {'display_name': '渡', 'kind': 'person', 'identification': '蓝衣'}}
    before = (await client.post(path, json=first)).raise_for_status().json()['data']
    add = {**create(), 'identity_id': before['id'], 'expected_revision': 1,
           'attributes': {**first['attributes'], 'occupations': ['船工']}}
    added = (await client.post(path, json=add)).raise_for_status().json()['data']
    fact = next(f for f in added['facts'] if f['field'] == 'occupations')
    change = {**create(), 'identity_id': before['id'], 'expected_revision': 2,
              'attributes': {'display_name': '渡', 'kind': 'creature', 'identification': '蓝衣，曾为船工'},
              'dispositions': {fact['id']: 'identification'}}
    after = (await client.post(path, json=change)).raise_for_status().json()['data']
    assert set(next(f for f in after['facts'] if f['field'] == 'identification')['sources']) == {
        first['request_id'], add['request_id']}


@pytest.mark.integration
@pytest.mark.asyncio
async def test_story_roles_share_identity_but_confirm_independently(studio):
    client, _ = studio
    path = await project(client)
    identity = (await client.post(path, json=create())).raise_for_status().json()['data']
    assert identity['roles'] == []
    youth = {'name': '青年林渡', 'stage': '青年', 'evidence': '渡口设定', 'confirmation': 'confirmed'}
    command = {**create(), 'identity_id': identity['id'], 'expected_revision': 1, 'role': youth}
    first = (await client.post(path, json=command)).raise_for_status().json()['data']
    assert first['facts'] == identity['facts']
    role = first['roles'][0]
    assert role['identity_id'] == identity['id']
    assert role['decision_id'] == command['request_id']
    elder = {**youth, 'name': '老年林渡', 'stage': '老年', 'confirmation': 'pending'}
    second = {**command, 'request_id': str(uuid4()), 'expected_revision': 2, 'role': elder}
    current = (await client.post(path, json=second)).raise_for_status().json()['data']
    assert current['roles'][0] == role
    assert current['roles'][1]['confirmation'] == 'pending'
    assert (await client.get(path)).json()['data']['items'] == [current]
    assert (await client.post(path, json=command)).json()['data'] == first
    assert (await client.post(path, json={**command, 'role': elder})).status_code == 409


@pytest.mark.integration
@pytest.mark.asyncio
async def test_role_edit_keeps_reference_and_rejects_foreign_owner(studio):
    client, _ = studio
    path = await project(client)
    role = {'name': '青年林渡', 'stage': '青年', 'evidence': '渡口设定', 'confirmation': 'pending'}
    original = (await client.post(path, json={**create(), 'role': role})).raise_for_status().json()['data']
    reference = original['roles'][0]['id']
    edit = {**role, 'id': reference, 'name': '小林', 'confirmation': 'confirmed'}
    command = {**create(), 'expected_revision': 1, 'identity_id': original['id'], 'role': edit}
    renamed = (await client.post(path, json=command)).raise_for_status().json()['data']
    assert [(r['id'], r['name']) for r in renamed['roles']] == [(reference, '小林')]
    assert (await client.post(path, json=command)).json()['data'] == renamed
    for target in (path, await project(client)):
        other = (await client.post(target, json=create())).raise_for_status().json()['data']
        invalid = {**command, 'request_id': str(uuid4()), 'identity_id': other['id']}
        assert (await client.post(target, json=invalid)).status_code == 404
        assert (await client.get(target + '/' + other['id'])).json()['data'] == other
    for invalid in ({'stage': ' '}, {'identity_id': original['id']}, {'confirmation': 'default'}, {'traits': ['']}):
        assert (await client.post(path, json={**create(), 'role': {**role, **invalid}})).status_code == 422


@pytest.mark.integration
@pytest.mark.asyncio
async def test_project_access_before_replay(studio):
    from app.api.permissions import get_permission_policy
    from app.core.permissions import ProjectAccess, ProjectPermissionPolicy

    client, _ = studio
    path, other = await project(client), await project(client)
    key = path.split('/')[1]
    command = create()

    class Policy(ProjectPermissionPolicy):
        grant = ProjectAccess.OPERATE

        async def access_for(self, principal, project_id):
            return self.grant if project_id == key else ProjectAccess.NONE

    policy = Policy()
    app.dependency_overrides[get_permission_policy] = lambda: policy
    try:
        original = (await client.post(path, json=command)).raise_for_status().json()['data']
        assert (await client.get(other)).status_code == 403
        assert (await client.post(other, json=command)).status_code == 403
        policy.grant = ProjectAccess.READ
        assert (await client.get(path)).json()['data']['items'] == [original]
        assert (await client.post(path + '/search', json={'queries': [{}]})).status_code == 200
        assert (await client.post(path, json=command)).status_code == 403
        assert (await client.post(path, json=create())).status_code == 403
        policy.grant = ProjectAccess.NONE
        assert (await client.get(path)).status_code == 403
        assert (await client.post(path, json=command)).status_code == 403
    finally:
        app.dependency_overrides.pop(get_permission_policy)
    assert (await client.get(path)).json()['data']['items'] == [original]


@pytest.mark.integration
@pytest.mark.asyncio
async def test_large_identity_list_requires_search(studio):
    client, _ = studio
    path = await project(client)
    for _ in range(20):
        (await client.post(path, json=create())).raise_for_status()
    assert len((await client.get(path)).json()['data']['items']) == 20
    (await client.post(path, json=create())).raise_for_status()
    assert (await client.get(path)).status_code == 409
    first = (await client.post(path + '/search', json={'queries': [{}], 'limit': 20})).json()['data']['pages'][0]
    assert first['next_cursor'] and len(first['items']) == 20
