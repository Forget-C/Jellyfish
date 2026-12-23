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
