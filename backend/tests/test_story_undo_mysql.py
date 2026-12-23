"""Undo through the public project boundary, including receipt replay and provenance."""
import asyncio
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import identity, setup_relation, studio
from tests.test_story_merge_mysql import plan, post

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_undo_batch(studio):
    client, _ = studio
    path, seed = await setup_relation(client)
    changes = path.replace('story-relations', 'story-changes')
    undo = changes + '/undo'
    a, b, c = [await post(client, path, **{**seed, 'scope': scope, 'request_id': str(uuid4())})
               for scope in '甲乙丙']
    items = [{'relation_id': a['id'], 'scope': '丁'}, {'relation_id': b['id'], 'unlink': True}]
    batch = await post(client, changes + '/preview', items=items)
    key = str(uuid4())
    await post(client, changes, request_id=key, items=items, basis=batch['basis'])
    assert (await client.get(undo)).json()['data'][0]['change_id'] == key
    url = undo + '/' + key
    other, _ = await setup_relation(client)
    assert (await client.get(other.replace('story-relations', 'story-changes/undo/') + key)).status_code == 404
    preview = (await client.get(url)).json()['data']
    command = dict(request_id=str(uuid4()), change_id=key, basis=preview['basis'], selected=[a['id'], b['id']])
    for edge, revision, scope in [(a, 2, '戊'), (c, 1, '己')]:
        await post(client, path, **{**seed, 'scope': scope, 'request_id': str(uuid4()),
                                    'expected_revision': revision, 'relation_id': edge['id']})
    assert (await client.post(undo, json=command)).status_code == 409
    preview = (await client.get(url)).json()['data']
    assert [item['status'] for item in preview['items']] == ['choice', 'ready']
    command.update(basis=preview['basis'], selected=[b['id']])
    first, replay = await asyncio.gather(*(post(client, undo, **command) for _ in range(2)))
    assert first == replay
    assert (await client.get(undo)).json()['data'] == []
    assert (await client.post(undo, json={**command, 'selected': [a['id']]})).status_code == 409
    rows = (await client.get(path + '/' + seed['target_id'])).json()['data']['items']
    assert {row['scope'] for row in rows} == {'乙', '戊', '己'}
    evidence = path.replace('story-relations', 'story-evidence/relation/') + b['id']
    assert [d['request_id'] for d in (await client.get(evidence)).json()['data']['decisions']] == [b['request_id']]


@pytest.mark.parametrize('operation', ['merge', 'split'])
async def test_restore_ownership(studio, operation):
    client, _ = studio
    path, seed = await setup_relation(client)
    people = path.replace('story-relations', 'story-identities')
    undo = path.replace('story-relations', 'story-changes/undo')
    evidence = path.replace('story-relations', 'story-evidence/identity/')
    original = seed['source_id']
    peer = await identity(client, people, '另一位')
    edge = await post(client, path, **seed)
    before = (await client.get(evidence + peer)).json()['data']['items']
    if operation == 'merge':
        _, command = await plan(client, people, peer, original)
        await post(client, people + '/merge', **command)
        moved = peer
    else:
        split = path.replace('story-relations', 'story-splits')
        preview = await post(client, split + '/preview', identity_id=original)
        command = dict(identity_id=original, retain=1, names=['一', '二'], request_id=str(uuid4()),
                       basis=preview['basis'], assignments={edge['id']: 0})
        moved = (await post(client, split, **command))['results'][0]['id']
    key = command['request_id']
    preview = (await client.get(undo + '/' + key)).raise_for_status().json()['data']
    assert preview['items'][0]['status'] == 'ready'
    await post(client, undo, request_id=str(uuid4()), change_id=key, basis=preview['basis'], selected=[key])
    assert (await client.get(path + '/' + original)).json()['data']['items'][0]['id'] == edge['id']
    assert (await client.get(evidence + peer)).json()['data']['items'] == before
    assert (await client.get(people + '/' + moved)).json()['data']['merged_into'] == (
        original if operation == 'split' else None)


async def test_recheck_distinctions_and_reject_changed_ownership(studio):
    client, _ = studio
    path, seed = await setup_relation(client)
    people = path.replace('story-relations', 'story-identities')
    undo = path.replace('story-relations', 'story-changes/undo')
    evidence = path.replace('story-relations', 'story-evidence/identity/')
    a, b = seed['source_id'], seed['target_id']
    c = await identity(client, people, '保留')
    fact = (await client.get(evidence + a)).json()['data']['items'][0]
    await post(client, evidence + a + '/review', action='distinct', peer_id=b, fact_id=fact['id'],
               expected_count=0, request_id=str(uuid4()), reason='同场', scope='项目设定')
    for stale in [False, True]:
        _, command = await plan(client, people, c, a)
        await post(client, people + '/merge', **command)
        key = command['request_id']
        preview = (await client.get(undo + '/' + key)).raise_for_status().json()['data']
        restore = dict(request_id=str(uuid4()), change_id=key, basis=preview['basis'], selected=[key])
        if stale:
            await post(client, path, **{**seed, 'source_id': c})
            assert (await client.post(undo, json=restore)).status_code == 409
            updated = (await client.get(undo + '/' + key)).json()['data']
            assert updated['items'][0]['status'] == 'blocked'
            assert len(updated['items'][0]['current']) == 1
        else:
            await post(client, undo, **restore)
            assert (await client.get(evidence + a)).json()['data']['distinctions'][0]['peer_id'] == b
            assert not (await client.get(evidence + c)).json()['data']['distinctions']


async def test_project_undo_capacity(studio):
    client, _ = studio

    async def get(url):
        return (await client.get(url)).raise_for_status().json()['data']

    async def keys(url):
        return [row['change_id'] for row in await get(url)]

    path, seed = await setup_relation(client)
    people = path.replace('story-relations', 'story-identities')
    changes = path.replace('story-relations', 'story-changes')
    undo = changes + '/undo'
    evidence = path.replace('story-relations', 'story-evidence/identity/')
    old, peer = seed['source_id'], seed['target_id']
    keep = await identity(client, people, '保留')
    before = await get(people + '/' + old)
    fact = (await get(evidence + old))['items'][0]
    await post(client, evidence + old + '/review', action='distinct', peer_id=peer, fact_id=fact['id'],
               expected_count=0, request_id=str(uuid4()), reason='同场', scope='项目设定')
    _, merge = await plan(client, people, keep, old)
    receipt = await post(client, people + '/merge', **merge)
    first = receipt['request_id']
    proof = await get(evidence + keep)
    assert proof['distinctions'][0]['peer_id'] == peer
    preview = await get(undo + '/' + first)
    assert preview['items'][0]['status'] == 'ready'
    stale = dict(request_id=str(uuid4()), change_id=first, basis=preview['basis'], selected=[first])

    async def revise(url, edge, scope):
        items = [dict(relation_id=edge, scope=scope)]
        proposal = await post(client, url + '/preview', items=items)
        return await post(client, url, request_id=str(uuid4()), items=items, basis=proposal['basis'])

    source = await identity(client, people, '独立端点')
    edge = await post(client, path, **{**seed, 'source_id': source})
    ids = [first]
    for i in range(1, 30):
        ids.append((await revise(changes, edge['id'], str(i)))['request_id'])
    assert await keys(undo) == ids[::-1]
    other, setting = await setup_relation(client)
    foreign = other.replace('story-relations', 'story-changes')
    another = await post(client, other, **setting)
    second = await revise(foreign, another['id'], '第二幕')
    assert (await client.get(foreign + '/undo/' + first)).status_code == 404
    assert (await client.post(foreign + '/undo', json=stale)).status_code == 404

    normal = await identity(client, people, '普通新增')
    await post(client, people, request_id=str(uuid4()), identity_id=normal, expected_revision=1,
               attributes=dict(display_name='普通改名', kind='person'))
    assert await post(client, people + '/merge', **merge) == receipt
    items = [dict(relation_id=edge['id'], unlink=True)]
    await post(client, changes + '/preview', items=items)
    assert (await client.post(changes, json=dict(request_id=str(uuid4()), items=items, basis={}))).status_code == 409
    assert await keys(undo) == ids[::-1]
    assert await get(undo + '/' + first) == preview
    newest = await revise(changes, edge['id'], '终幕')
    latest = newest['request_id']
    assert await keys(undo) == [latest, *ids[:0:-1]]
    assert await keys(foreign + '/undo') == [second['request_id']]
    assert (await client.get(undo + '/' + first)).status_code == 404
    denied = await client.post(undo, json=stale)
    assert denied.status_code == 404 and '手工' in denied.text
    assert await post(client, people + '/merge', **merge) == receipt
    history = await get(people + '/' + old)
    assert history['merged_into'] == keep and history['attributes'] == before['attributes']
    assert await get(people + '/' + keep) == receipt['result']
    assert await get(evidence + keep) == proof
    edit = dict(request_id=str(uuid4()), expected_revision=0, identity_id=old,
                attributes=dict(display_name='手工修订', kind='person'))
    assert (await client.post(people, json=edit)).status_code == 404
    edit.update(identity_id=keep, expected_revision=receipt['result']['revision'])
    await post(client, people, **edit)
    assert (await get(people + '/' + keep))['attributes']['display_name'] == '手工修订'
    available = await get(undo + '/' + latest)
    await post(client, undo, request_id=str(uuid4()), change_id=latest, basis=available['basis'], selected=[edge['id']])
    assert (await get(path + '/' + source))['items'][0]['scope'] == '29'
    assert await keys(undo) == ids[:0:-1]


async def test_expiry_preserves_unassigned_split_evidence(studio):
    client, _ = studio
    path, seed = await setup_relation(client)
    changes = path.replace('story-relations', 'story-changes')
    queue = path.replace('story-relations', 'story-evidence/queue')
    split = path.replace('story-relations', 'story-splits')
    people = path.replace('story-relations', 'story-identities')

    async def pending_split():
        person = await post(client, people, request_id=str(uuid4()), expected_revision=0,
                            attributes=dict(display_name='甲', kind='person', origin='南方'))
        fact = next(f for f in person['facts'] if f['field'] == 'origin')
        proposal = await post(client, split + '/preview', identity_id=person['id'])
        receipt = await post(client, split, request_id=str(uuid4()), identity_id=person['id'],
                             names=['甲一', '甲二'], retain=0, assignments={fact['id']: None}, basis=proposal['basis'])
        return receipt['request_id'], fact['id']

    async def unassigned():
        rows = (await client.get(queue)).raise_for_status().json()['data']
        return {row['id']: row['unassigned'] for row in rows if 'split' in row['reasons']}

    first, fact = await pending_split()
    assert await unassigned() == {first: [fact]}
    edge = await post(client, path, **seed)
    for i in range(29):
        items = [dict(relation_id=edge['id'], scope=str(i))]
        proposal = await post(client, changes + '/preview', items=items)
        await post(client, changes, request_id=str(uuid4()), items=items, basis=proposal['basis'])
    latest, other = await pending_split()
    assert await unassigned() == {first: [fact], latest: [other]}
    undo = changes + '/undo'
    preview = (await client.get(undo + '/' + latest)).raise_for_status().json()['data']
    await post(client, undo, request_id=str(uuid4()), change_id=latest, basis=preview['basis'], selected=[latest])
    assert await unassigned() == {first: [fact]}
