"""Shortest paths at the public project and permission boundaries."""
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import identity, setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_reverse_path(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    edge = (await client.post(path, json=change)).raise_for_status().json()['data']
    query = dict(identity=change['target_id'], peer=change['source_id'], direction='reverse')
    result = (await client.post(path + '/paths', json=query)).raise_for_status().json()['data']
    assert result['status'] == 'complete'
    assert result['paths'] == [[dict(relation=edge, reverse=True)]]
    assert result['names'] == {query['identity']: '林渡', query['peer']: '江涛'}


async def test_ties_limits_and_authority(studio):
    from app.schemas.studio.relation_paths import PathQuery
    from app.services.studio.story_identities import ProjectStoryGraph
    from app.services.studio.relation_query import RelationAccess
    from fastapi import HTTPException

    client, sessions = studio
    path, change = await setup_relation(client)
    people = path.replace('story-relations', 'story-identities')
    start, mid = change['source_id'], change['target_id']
    end = await identity(client, people, '白舟')

    async def link(source, target, **patch):
        body = change | dict(request_id=str(uuid4()), source_id=source, target_id=target) | patch
        return (await client.post(path, json=body)).raise_for_status().json()['data']['id']

    one = await link(start, mid)
    two = await link(start, mid, semantic='parent', term='父亲', evidence='江涛是林渡的父亲')
    last = await link(mid, end, evidence='林渡是白舟的哥哥')
    await link(mid, start, semantic='parent', term='父亲', evidence='林渡是江涛的父亲')
    query = dict(identity=start, peer=end, direction='forward')

    async def find(**patch):
        return (await client.post(path + '/paths', json=query | patch)).raise_for_status().json()['data']

    result = await find()
    assert result['status'] == 'complete'
    assert {tuple(step['relation']['id'] for step in steps) for steps in result['paths']} == {(one, last), (two, last)}
    assert len((await find(category='kinship', semantic='older_sibling'))['paths']) == 1
    for patch in [dict(hops=1), dict(category='social'), dict(direction='reverse'), dict(semantic='parent')]:
        assert (await find(**patch))['status'] == 'no_match'
    for patch, reason in [(dict(node_limit=1), 'nodes'), (dict(scan_limit=1), 'relations'), (dict(limit=1), 'paths')]:
        limited = await find(**patch)
        assert limited['status'] == 'limited' and limited['reason'] == reason
        assert len(limited['paths']) == int(reason == 'paths')
    for patch in [dict(hops=4), dict(peer=start), dict(node_limit=0), dict(limit=4), dict(scan_limit=1001)]:
        assert (await client.post(path + '/paths', json=query | patch)).status_code == 422
    async with sessions() as db:
        graph = ProjectStoryGraph(db, path.split('/')[1])
        restricted = RelationAccess(identities=frozenset([start, end]))
        assert (await graph.paths(PathQuery(**query), access=restricted)).status == 'no_match'
        with pytest.raises(HTTPException) as denied:
            await graph.paths(PathQuery(**query), access=RelationAccess(identities=frozenset([start])))
        assert denied.value.status_code == 403
    assert (await find()) == result

    # A dispute on the last hop blocks both paths without deleting either first hop.
    url = path.replace('story-relations', 'story-evidence/relation/') + last
    fact = (await client.get(url)).json()['data']['items'][0]
    review = dict(request_id=str(uuid4()), fact_id=fact['id'], action='conflict',
                  reason='收养从未成立', scope='全剧', expected_count=0)
    (await client.post(url + '/review', json=review)).raise_for_status()
    blocked = await find()
    assert blocked['status'] == 'no_match' and blocked['basis'] != result['basis']
    assert len((await find(peer=mid))['paths']) == 2


async def test_dense_parallel_paths(studio):
    """100 edges per hop give 1,000,000 distinct three-step shortest paths."""
    import tracemalloc

    from app.schemas.studio.relation_paths import PathQuery
    from app.services.studio.story_identities import ProjectStoryGraph

    client, sessions = studio
    path, change = await setup_relation(client)
    people = path.replace('story-relations', 'story-identities')
    chain = [change['source_id'], change['target_id'], await identity(client, people, '白舟'),
             await identity(client, people, '任晴')]
    for source, target in zip(chain, chain[1:]):
        for i in range(100):
            body = change | dict(request_id=str(uuid4()), source_id=source, target_id=target,
                                 scope=f'第{i}幕', evidence='共同出处的独立设定')
            (await client.post(path, json=body)).raise_for_status()

    async with sessions() as db:
        graph = ProjectStoryGraph(db, path.split('/')[1])
        query = PathQuery(identity=chain[0], peer=chain[-1], direction='forward', limit=1)
        tracemalloc.start()
        try:
            result = await graph.paths(query)
            _, peak = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        print('Path query peak bytes:', peak)
        # Even retaining only one 8-byte reference per possible path would exceed this.
        assert peak < 8_000_000
        assert result.reason == 'paths' and len(result.paths) == 1
        assert [str(step.relation.target_id) for step in result.paths[0]] == chain[1:]
        limited = await graph.paths(query.model_copy(update={'scan_limit': 201}))
        assert limited.reason == 'relations' and len(limited.paths[0]) == 3


async def test_whole_path_periods(studio):
    from app.schemas.studio.relation_paths import PathQuery
    from app.services.studio.story_identities import ProjectStoryGraph

    client, sessions = studio
    path, change = await setup_relation(client)
    people = path.replace('story-relations', 'story-identities')
    a, b = change['source_id'], change['target_id']
    c, d = await identity(client, people, '白舟'), await identity(client, people, '任晴')

    async def link(source, target, start=None, end=None):
        body = change | dict(request_id=str(uuid4()), source_id=source, target_id=target,
                             start_year=start, end_year=end, evidence=f'兄弟关系 {start} 至 {end}')
        return (await client.post(path, json=body)).raise_for_status().json()['data']

    query = dict(identity=a, peer=d, direction='forward')

    async def find(**patch):
        async with sessions() as db:
            graph = ProjectStoryGraph(db, path.split('/')[1])
            return await graph.paths(PathQuery(**query, simultaneous=True, **patch))

    await link(a, b, 1, 2)
    second = await link(b, c, 2, 3)
    last = await link(c, d, 3, 4)
    history = (await client.post(path + '/paths', json=query)).json()['data']
    assert len(history['paths']) == 1
    assert (await find()).status == 'no_match'

    await link(a, c, 1, 2)
    unknown = await link(a, d)
    undecided = await find()
    assert undecided.status == 'complete' and not undecided.paths
    assert undecided.uncertain_paths[0][0].relation.model_dump(mode='json') == unknown

    late = await link(a, b, 3, 5)
    parallel = await link(a, b, 3, 6)
    result = await find(year_from=3, year_to=4)
    assert result.status == 'complete' and len(result.uncertain_paths) == 1
    assert [(p.year_from, p.year_to) for p in result.periods] == [(3, 3), (3, 3)]
    assert {tuple(str(step.relation.id) for step in steps) for steps in result.paths} == {
        (edge['id'], second['id'], last['id']) for edge in (late, parallel)}
    assert not (await find(year_from=4, year_to=5)).paths
    limited = await find(limit=1)
    assert limited.reason == 'paths' and len(limited.paths) == 1 and not limited.uncertain_paths
    assert (await find(node_limit=1)).reason == 'nodes'
    for patch in [dict(year_from=3), dict(year_from=4, year_to=3), dict(cursor='old'),
                  dict(year_from=1, year_to=2, simultaneous=False)]:
        body = query | dict(simultaneous=True) | patch
        assert (await client.post(path + '/paths', json=body)).status_code == 422
