"""Withdraw a source only where it was cited."""
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import setup_relation
from tests.test_story_identities_mysql import studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def toggle(fact, withdrawn=True, sequence=0):
    return dict(request_id=str(uuid4()), fact_id=fact['id'], source=fact['groups'][0]['sources'][0],
                withdrawn=withdrawn, expected_count=sequence)


async def test_identity_support(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    edge = (await client.post(path, json=change)).raise_for_status().json()['data']
    url = path.replace('story-relations', 'story-evidence/identity/') + edge['source_id']
    fact = (await client.get(url)).json()['data']['items'][0]
    body = toggle(fact)
    bad = {**body, 'source': dict(kind='identity', request_id=str(uuid4()))}
    assert (await client.post(url + '/source', json=bad)).status_code == 422
    result = (await client.post(url + '/source', json=body)).raise_for_status().json()['data']
    assert result['pending']
    assert (await client.post(url + '/source', json=body)).json()['data'] == result
    assert (await client.post(url + '/source', json=toggle(fact))).status_code == 409
    assert not (await client.get(path + '/' + edge['target_id'])).json()['data']['items']
    route = dict(identity=edge['target_id'], peer=edge['source_id'])
    assert (await client.post(path + '/paths', json=route)).raise_for_status().json()['data']['paths'] == []
    assert (await client.post(path + '/paused', json={'identity': edge['source_id']})).json()['data']['items'] == [edge]
    items = (await client.get(url)).json()['data']['items']
    assert items[0]['confirmation'] == 'confirmed' and items[0]['pending']
    assert not items[1]['pending']
    (await client.post(url + '/source', json=toggle(fact, False, 1))).raise_for_status()
    assert (await client.get(path + '/' + edge['target_id'])).json()['data']['items'] == [edge]
    assert len((await client.post(path + '/paths', json=route)).json()['data']['paths']) == 1


async def test_end_year_only(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    del change['kinship_type'], change['term']
    change.update(semantic='employed', evidence='聘书', start_year=1, end_year=6)
    edge = (await client.post(path, json=change)).raise_for_status().json()['data']
    later = (await client.post(path, json={**change, 'request_id': str(uuid4()), 'start_year': 9,
                                         'end_year': 12})).raise_for_status().json()['data']
    url = path.replace('story-relations', 'story-evidence/relation/') + edge['id']
    end = next(f for f in (await client.get(url)).json()['data']['items'] if f['field'] == 'end_year')
    (await client.post(url + '/source', json=toggle(end))).raise_for_status()
    query = dict(identity=edge['source_id'], year_from=4, year_to=4)
    current = (await client.post(path + '/query', json=query)).json()['data']
    assert current['time_status'] == {edge['id']: 'unknown', later['id']: 'disjoint'}
    assert next(item for item in current['items'] if item['id'] == edge['id'])['end_year'] is None
    assert (await client.get(url)).json()['data']['items'][-1]['value'] == '6'
    (await client.post(url + '/source', json=toggle(end, False, 1))).raise_for_status()
    assert (await client.post(path + '/query', json=query)).json()['data']['time_status'][edge['id']] == 'match'


async def test_combined_support_and_opposition(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    edge = (await client.post(path, json=change)).raise_for_status().json()['data']
    url = path.replace('story-relations', 'story-evidence/relation/') + edge['id']
    fact = (await client.get(url)).json()['data']['items'][0]
    people = path.replace('story-relations', 'story-identities')
    refs = []
    for name in ('甲', '乙', '丙', '丁'):
        person = dict(attributes=dict(kind='person', display_name=name), expected_revision=0, request_id=str(uuid4()))
        (await client.post(people, json=person)).raise_for_status()
        refs.append(dict(kind='identity', request_id=person['request_id']))

    async def cite(sources, stance='support'):
        body = dict(fact_id=fact['id'], request_id=str(uuid4()), sources=sources, stance=stance)
        (await client.post(url, json=body)).raise_for_status()

    async def check(sequence, source, withdrawn, visible):
        body = {**toggle(fact, withdrawn, sequence), 'source': source}
        (await client.post(url + '/source', json=body)).raise_for_status()
        items = (await client.get(path + '/' + edge['target_id'])).json()['data']['items']
        assert bool(items) == visible

    original = fact['groups'][0]['sources'][0]
    await cite(refs[:2])
    await cite([refs[2]])
    await check(0, original, True, True)
    await check(1, refs[0], True, True)
    await check(2, refs[2], True, False)
    await cite([refs[3]], 'against')
    await check(3, refs[3], True, False)  # Removing opposition alone proves nothing.
    await check(4, refs[3], False, False)
    await check(5, original, False, False)
    await check(6, refs[3], True, True)
    await check(7, original, True, False)
    review = dict(request_id=str(uuid4()), fact_id=fact['id'], action='exclude', reason='证词不实',
                  scope='全剧', expected_count=0)
    (await client.post(url + '/review', json=review)).raise_for_status()
    await check(8, refs[0], False, False)


async def test_no_restore_after_reassignment(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    edge = (await client.post(path, json=change)).raise_for_status().json()['data']
    url = path.replace('story-relations', 'story-evidence/relation/') + edge['id']
    fact = (await client.get(url)).json()['data']['items'][0]
    (await client.post(url + '/source', json=toggle(fact))).raise_for_status()
    assert (await client.post(path, json={**change, 'request_id': str(uuid4())})).status_code == 409
    reassigned = {**change, 'source_id': edge['target_id'], 'target_id': edge['source_id'],
                  'relation_id': edge['id'], 'request_id': str(uuid4()), 'expected_revision': 1}
    saved = (await client.post(path, json=reassigned)).raise_for_status().json()['data']
    assert (await client.post(url + '/source', json=toggle(fact, False, 1))).status_code == 409
    assert (await client.get(path + '/' + edge['target_id'])).json()['data']['items'] == [saved]


async def test_new_group_rechecks_current_support(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    edge = (await client.post(path, json=change)).raise_for_status().json()['data']
    url = path.replace('story-relations', 'story-evidence/relation/') + edge['id']
    fact = (await client.get(url)).json()['data']['items'][0]
    (await client.post(url + '/source', json=toggle(fact))).raise_for_status()
    for endpoint, stance in [('source_id', 'support'), ('target_id', 'against')]:
        person = path.replace('story-relations', 'story-evidence/identity/') + edge[endpoint]
        ref = (await client.get(person)).json()['data']['items'][0]['groups'][0]['sources'][0]
        group = dict(fact_id=fact['id'], request_id=str(uuid4()), sources=[ref], stance=stance)
        (await client.post(url, json=group)).raise_for_status()
        items = (await client.get(path + '/' + edge['target_id'])).json()['data']['items']
        assert bool(items) == (stance == 'support')


async def test_restore_checks_both_endpoints_and_each_edge(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    edges = [(await client.post(path, json={**change, 'request_id': str(uuid4()), 'scope': scope})).json()['data']
             for scope in ('少年', '青年')]
    refs = [('identity', change['source_id']), ('identity', change['target_id']), ('relation', edges[0]['id'])]
    requests = []
    for kind, subject in refs:
        url = path.replace('story-relations', 'story-evidence/') + kind + '/' + subject
        fact = (await client.get(url)).json()['data']['items'][0]
        (await client.post(url + '/source', json=toggle(fact))).raise_for_status()
        requests.append((url, fact))
    for (url, fact), expected in zip(requests, [[], [edges[1]], edges], strict=True):
        (await client.post(url + '/source', json=toggle(fact, False, 1))).raise_for_status()
        actual = (await client.get(path + '/' + change['source_id'])).json()['data']['items']
        assert actual == sorted(expected, key=lambda value: value['id'])
