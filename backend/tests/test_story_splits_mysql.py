"""Split through studio, checking current ownership and immutable original evidence."""
import asyncio
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_split(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    split = path.replace('story-relations', 'story-splits')
    subject = change['source_id']

    async def post(url, data):
        return (await client.post(url, json=data)).raise_for_status().json()['data']

    edge = await post(path, change)
    plan = await post(split + '/preview', {'identity_id': subject})
    assert plan['links'][0]['before'] == edge
    assert plan['original']['id'] == subject
    command = dict(identity_id=subject, names=['林甲', '林乙'], retain=1,
                   assignments={edge['id']: 0}, basis=plan['basis'], request_id=str(uuid4()))
    receipt, replay = await asyncio.gather(post(split, command), post(split, command))
    assert receipt == replay
    new, kept = receipt['results']
    assert kept['id'] == subject and new['id'] != subject
    assert kept['attributes']['display_name'] == '林乙'
    assert (await client.get(path + '/' + subject)).json()['data']['items'] == []
    assert (await client.get(path + '/' + new['id'])).json()['data']['items'][0]['source_id'] == new['id']


async def test_split_evidence_and_pending(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    split = path.replace('story-relations', 'story-splits')
    people = path.replace('story-relations', 'story-identities')
    evidence = path.replace('story-relations', 'story-evidence/identity/')
    subject = change['target_id']

    async def post(url, data):
        return (await client.post(url, json=data)).raise_for_status().json()['data']

    async def get(url):
        return (await client.get(url)).raise_for_status().json()['data']

    person = await post(people, dict(identity_id=subject, expected_revision=1, request_id=str(uuid4()),
                                    attributes=dict(display_name='林先生', kind='person', aliases=['青衣'], origin='南方'),
                                    alias_conditions=[dict(place='剧院')],
                                    role=dict(name='班主', stage='少年', evidence='剧院名册', confirmation='confirmed')))
    alias, origin = [item for item in person['facts'] if item['field'] in ('aliases', 'origin')]
    role = person['roles'][0]
    preview = await post(split + '/preview', {'identity_id': subject})
    command = dict(identity_id=subject, names=['林甲', '林乙'], retain=0,
                   assignments={alias['id']: 1, origin['id']: None, role['id']: 1},
                   basis=preview['basis'], request_id=str(uuid4()))
    edge = await post(path, change)
    assert (await client.post(split, json=command)).status_code == 409
    command['basis'] = (await post(split + '/preview', {'identity_id': subject}))['basis']
    assert (await client.post(split, json=command)).status_code == 422
    command['assignments'][edge['id']] = None
    sources = [{'kind': 'relation', 'request_id': edge['request_id']},
               {'kind': 'identity', 'request_id': (await get(people + '/' + change['source_id']))['request_id']}]
    await post(evidence + subject, dict(fact_id=alias['id'], stance='support', sources=sources, request_id=str(uuid4())))
    assert (await client.post(split, json=command)).status_code == 409
    assert (await get(people + '/' + subject)) == person
    assert len((await get(people))['items']) == 2
    command['basis'] = (await post(split + '/preview', {'identity_id': subject}))['basis']
    assert (await client.post(split, json={**command, 'retain': -1})).status_code == 422
    result = await post(split, command)
    kept, new = result['results']
    assert (await get(split + '/' + new['id'])) == [result]
    assert result['plan']['original'] == person
    assert result['assignments'][origin['id']] is None
    assert (await get(path + '/' + change['source_id']))['items'] == []
    assert kept['roles'] == [] and 'aliases' not in kept['attributes']
    assert all('origin' not in item['attributes'] for item in (kept, new))
    assert new['roles'] == [{**role, 'identity_id': new['id']}]
    assert alias in new['facts']
    moved = next(item for item in (await get(evidence + new['id']))['items'] if item['id'] == alias['id'])
    assert len(moved['groups']) == 2 and moved['groups'][1]['sources'] == sources


async def test_split_protects_excluded_edge(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    split = path.replace('story-relations', 'story-splits')
    subject = change['source_id']

    async def post(url, data):
        return (await client.post(url, json=data)).raise_for_status().json()['data']

    edge = await post(path, change)
    evidence = path.replace('story-relations', 'story-evidence/relation/') + edge['id']
    fact = (await client.get(evidence)).json()['data']['items'][0]
    await post(evidence + '/review', dict(action='exclude', scope='全剧', reason='口述不可信',
                                         request_id=str(uuid4()), expected_count=0, fact_id=fact['id']))
    preview = await post(split + '/preview', {'identity_id': subject})
    assert preview['links'][0]['paused']
    command = dict(identity_id=subject, names=['林甲', '林乙'], retain=0,
                   assignments={edge['id']: 1}, basis=preview['basis'], request_id=str(uuid4()))
    assert (await client.post(split, json=command)).status_code == 409
    assert len((await client.get(path.replace('story-relations', 'story-identities'))).json()['data']['items']) == 2
    command['assignments'][edge['id']] = 0
    result = await post(split, command)
    assert result['relations'] == [edge]
    assert (await client.get(path + '/' + subject)).json()['data']['items'] == []
