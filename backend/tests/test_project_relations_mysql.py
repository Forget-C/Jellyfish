"""Project relations at the public studio and transactional graph boundaries."""
import asyncio
from uuid import uuid4

import pytest

from tests.test_story_identities_mysql import create, project, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def identity(client, path, name):
    payload = {**create(), 'attributes': {'display_name': name, 'kind': 'person'}}
    return (await client.post(path, json=payload)).raise_for_status().json()['data']['id']


async def setup_relation(client):
    path = await project(client)
    source = await identity(client, path, '江涛')
    target = await identity(client, path, '林渡')
    return path.replace('story-identities', 'story-relations'), {
        'source_id': source, 'target_id': target, 'semantic': 'older_sibling',
        'term': '哥哥', 'kinship_type': '收养', 'scope': '全剧', 'evidence': '江涛是林渡的哥哥',
        'confirmed_setting': True, 'expected_revision': 0, 'request_id': str(uuid4()),
    }


async def test_two_ends(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    first, replay = await asyncio.gather(*(client.post(path, json=change) for _ in range(2)))
    receipt = first.raise_for_status().json()['data']
    assert replay.raise_for_status().json()['data'] == receipt
    assert receipt['category'] == 'kinship' and not receipt['symmetric']
    assert (await client.get(path + '/' + change['target_id'])).json()['data']['roles']['older_sibling'] == ['年长手足', '年幼手足']
    assert receipt['evidence'] == '江涛是林渡的哥哥'
    for endpoint in ['source_id', 'target_id']:
        assert (await client.get(path + '/' + change[endpoint])).json()['data']['items'] == [receipt]


async def test_reject_invalid_settings(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    other = await project(client)
    outsider = await identity(client, other, '林渡')
    assert (await client.get(path + '/' + outsider)).status_code == 404
    for patch in [
        {'target_id': outsider}, {'target_id': str(uuid4())}, {'source_id': None}, {'target_id': None},
        {'source_id': None, 'target_id': None}, {'target_id': change['source_id']}, {'category': 'social'},
        {'semantic': 'wears'}, {'semantic': 'relative', 'kinship_type': None}, {'confirmed_setting': False},
        {'semantic': 'parent', 'term': '哥哥'}, {'evidence': '哥哥'}, {'term': None, 'evidence': '哥哥'}, {'evidence': '  '}, {'scope': ''},
        {'blocked': True}, {'validity': 'invalid'}, {'positive': False}, {'target_id': 'chapter-participant'},
    ]:
        response = await client.post(path, json={**change, **patch})
        assert response.status_code in (404, 422), patch
        assert (await client.get(path + '/' + change['source_id'])).json()['data']['items'] == []


async def test_edit_and_rollback(studio):
    from app.schemas.studio.story_relations import RelationWrite
    from app.services.studio.story_identities import ProjectStoryGraph, ProjectStoryGraphReader, ProjectStoryGraphWriter

    client, sessions = studio
    path, change = await setup_relation(client)
    async with sessions() as db:
        graph = ProjectStoryGraph(db, path.split('/')[1])
        writer: ProjectStoryGraphWriter = graph
        reader: ProjectStoryGraphReader = graph
        receipt = await writer.save_relation(RelationWrite(**change))
        assert (await reader.relations(receipt.target_id)).items == [receipt]
        await db.rollback()
    assert (await client.get(path + '/' + change['target_id'])).json()['data']['items'] == []
    first = (await client.post(path, json=change)).raise_for_status().json()['data']
    assert first['id'] != str(receipt.id)
    assert (await client.post(path, json={**change, 'scope': '童年'})).status_code == 409
    edit = {**change, 'relation_id': first['id'], 'expected_revision': 1, 'request_id': str(uuid4()),
            'term': None, 'semantic': 'unspecified_kin', 'kinship_type': None, 'evidence': '两人确定为亲属'}
    updated = (await client.post(path, json=edit)).raise_for_status().json()['data']
    assert updated['id'] == first['id'] and updated['revision'] == 2 and updated['symmetric']
    assert (await client.post(path, json={**edit, 'request_id': str(uuid4())})).status_code == 409
    assert (await client.post(path, json=change)).json()['data'] == first
    for key in ('source_id', 'target_id'):
        assert (await client.get(path + '/' + change[key])).json()['data']['items'] == [updated]
