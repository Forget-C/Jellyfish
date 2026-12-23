"""Bounded direct reads through studio and the authorized graph reader."""
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_direct_filters(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    receipt = (await client.post(path, json=change)).raise_for_status().json()['data']
    query = dict(identity=change['target_id'], peer=change['source_id'], direction='reverse',
                 semantic='older_sibling', category='kinship')
    response = await client.post(path + '/query', json=query)
    data = response.raise_for_status().json()['data']
    assert data['items'] == [receipt] and data['status'] == 'complete'
    assert data['names'] == {change['source_id']: '江涛', change['target_id']: '林渡'}
    for patch in [dict(direction='forward'), dict(semantic='parent'), dict(category='social')]:
        empty = (await client.post(path + '/query', json=query | patch)).raise_for_status().json()['data']
        assert empty['status'] == 'no_match' and not empty['items']
    for patch in [dict(limit=21), dict(direction='unknown'), dict(scan_limit=0), dict(semantic='unknown')]:
        assert (await client.post(path + '/query', json=query | patch)).status_code == 422
    assert (await client.post(path + '/query', json=query | dict(peer=str(uuid4())))).status_code == 404


async def test_pages_and_authority(studio):
    from app.schemas.studio.story_relations import DirectQuery
    from app.services.studio.story_identities import ProjectStoryGraph
    from app.services.studio.relation_query import RelationAccess
    from fastapi import HTTPException

    client, sessions = studio
    path, change = await setup_relation(client)
    receipts = [(await client.post(path, json=change | dict(request_id=str(uuid4()), scope=scope)))
                .raise_for_status().json()['data'] for scope in ['少年', '成年']]
    request = dict(identity=change['source_id'], limit=1)
    endpoint = path + '/query'
    first = (await client.post(endpoint, json=request)).raise_for_status().json()['data']
    assert first['status'] == 'more' and first['basis']
    continuation = request | dict(cursor=first['next_cursor'])
    last = (await client.post(endpoint, json=continuation)).raise_for_status().json()['data']
    assert last['status'] == 'complete' and last['basis'] == first['basis']
    assert sorted(first['items'] + last['items'], key=lambda x: x['id']) == sorted(receipts, key=lambda x: x['id'])
    limited = (await client.post(endpoint, json=request | dict(scan_limit=1))).json()['data']
    assert limited['status'] == 'limited' and not limited['next_cursor'] and limited['items'] == first['items']
    assert (await client.post(endpoint, json=continuation | dict(category='kinship'))).status_code == 409
    async with sessions() as db:
        graph = ProjectStoryGraph(db, path.split('/')[1])
        scope = RelationAccess(identities=frozenset([change['source_id']]))
        assert (await graph.query_relations(DirectQuery(**request), access=scope)).status == 'no_match'
        with pytest.raises(HTTPException) as stale:
            await graph.query_relations(DirectQuery(**continuation), access=scope)
        assert stale.value.status_code == 409
        with pytest.raises(HTTPException) as denied:
            await graph.query_relations(DirectQuery(**continuation), access=RelationAccess(identities=frozenset()))
        assert denied.value.status_code == 403
    edit = change | dict(request_id=str(uuid4()), relation_id=receipts[0]['id'], expected_revision=1, scope='全剧')
    (await client.post(path, json=edit)).raise_for_status()
    assert (await client.post(endpoint, json=continuation)).status_code == 409
