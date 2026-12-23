"""Only original decisions can contribute to independent evidence groups."""
import asyncio
from uuid import uuid4

import pytest

from tests.test_story_identities_mysql import create, project, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_project_evidence(studio):
    client, _ = studio
    path = await project(client)

    async def person(url, name):
        data = {**create(), 'attributes': {'display_name': name, 'kind': 'person'}}
        return (await client.post(url, json=data)).raise_for_status().json()['data']

    owner, *others = [await person(path, name) for name in ['林渡', '江涛', '徐明', '周青']]
    foreign = await person(await project(client), '张灵')
    url = path.replace('story-identities', 'story-evidence/identity/') + owner['id']
    facts = (await client.get(url)).json()['data']['items']
    name = next(fact for fact in facts if fact['field'] == 'display_name')

    def ref(item):
        return {'kind': 'identity', 'request_id': item['request_id']}

    pair = list(map(ref, others[:2]))
    change = {'request_id': str(uuid4()), 'fact_id': name['id'], 'stance': 'support', 'sources': pair}
    a, b = await asyncio.gather(*(client.post(url, json=change) for _ in range(2)))
    assert a.raise_for_status().json()['data'] == b.raise_for_status().json()['data'] == change
    assert (await client.post(url, json={**change, 'stance': 'against'})).status_code == 409
    for sources, status in [(pair[::-1], 409), (pair[:1], 409), ([ref(owner)], 409), ([ref(foreign)], 404),
                            ([ref(change)], 404), ([{**pair[0], 'kind': 'summary'}], 422),
                            (pair * 2, 422), ([], 422)]:
        response = await client.post(url, json={**change, 'request_id': str(uuid4()), 'sources': sources})
        assert response.status_code == status, response.text
    second = {**change, 'request_id': str(uuid4()), 'sources': [ref(others[2])]}
    (await client.post(url, json=second)).raise_for_status()
    data = (await client.get(url)).json()['data']
    assert len(data['decisions']) == 4
    for item in data['items']:
        assert sorted(len(group['sources']) for group in item['groups']) == (
            [1, 1, 2] if item['field'] == 'display_name' else [1])


async def test_shared_decision_and_counterevidence(studio):
    client, _ = studio
    path = await project(client)
    owner = (await client.post(path, json=create())).raise_for_status().json()['data']
    note = {**create(), 'attributes': {'display_name': '船主', 'kind': 'person', 'summary': '陌生人出海后从未返乡'}}
    decision = (await client.post(path, json=note)).raise_for_status().json()['data']
    url = path.replace('story-identities', 'story-evidence/identity/') + owner['id']
    source = {'kind': 'identity', 'request_id': decision['request_id']}
    for fact in owner['facts']:
        if fact['field'] != 'experiences':
            continue
        body = {'request_id': str(uuid4()), 'sources': [source], 'fact_id': fact['id'],
                'stance': 'against' if fact['value'] == '返乡' else 'support'}
        (await client.post(url, json=body)).raise_for_status()
    report = (await client.get(url)).json()['data']
    assert {item['value']: item['groups'][1]['stance'] for item in report['items']
            if len(item['groups']) == 2} == {'出海': 'support', '返乡': 'against'}
    assert len(report['decisions']) == 2
    edit = {**create(), 'identity_id': owner['id'], 'expected_revision': 1}
    edit['attributes']['experiences'] = ['出海', '流亡']
    (await client.post(path, json=edit)).raise_for_status()
    updated = (await client.get(url)).json()['data']['items']
    assert {item['value'] for item in updated if len(item['groups']) == 2} == {'出海'}
    assert (await client.post(url, json={**body, 'request_id': str(uuid4())})).status_code == 409
