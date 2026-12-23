"""Exercise both graph readers over the same authorized project decisions."""
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.schemas.studio.common_neighbors import NeighborQuery
from app.schemas.studio.relation_paths import PathQuery
from app.schemas.studio.story_relations import DirectQuery
from app.services.studio.relation_query import RelationAccess
from app.services.studio.story_identities import ProjectStoryGraph, ProjectStoryGraphReader
from tests.test_project_relations_mysql import identity, setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def compare_reads(sql: ProjectStoryGraphReader, local: ProjectStoryGraphReader, a, b, c):
    """Compare whole receipts, preserving step order and associations with periods."""
    query = NeighborQuery(left=dict(identity=a, direction='forward', semantic='older_sibling'),
                          right=dict(identity=c, direction='reverse', category='kinship'),
                          simultaneous=True)
    expected = await sql.common_neighbors(query)
    assert {item.time_status for item in expected.items} == {'unknown', 'disjoint', 'match'}
    actual = await local.common_neighbors(query)
    for result in (expected, actual):
        result.items.sort(key=lambda pair: (pair.neighbor, pair.left.relation.id, pair.right.relation.id))
    assert actual == expected
    same = NeighborQuery(left=query.left, right=dict(identity=a, direction='reverse'), limit=1)
    while True:
        page = await sql.common_neighbors(same)
        assert await local.common_neighbors(same) == page
        if not page.next_cursor:
            break
        same.cursor = page.next_cursor

    path = PathQuery(identity=a, peer=c, direction='forward')
    for patch, status in [({}, 'complete'), ({'simultaneous': True}, 'complete'),
                          ({'hops': 1}, 'no_match'), ({'limit': 1}, 'limited'),
                          ({'scan_limit': 1}, 'limited'), ({'node_limit': 1}, 'limited')]:
        request = path.model_copy(update=patch)
        expected = await sql.paths(request)
        actual = await local.paths(request)
        assert expected.status == status
        if not patch:
            assert len(expected.paths) == 3
        if patch.get('simultaneous'):
            assert len(expected.paths) == len(expected.uncertain_paths) == 1
        for result in (expected, actual):
            result.paths.sort(key=lambda steps: tuple(step.relation.id for step in steps))
        assert actual == expected
    access = RelationAccess(identities=frozenset([a, c]))
    hidden = await local.paths(path, access=access)
    assert hidden == await sql.paths(path, access=access)
    assert hidden.status == 'no_match' and b not in hidden.model_dump_json()
    assert await local.paths(path) == await sql.paths(path)


async def test_local_adjacency(studio):
    client, sessions = studio
    url, change = await setup_relation(client)
    a, b = change['source_id'], change['target_id']
    c = await identity(client, url.replace('story-relations', 'story-identities'), '林渡')

    async def link(source, target, start=None, end=None):
        body = change | dict(source_id=source, target_id=target, request_id=str(uuid4()),
                             start_year=start, end_year=end, evidence=f'设定 {start} 至 {end}')
        return (await client.post(url, json=body)).raise_for_status().json()['data']

    await link(a, b, 1, 2)
    await link(a, b, 3, 5)
    await link(a, b)
    await link(b, c, 4, 6)
    await link(b, a, 2, 4)
    direct = DirectQuery(identity=a, direction='forward', limit=1)
    async with sessions() as db:
        graph = ProjectStoryGraph(db, url.split('/')[1])
        with graph.local_reader() as local:
            from app.schemas.studio.story_evidence import EvidenceQuery

            page = await local.query_relations(direct)
            for kind, key in [('identity', a), ('relation', page.items[0].id)]:
                query = EvidenceQuery(kind=kind, subject_id=key)
                expected = await graph.evidence(query)
                assert expected.items and expected.decisions
                assert await local.evidence(query) == expected
            for reader in (graph, local):
                with pytest.raises(HTTPException) as missing:
                    await reader.evidence(EvidenceQuery(kind='identity', subject_id=uuid4()))
                assert missing.value.status_code == 404
            assert page == await graph.query_relations(direct)
            page.items[0].scope = '不能影响另一次查证'
            assert await local.query_relations(direct) == await graph.query_relations(direct)
            second = direct.model_copy(update={'cursor': page.next_cursor})
            assert await local.query_relations(second) == await graph.query_relations(second)
            await compare_reads(graph, local, a, b, c)
            await db.commit()
            await link(a, b, 6, 8)
            with pytest.raises(HTTPException) as stale:
                await local.query_relations(second)
            assert stale.value.status_code == 409
            assert await local.query_relations(direct) == await graph.query_relations(direct)
