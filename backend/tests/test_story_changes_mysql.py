"""One explicit preview covers all facts replaced by each relation decision."""
import asyncio
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_change_and_unlink(studio):
    client, _ = studio
    path, change = await setup_relation(client)

    async def post(url, body):
        return (await client.post(url, json=body)).raise_for_status().json()['data']

    a, b, c = [await post(path, {**change, 'scope': scope, 'request_id': str(uuid4())})
               for scope in ('童年', '成年', '老年')]
    batch = path.replace('story-relations', 'story-changes')
    proposal = {'items': [{'relation_id': a['id'], 'scope': '少年'}, {'relation_id': b['id'], 'unlink': True}]}
    preview = await post(batch + '/preview', proposal)
    assert preview['items'][0]['before'] == a
    assert len(preview['items'][1]['facts']) == 4
    command = {**proposal, 'basis': preview['basis'], 'request_id': str(uuid4())}
    assert (await client.post(batch, json={**command, 'items': proposal['items'][:1]})).status_code == 409
    current = path + '/' + change['target_id']
    assert len((await client.get(current)).json()['data']['items']) == 3
    receipt, replay = await asyncio.gather(post(batch, command), post(batch, command))
    assert receipt == replay
    assert receipt['originals'] == [a, b]
    assert (await client.post(batch, json={**command, 'items': proposal['items'][:1]})).status_code == 409
    rows = (await client.get(current)).json()['data']['items']
    assert c in rows and sorted(row['scope'] for row in rows) == ['少年', '老年']


async def test_rollback_guard_and_independent_edits(studio):
    client, _ = studio
    path, change = await setup_relation(client)

    async def save(scope, **patch):
        body = {**change, 'request_id': str(uuid4()), 'scope': scope, **patch}
        return (await client.post(path, json=body)).raise_for_status().json()['data']

    a, b, c = [await save(scope) for scope in ('童年', '成年', '老年')]
    batch = path.replace('story-relations', 'story-changes')
    unlink = {'relation_id': a['id'], 'unlink': True}
    edit = {'relation_id': b['id'], 'scope': '老年'}

    async def command(items):
        preview = (await client.post(batch + '/preview', json={'items': items})).raise_for_status().json()['data']
        return {'items': items, 'basis': preview['basis'], 'request_id': str(uuid4())}

    for items in ([], [unlink, unlink], [{**unlink, 'scope': '少年'}], [{**edit, 'scope': ' '}]):
        assert (await client.post(batch + '/preview', json={'items': items})).status_code == 422
    other, _ = await setup_relation(client)
    assert (await client.post(other.replace('story-relations', 'story-changes/preview'),
                              json={'items': [unlink]})).status_code == 404
    conflict = await command([unlink, edit])
    assert (await client.post(batch, json=conflict)).status_code == 409
    current = path + '/' + change['source_id']
    assert len((await client.get(current)).json()['data']['items']) == 3
    edit['scope'] = '少年'
    stale = await command([unlink, edit])
    await save('中年', relation_id=b['id'], expected_revision=1)
    assert (await client.post(batch, json=stale)).status_code == 409
    stale = await command([unlink])
    evidence = path.replace('story-relations', 'story-evidence/relation/') + a['id']
    fact = (await client.get(evidence)).json()['data']['items'][0]
    support = {'request_id': str(uuid4()), 'fact_id': fact['id'], 'stance': 'support',
               'sources': [{'kind': 'relation', 'request_id': c['request_id']}]}
    (await client.post(evidence, json=support)).raise_for_status()
    assert (await client.post(batch, json=stale)).status_code == 409
    independent = await command([unlink])
    await save('暮年', relation_id=c['id'], expected_revision=1)
    (await client.post(batch, json=independent)).raise_for_status()
    restored = {**change, 'relation_id': a['id'], 'request_id': str(uuid4()), 'expected_revision': 2}
    assert (await client.post(path, json=restored)).status_code == 404
    assert (await client.get(path.replace('story-relations', 'story-evidence/relation/') + a['id'])).status_code == 404
    assert len((await client.get(current)).json()['data']['items']) == 2
