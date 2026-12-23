"""Project-scoped identity corrections through the public API."""
import asyncio
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import identity, project, setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def post(client, path, **body):
    return (await client.post(path, json=body)).raise_for_status().json()['data']


async def plan(client, path, keep, absorb):
    body = dict(keep=keep, absorb=absorb)
    preview = await post(client, path + '/merge/preview', **body)
    return preview, dict(**body, request_id=str(uuid4()), basis=preview['basis'],
                         choices=dict.fromkeys(preview['conflicts'], 'keep'))


async def test_merge(studio):
    client, _ = studio
    path = await project(client)
    async def person(name):
        return await post(client, path, request_id=str(uuid4()), expected_revision=0,
                          attributes=dict(display_name=name, kind='person', aliases=[name, '同行']))
    a, b = await person('小江'), await person('江涛')
    preview, command = await plan(client, path, a['id'], b['id'])
    assert preview['conflicts'] == ['display_name']
    assert len((await client.get(path)).json()['data']['items']) == 2
    assert (await client.post(path + '/merge', json={**command, 'choices': {}})).status_code == 409
    command['choices']['display_name'] = 'absorb'
    receipt, repeated = await asyncio.gather(*(post(client, path + '/merge', **command) for _ in range(2)))
    assert receipt == repeated
    current, = (await client.get(path)).json()['data']['items']
    assert current == receipt['result'] and current['id'] == a['id']
    assert current['attributes']['aliases'] == ['小江', '同行', '江涛']
    assert current['attributes']['display_name'] == '江涛'
    old = (await client.get(path + '/' + b['id'])).json()['data']
    assert old['merged_into'] == a['id'] and old['attributes'] == b['attributes']
    evidence = path.replace('story-identities', 'story-evidence/identity/') + a['id']
    facts = (await client.get(evidence)).json()['data']['items']
    shared = next(item for item in facts if item['value'] == '同行')
    assert {g['sources'][0]['request_id'] for g in shared['groups']} == {a['request_id'], b['request_id']}


async def test_distinct_survives_both_sides_merging(studio):
    client, _ = studio
    path = await project(client)
    a, b, c, d = [await identity(client, path, name) for name in '甲乙丙丁']
    evidence = path.replace('story-identities', 'story-evidence/identity/')
    fact = (await client.get(evidence + a)).json()['data']['items'][0]
    await post(client, evidence + a + '/review', action='distinct', peer_id=b, fact_id=fact['id'],
               expected_count=0, request_id=str(uuid4()), reason='二人同场', scope='项目设定')
    for keep, absorb in [(c, a), (d, b)]:
        _, command = await plan(client, path, keep, absorb)
        await post(client, path + '/merge', **command)
    preview, command = await plan(client, path, c, d)
    assert {item['id'] for item in preview['previous']} == {a, b}
    assert '明确区分' in str(preview['blockers'])
    assert (await client.post(path + '/merge', json=command)).status_code == 409
    assert len((await client.get(path)).json()['data']['items']) == 2


async def test_incident_edges_and_stale_scope(studio):
    client, _ = studio
    relations, seed = await setup_relation(client)
    path = relations.replace('story-relations', 'story-identities')
    a, b = seed['source_id'], seed['target_id']
    c = await identity(client, path, '江先生')
    first = await post(client, relations, **seed)
    loop, command = await plan(client, path, a, b)
    assert '自环' in str(loop['blockers'])
    assert (await client.post(path + '/merge', json=command)).status_code == 409
    _, stale = await plan(client, path, a, c)
    other = {**seed, 'source_id': c, 'request_id': str(uuid4())}
    await post(client, relations, **other)
    assert (await client.post(path + '/merge', json=stale)).status_code == 409
    separate = await post(client, relations, **{**other, 'scope': '少年', 'request_id': str(uuid4())})
    preview, command = await plan(client, path, a, c)
    assert len(preview['relations']) == 3
    await identity(client, path, '无关身份')
    await post(client, path + '/merge', **command)
    rows = (await client.get(relations + '/' + b)).json()['data']['items']
    assert {r['id'] for r in rows} == {first['id'], separate['id']}
    assert all(r['source_id'] == a for r in rows)
    for row in rows:
        url = relations.replace('story-relations', 'story-evidence/relation/') + row['id']
        items = (await client.get(url)).json()['data']['items']
        expected = {seed['request_id'], other['request_id']} if row['scope'] == '全剧' else {separate['request_id']}
        for item in items:
            assert {g['sources'][0]['request_id'] for g in item['groups']} == expected


async def test_withdrawn_source_stays_withdrawn(studio):
    client, _ = studio
    path = await project(client)
    a, b, c = [await identity(client, path, name) for name in '甲乙丙']
    evidence = path.replace('story-identities', 'story-evidence/identity/')
    url = evidence + b
    fact = (await client.get(url)).json()['data']['items'][0]
    original = fact['groups'][0]['sources'][0]
    other = (await client.get(path + '/' + c)).json()['data']['request_id']
    await post(client, url, request_id=str(uuid4()), fact_id=fact['id'], stance='support',
               sources=[dict(kind='identity', request_id=other)])
    await post(client, url + '/source', request_id=str(uuid4()), fact_id=fact['id'],
               source=original, withdrawn=True, expected_count=0)
    _, command = await plan(client, path, a, b)
    await post(client, path + '/merge', **command)
    merged = (await client.get(evidence + a)).json()['data']['items'][0]
    assert len(merged['groups']) == 3
    assert merged['withdrawn'] == [original]


async def test_shared_source_disagreement_rolls_back_redirects(studio):
    client, _ = studio
    relations, seed = await setup_relation(client)
    path = relations.replace('story-relations', 'story-identities')
    a, b = seed['source_id'], seed['target_id']
    c = await identity(client, path, '江先生')
    peer = (await client.get(path + '/' + b)).json()['data']
    common = dict(kind='identity', request_id=peer['request_id'])
    for source in [a, c]:
        edge = await post(client, relations, **{**seed, 'source_id': source, 'request_id': str(uuid4())})
        url = relations.replace('story-relations', 'story-evidence/relation/') + edge['id']
        fact = (await client.get(url)).json()['data']['items'][0]
        await post(client, url, request_id=str(uuid4()), fact_id=fact['id'], stance='support', sources=[common])
        if source == c:
            await post(client, url + '/source', request_id=str(uuid4()), fact_id=fact['id'],
                       source=common, withdrawn=True, expected_count=0)
    before, command = await plan(client, path, a, c)
    assert (await client.post(path + '/merge', json=command)).status_code == 409
    after, _ = await plan(client, path, a, c)
    assert after == before
    assert len((await client.get(relations + '/' + b)).json()['data']['items']) == 2
    assert (await client.post(path + '/merge/preview', json=dict(keep=a, absorb=a))).status_code == 422
    outsider = await identity(client, await project(client), '外人')
    assert (await client.post(path + '/merge/preview', json=dict(keep=a, absorb=outsider))).status_code == 404
