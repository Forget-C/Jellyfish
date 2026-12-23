"""Independent studio clients observe only committed, project-local decisions."""
import asyncio
from uuid import uuid4

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.main import app
from tests.test_project_relations_mysql import identity, setup_relation, studio
from tests.test_story_merge_mysql import plan, post

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


@pytest_asyncio.fixture
async def editors(studio):
    client, _ = studio
    async with AsyncClient(transport=ASGITransport(app=app), base_url=client.base_url) as peer:
        yield client, peer


async def read(client, path):
    return (await client.get(path)).raise_for_status().json()['data']


async def test_recover_batch_after_competing_edits(editors):
    client, peer = editors
    path, seed = await setup_relation(client)
    changes = path.replace('story-relations', 'story-changes')
    undo = changes + '/undo'
    edge = await post(client, path, **seed)
    items = [dict(relation_id=edge['id'], scope='少年')]
    preview = await post(client, changes + '/preview', items=items)
    key = str(uuid4())
    command = dict(items=items, basis=preview['basis'], request_id=key)
    await identity(peer, path.replace('story-relations', 'story-identities'), '旁观者')
    first, replay = await asyncio.gather(*(post(editor, changes, **command) for editor in editors))
    assert first == replay and first['request_id'] == key
    assert [entry['change_id'] for entry in await read(peer, undo)] == [key]
    for endpoint in ('source_id', 'target_id'):
        assert (await read(peer, path + '/' + seed[endpoint]))['items'] == first['results']
    altered = dict(command, items=[dict(relation_id=edge['id'], unlink=True)])
    assert (await peer.post(changes, json=altered)).status_code == 409
    before = await read(client, undo + '/' + key)
    restore = dict(change_id=key, request_id=str(uuid4()), basis=before['basis'], selected=[edge['id']])
    revised = await post(peer, path, **dict(seed, relation_id=edge['id'], scope='成年',
                                           expected_revision=2, request_id=str(uuid4())))
    assert (await client.post(undo, json=restore)).status_code == 409
    assert (await client.post(changes, json=dict(command, request_id=str(uuid4())))).status_code == 409
    assert await post(peer, changes, **command) == first
    fresh = await read(client, undo + '/' + key)
    assert [(item['status'], item['current']) for item in fresh['items']] == [('choice', [revised])]
    for endpoint in ('source_id', 'target_id'):
        assert (await read(client, path + '/' + seed[endpoint]))['items'] == [revised]
    await identity(peer, path.replace('story-relations', 'story-identities'), '路人')
    restore.update(basis=fresh['basis'])
    # Discard the success response, then recover through the other client.
    (await client.post(undo, json=restore)).raise_for_status()
    recovered = await post(peer, undo, **restore)
    assert recovered['request_id'] == restore['request_id'] and recovered['change_id'] == key
    assert await read(client, undo) == []
    for endpoint in ('source_id', 'target_id'):
        restored, = (await read(peer, path + '/' + seed[endpoint]))['items']
        assert (restored['id'], restored['scope'], restored['revision']) == (edge['id'], edge['scope'], 4)


async def test_merge_rechecks_new_edge_and_independent_confirmation(editors):
    client, peer = editors
    path, seed = await setup_relation(client)
    people = path.replace('story-relations', 'story-identities')
    undo = path.replace('story-relations', 'story-changes/undo')
    keep = await identity(client, people, '江先生')
    source, target = seed['source_id'], seed['target_id']
    _, stale = await plan(client, people, keep, source)
    _, loop = await plan(client, people, source, target)
    await post(peer, path, **seed)
    for command in (stale, loop):
        assert (await client.post(people + '/merge', json=command)).status_code == 409
    blocked, _ = await plan(client, people, source, target)
    assert '自环' in str(blocked['blockers'])
    _, stale = await plan(client, people, keep, source)
    support = dict(seed, request_id=str(uuid4()), evidence='再次确认收养关系')
    confirmed = await post(peer, path, **support)
    assert (await client.post(people + '/merge', json=stale)).status_code == 409
    assert await read(client, undo) == []
    assert (await read(peer, path + '/' + keep))['items'] == []
    for endpoint in (source, target):
        edge, = (await read(peer, path + '/' + endpoint))['items']
        assert (edge['id'], edge['source_id'], edge['target_id']) == (confirmed['id'], source, target)
    _, command = await plan(client, people, keep, source)
    await identity(peer, people, '旁观者')
    receipt = await post(client, people + '/merge', **command)
    assert await post(peer, people + '/merge', **command) == receipt
    assert [entry['change_id'] for entry in await read(peer, undo)] == [command['request_id']]
    for endpoint in (keep, target):
        edge, = (await read(peer, path + '/' + endpoint))['items']
        assert (edge['id'], edge['source_id'], edge['target_id']) == (confirmed['id'], keep, target)
    evidence = path.replace('story-relations', 'story-evidence/relation/') + confirmed['id']
    facts = (await read(peer, evidence))['items']
    assert facts
    for fact in facts:
        assert len(fact['groups']) == 2
        assert {g['sources'][0]['request_id'] for g in fact['groups']} == {seed['request_id'], support['request_id']}


async def test_foreign_commands_are_indistinguishable_from_missing_targets(editors):
    owner, peer = editors
    path, seed = await setup_relation(owner)
    foreign, other = await setup_relation(peer)
    people = path.replace('story-relations', 'story-identities')
    outside = foreign.replace('story-relations', 'story-identities')
    undo = path.replace('story-relations', 'story-changes/undo')
    other_undo = foreign.replace('story-relations', 'story-changes/undo')
    keep = await identity(owner, people, '江先生')
    person = await read(owner, people + '/' + keep)
    decision = person['facts'][0]['decision_id']
    _, command = await plan(owner, people, keep, seed['source_id'])
    receipt = await post(owner, people + '/merge', **command)
    key = command['request_id']
    preview = await read(owner, undo + '/' + key)
    restore = dict(change_id=key, request_id=str(uuid4()), basis=preview['basis'], selected=[key])

    async def rejected(responses):
        actual, absent = await asyncio.gather(*responses)
        assert actual.status_code == absent.status_code == 404
        assert actual.json() == absent.json()

    missing = str(uuid4())
    await rejected(peer.post(foreign, json=dict(other, target_id=k)) for k in (keep, missing))
    await rejected(peer.get(outside + '/decisions/' + k) for k in (decision, missing))
    await rejected(peer.post(outside + '/merge', json=dict(command, keep=k)) for k in (keep, missing))
    await rejected(peer.get(other_undo + '/' + k) for k in (key, missing))
    await rejected(peer.post(other_undo, json=dict(restore, change_id=k)) for k in (key, missing))
    assert await read(peer, other_undo) == []
    assert (await read(peer, foreign + '/' + other['source_id']))['items'] == []
    assert await read(owner, undo + '/' + key) == preview
    assert await post(owner, people + '/merge', **command) == receipt
    assert await read(owner, people + '/decisions/' + decision) == person
