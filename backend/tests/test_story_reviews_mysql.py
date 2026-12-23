"""Disputes remain inspectable without contributing to formal traversal."""
from uuid import uuid4

import pytest

from tests.test_project_relations_mysql import setup_relation
from tests.test_story_identities_mysql import studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_formal_dispute(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    original = (await client.post(path, json=change)).raise_for_status().json()['data']
    other = (await client.post(path, json={**change, 'request_id': str(uuid4()), 'scope': '童年'})).json()['data']
    url = path.replace('story-relations', 'story-evidence/relation/') + original['id']
    fact = (await client.get(url)).json()['data']['items'][0]
    review = {'request_id': str(uuid4()), 'fact_id': fact['id'], 'action': 'conflict',
              'reason': '收养从未成立', 'scope': '全剧', 'expected_count': 0}
    (await client.post(url + '/review', json=review)).raise_for_status()
    for endpoint in ('source_id', 'target_id'):
        assert (await client.get(path + '/' + change[endpoint])).json()['data']['items'] == [other]
    for patch in [{}, {'relation_id': original['id'], 'expected_revision': 1}]:
        assert (await client.post(path, json={**change, **patch, 'request_id': str(uuid4())})).status_code == 409
    for index, action in enumerate(['keep', 'defer', 'independent'], 1):
        decision = {**review, 'request_id': str(uuid4()), 'expected_count': index, 'action': action}
        (await client.post(url + '/review', json=decision)).raise_for_status()
        (await client.post(url + '/review', json=review)).raise_for_status()
        assert (await client.post(url + '/review', json={**decision, 'request_id': str(uuid4())})).status_code == 409
        result = (await client.post(path + '/query', json={'identity': change['source_id']})).json()['data']
        assert (original in result['items']) == (action == 'independent')


async def test_identity_review(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    (await client.post(path, json=change)).raise_for_status()
    url = path.replace('story-relations', 'story-evidence/identity/')
    owner, peer = change['source_id'], change['target_id']
    fact = (await client.get(url + owner)).json()['data']['items'][0]
    review = {'request_id': str(uuid4()), 'fact_id': fact['id'], 'action': 'distinct', 'peer_id': peer,
              'reason': '同名的两位不同人物', 'scope': '项目设定', 'expected_count': 0}
    for bad in [owner, str(uuid4()), None]:
        assert (await client.post(url + owner + '/review', json={**review, 'peer_id': bad})).status_code in [404, 422]
    (await client.post(url + owner + '/review', json=review)).raise_for_status()
    assert (await client.get(url + peer)).json()['data']['distinctions'][0]['subject_id'] == owner
    for index, action in enumerate(['dialogue', 'retelling', 'exclude', 'phase', 'independent', 'revoke'], 1):
        decision = {**review, 'peer_id': None, 'request_id': str(uuid4()), 'expected_count': min(index, 4),
                    'scope': '晚年' if action == 'phase' else '项目设定', 'action': action}
        result = await client.post(url + owner + '/review', json=decision)
        if action in ('phase', 'independent'):
            assert result.status_code == 409
        else:
            result.raise_for_status()
        assert bool((await client.get(path + '/' + peer)).json()['data']['items']) == (index < 3 or action == 'revoke')


async def test_single_value_and_renamed_distinction(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    url = path.replace('story-relations', 'story-evidence/identity/')
    people = path.replace('story-relations', 'story-identities')
    owner, peer = change['source_id'], change['target_id']
    identity, other = [(await client.get(url + key)).json()['data'] for key in (owner, peer)]
    distinct = {'request_id': str(uuid4()), 'fact_id': identity['items'][0]['id'], 'action': 'distinct',
                'peer_id': peer, 'reason': '户籍不同', 'scope': '项目设定', 'expected_count': 0}
    (await client.post(url + owner + '/review', json=distinct)).raise_for_status()
    name = next(item for item in identity['items'] if item['field'] == 'display_name')
    disputed = {**distinct, 'request_id': str(uuid4()), 'fact_id': name['id'], 'action': 'conflict',
                'peer_id': None, 'reason': '原名是江平，旧户籍为证'}
    (await client.post(url + owner + '/review', json=disputed)).raise_for_status()
    rename = {'request_id': str(uuid4()), 'expected_revision': 1, 'identity_id': owner,
              'attributes': {'kind': 'person', 'display_name': '江平'}}
    assert (await client.post(people, json=rename)).status_code == 409
    saved = (await client.get(url + owner)).json()['data']
    original = next(item for item in saved['items'] if item['field'] == 'display_name')
    assert original['value'] == '江涛' and original['reviews'][0]['reason'] == disputed['reason']
    (await client.post(url + owner + '/review', json={**disputed, 'action': 'revise', 'expected_count': 1,
                       'request_id': str(uuid4()), 'reason': '核对原户籍后更正'})).raise_for_status()
    (await client.post(people, json=rename)).raise_for_status()
    (await client.post(url + owner + '/review', json=distinct)).raise_for_status()
    reverse = {**distinct, 'fact_id': other['items'][0]['id'], 'peer_id': owner, 'request_id': str(uuid4())}
    assert (await client.post(url + peer + '/review', json=reverse)).status_code == 409
    history = (await client.get(url + owner)).json()['data']['history']
    assert history[0]['original']['value'] == '江涛'
    undo = {**distinct, 'action': 'revoke', 'expected_count': 1, 'request_id': str(uuid4()), 'reason': '撤销区分'}
    (await client.post(url + owner + '/review', json=undo)).raise_for_status()
    (await client.post(url + owner + '/review', json=distinct)).raise_for_status()
    assert (await client.get(url + peer)).json()['data']['distinctions'] == []
