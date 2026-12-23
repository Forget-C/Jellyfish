"""Role decisions through project routes on isolated MySQL."""
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import identity, project, setup_relation, studio
from tests.test_story_merge_mysql import post

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_reassign(studio):
    client, _ = studio
    relations, seed = await setup_relation(client)
    path = relations.replace('story-relations', 'story-identities')
    owner, other = seed['source_id'], seed['target_id']
    current = (await client.get(path + '/' + owner)).json()['data']
    before = await post(client, path, identity_id=owner, attributes=current['attributes'],
                        expected_revision=1, request_id=str(uuid4()),
                        role=dict(name='少年', stage='成名前', traits=['长发'], evidence='手稿', confirmation='confirmed'))
    role, = before['roles']
    url = path + '/role-change'
    body = dict(action='move', owner=owner, role=role['id'], target=other)
    foreign = await identity(client, await project(client), '外人')
    for invalid in (foreign, owner):
        assert (await client.post(url + '/preview', json={**body, 'target': invalid})).status_code in (404, 422)
    plan = await post(client, url + '/preview', **body)
    command = dict(**body, basis=plan['basis'], choices={item['key']: 'target' for item in plan['items']},
                   request_id=str(uuid4()))
    edge = await post(client, relations, **seed)
    assert (await client.post(url, json=command)).status_code == 409
    assert (await client.get(path + '/' + owner)).json()['data'] == before
    plan = await post(client, url + '/preview', **body)
    command['basis'] = plan['basis']
    assert (await client.post(url, json=command)).status_code == 422
    command['choices'][edge['id']] = 'pending'
    receipt = await post(client, url, **command)
    assert await post(client, url, **command) == receipt
    assert (await client.get(path + '/' + owner)).json()['data']['roles'] == []
    moved, = (await client.get(path + '/' + other)).json()['data']['roles']
    assert moved['id'] == role['id'] and moved['identity_id'] == other
    assert moved['traits'] == ['长发'] and moved['notes'][0]['pending']
    assert moved['notes'][0]['evidence'] == seed['evidence']
    assert (await client.get(relations + '/' + owner)).json()['data']['items'] == [edge]
