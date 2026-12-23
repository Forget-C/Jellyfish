"""Shared contacts through the public Studio API and authorized graph."""
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import identity, setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_periods(studio):
    client, _ = studio
    path, base = await setup_relation(client)
    first, team = base['source_id'], base['target_id']
    second = await identity(client, path.replace('story-relations', 'story-identities'), '白舟')

    async def join(person, start, end):
        body = dict(source_id=person, target_id=team, semantic='employed', position='队长',
                    condition='主线', scope='全剧', evidence='任命书', confirmed_setting=True,
                    expected_revision=0, request_id=str(uuid4()), start_year=start, end_year=end)
        return (await client.post(path, json=body)).raise_for_status().json()['data']

    early = await join(first, 1, 2)
    late = await join(first, 5, 8)
    unknown = await join(first, None, None)
    other = await join(second, 3, 7)
    query = dict(left=dict(identity=first, position='队长'), right=dict(identity=second, condition='主线'))

    async def find(**patch):
        return (await client.post(path + '/common', json=query | patch)).raise_for_status().json()['data']

    history = await find()
    assert len(history['items']) == 3 and all(item['time_status'] == 'historical' for item in history['items'])
    result = await find(simultaneous=True, year_from=2, year_to=6)
    rows = {item['left']['relation']['id']: item for item in result['items']}
    assert all(item['neighbor'] == team and item['right']['relation'] == other for item in rows.values())
    assert rows[early['id']]['time_status'] == 'disjoint'
    assert rows[unknown['id']]['time_status'] == 'unknown'
    match = rows[late['id']]
    assert (match['time_status'], match['year_from'], match['year_to']) == ('match', 5, 6)
    gap = await find(simultaneous=True, year_from=3, year_to=4)
    assert sorted(item['time_status'] for item in gap['items']) == ['disjoint', 'disjoint', 'unknown']
    assert (await find(left=dict(identity=first, position='医生')))['status'] == 'no_match'
    assert (await find()) == history

    from tests.test_story_withdrawal_mysql import toggle

    evidence = path.replace('story-relations', 'story-evidence/relation/') + late['id']
    facts = (await client.get(evidence)).json()['data']['items']
    end = next(item for item in facts if item['field'] == 'end_year')
    (await client.post(evidence + '/source', json=toggle(end))).raise_for_status()
    partial = await find(simultaneous=True, year_from=6, year_to=6)
    assert sorted(item['time_status'] for item in partial['items']) == ['disjoint', 'unknown', 'unknown']
    known = await find(simultaneous=True)
    assert [(item['year_from'], item['year_to']) for item in known['items'] if item['time_status'] == 'match'] == [(5, 5)]


async def test_authorized_pairs_and_continuation(studio):
    from fastapi import HTTPException

    from app.schemas.studio.common_neighbors import NeighborQuery
    from app.services.studio.relation_query import RelationAccess
    from app.services.studio.story_identities import ProjectStoryGraph

    client, sessions = studio
    path, change = await setup_relation(client)
    start, mid = change['source_id'], change['target_id']
    twin = await identity(client, path.replace('story-relations', 'story-identities'), '林渡')

    async def link(**patch):
        body = change | dict(request_id=str(uuid4())) | patch
        return (await client.post(path, json=body)).raise_for_status().json()['data']

    first = await link()
    await link(scope='童年')
    await link(target_id=twin)
    reverse = await link(source_id=mid, target_id=start, semantic='parent', term='父亲', evidence='收养证明')
    query = dict(left=dict(identity=start, semantic='older_sibling', direction='forward'),
                 right=dict(identity=start, semantic='parent', direction='reverse'), limit=1)

    async def find(**patch):
        return await client.post(path + '/common', json=query | patch)

    result = (await find()).raise_for_status().json()['data']
    assert result['status'] == 'more' and twin not in result['names']
    cursor = result['next_cursor']
    last = (await find(cursor=cursor)).raise_for_status().json()['data']
    assert last['status'] == 'complete'
    pairs = result['items'] + last['items']
    assert {pair['left']['relation']['scope'] for pair in pairs} == {'全剧', '童年'}
    assert all(pair['right'] == dict(reverse=True, relation=reverse) and pair['neighbor'] == mid for pair in pairs)
    assert (await find(cursor=cursor, simultaneous=True)).status_code == 409
    assert (await find(year_from=3, year_to=4)).status_code == 422
    assert (await find(simultaneous=True, year_from=4, year_to=3)).status_code == 422
    assert (await find(scan_limit=1)).json()['data']['status'] == 'limited'
    async with sessions() as db:
        graph = ProjectStoryGraph(db, path.split('/')[1])
        restricted = RelationAccess(identities=frozenset([start, twin]))
        hidden = await graph.common_neighbors(NeighborQuery(**query), access=restricted)
        assert hidden.status == 'no_match' and mid not in hidden.model_dump_json()
        with pytest.raises(HTTPException) as stale:
            await graph.common_neighbors(NeighborQuery(**query, cursor=cursor), access=restricted)
        assert stale.value.status_code == 409
    await link(scope='少年')
    assert (await find(cursor=cursor)).status_code == 409
    assert (await find(left=query['left'] | dict(scope='全剧'))).json()['data']['items'][0]['left']['relation'] == first
