"""Project relations at the public studio and transactional graph boundaries."""
import asyncio
from uuid import uuid4

import pytest

from tests.test_story_identities_mysql import create, project, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def identity(client, path, name):
    payload = {**create(), 'attributes': {'display_name': name, 'kind': 'person'}}
    return (await client.post(path, json=payload)).raise_for_status().json()['data']['id']


async def setup_relation(client):
    path = await project(client)
    source = await identity(client, path, '江涛')
    target = await identity(client, path, '林渡')
    return path.replace('story-identities', 'story-relations'), {
        'source_id': source, 'target_id': target, 'semantic': 'older_sibling',
        'term': '哥哥', 'kinship_type': '收养', 'scope': '全剧', 'evidence': '江涛是林渡的哥哥',
        'confirmed_setting': True, 'expected_revision': 0, 'request_id': str(uuid4()),
    }


async def test_two_ends(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    first, replay = await asyncio.gather(*(client.post(path, json=change) for _ in range(2)))
    receipt = first.raise_for_status().json()['data']
    assert replay.raise_for_status().json()['data'] == receipt
    assert receipt['category'] == 'kinship' and not receipt['symmetric']
    assert (await client.get(path + '/' + change['target_id'])).json()['data']['roles']['older_sibling'] == ['年长手足', '年幼手足']
    assert receipt['evidence'] == '江涛是林渡的哥哥'
    for endpoint in ['source_id', 'target_id']:
        assert (await client.get(path + '/' + change[endpoint])).json()['data']['items'] == [receipt]


async def test_reject_invalid_settings(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    other = await project(client)
    outsider = await identity(client, other, '林渡')
    assert (await client.get(path + '/' + outsider)).status_code == 404
    for patch in [
        {'target_id': outsider}, {'target_id': str(uuid4())}, {'source_id': None}, {'target_id': None},
        {'source_id': None, 'target_id': None}, {'target_id': change['source_id']}, {'category': 'social'},
        {'semantic': 'wears'}, {'semantic': 'relative', 'kinship_type': None}, {'confirmed_setting': False},
        {'semantic': 'parent', 'term': '哥哥'}, {'evidence': '哥哥'}, {'term': None, 'evidence': '哥哥'}, {'evidence': '  '}, {'scope': ''},
        {'blocked': True}, {'validity': 'invalid'}, {'positive': False}, {'target_id': 'chapter-participant'},
    ]:
        response = await client.post(path, json={**change, **patch})
        assert response.status_code in (404, 422), patch
        assert (await client.get(path + '/' + change['source_id'])).json()['data']['items'] == []


async def test_edit_and_rollback(studio):
    from app.schemas.studio.story_relations import RelationWrite
    from app.services.studio.story_identities import ProjectStoryGraph, ProjectStoryGraphReader, ProjectStoryGraphWriter

    client, sessions = studio
    path, change = await setup_relation(client)
    async with sessions() as db:
        graph = ProjectStoryGraph(db, path.split('/')[1])
        writer: ProjectStoryGraphWriter = graph
        reader: ProjectStoryGraphReader = graph
        receipt = await writer.save_relation(RelationWrite(**change))
        assert (await reader.relations(receipt.target_id)).items == [receipt]
        await db.rollback()
    assert (await client.get(path + '/' + change['target_id'])).json()['data']['items'] == []
    first = (await client.post(path, json=change)).raise_for_status().json()['data']
    assert first['id'] != str(receipt.id)
    assert (await client.post(path, json={**change, 'scope': '童年'})).status_code == 409
    edit = {**change, 'relation_id': first['id'], 'expected_revision': 1, 'request_id': str(uuid4()),
            'term': None, 'semantic': 'unspecified_kin', 'kinship_type': None, 'evidence': '两人确定为亲属'}
    updated = (await client.post(path, json=edit)).raise_for_status().json()['data']
    assert updated['id'] == first['id'] and updated['revision'] == 2 and updated['symmetric']
    assert (await client.post(path, json={**edit, 'request_id': str(uuid4())})).status_code == 409
    assert (await client.post(path, json=change)).json()['data'] == first
    for key in ('source_id', 'target_id'):
        assert (await client.get(path + '/' + change[key])).json()['data']['items'] == [updated]


async def test_organization_periods(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    change.pop('term')
    change.pop('kinship_type')
    change.update(semantic='employed', position='外聘工程师', evidence='聘用书', start_year=1, end_year=2)
    for patch in [{'semantic': 'member'}, {'semantic': 'subordinate'}, {'term': '哥哥'},
                  {'start_year': 3}, {'end_year': False}, {'position': '  '}]:
        assert (await client.post(path, json={**change, **patch})).status_code == 422
    async def query(**filters):
        return await client.post(path + '/query', json={'identity': change['target_id'], **filters})

    receipts = []
    for patch in [{}, {'start_year': 4, 'end_year': 6, 'position': '主任', 'evidence': '复聘书'},
                  {'start_year': 2, 'end_year': None, 'condition': '梦境'},
                  {'semantic': 'member', 'position': None}]:
        payload = {**change, **patch, 'request_id': str(uuid4())}
        receipts.append((await client.post(path, json=payload)).raise_for_status().json()['data'])
    evidence = path.replace('story-relations', 'story-evidence/relation/') + receipts[0]['id']
    facts = (await client.get(evidence)).raise_for_status().json()['data']['items']
    assert {'position': '外聘工程师', 'start_year': '1', 'end_year': '2'}.items() <= {
        fact['field']: fact['value'] for fact in facts}.items()
    assert len((await query(category='organization')).json()['data']['items']) == 4
    assert not (await query(category='kinship', semantic='employed')).json()['data']['items']
    for year, expected in [(2, ['match', 'disjoint', 'match']), (3, ['disjoint', 'disjoint', 'unknown']),
                           (5, ['disjoint', 'match', 'unknown'])]:
        result = (await query(semantic='employed', year_from=year, year_to=year)).json()['data']
        assert result['time_status'] == dict(zip([r['id'] for r in receipts[:3]], expected))
        assert len(result['items']) == 3
    assert (await query(year_from=3, year_to=2)).status_code == 422
    assert (await query(year_from=3)).status_code == 422
    page = (await query(year_from=1, year_to=1, limit=1)).json()['data']
    assert (await query(year_from=2, year_to=2, limit=1, cursor=page['next_cursor'])).status_code == 409


async def test_parallel_sources(studio):
    client, _ = studio
    path, kin = await setup_relation(client)
    first = (await client.post(path, json=kin)).raise_for_status().json()['data']
    partner = {**kin, 'semantic': 'partner', 'term': None, 'kinship_type': None,
               'request_id': str(uuid4()), 'condition': '现实线'}
    reverse = {**partner, 'source_id': partner['target_id'], 'target_id': partner['source_id'],
               'request_id': str(uuid4()), 'evidence': '第二次独立确认'}
    from httpx import ASGITransport, AsyncClient
    from app.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url=client.base_url) as second:
        responses = await asyncio.gather(client.post(path, json=partner), second.post(path, json=reverse))
    a, b = [response.raise_for_status().json()['data'] for response in responses]
    assert a['id'] == b['id'] != first['id']
    assert a['category'] == 'social' and a['symmetric']
    assert (await client.post(path, json=reverse)).json()['data'] == b
    report = path.replace('story-relations', 'story-evidence/relation/') + a['id']
    facts = (await client.get(report)).raise_for_status().json()['data']['items']
    assert {fact['field'] for fact in facts} == {'semantic', 'scope', 'condition'}
    for fact in facts:
        assert {group['sources'][0]['request_id'] for group in fact['groups']} == {a['request_id'], b['request_id']}
    duplicate = dict(fact_id=facts[0]['id'], request_id=str(uuid4()), stance='support',
                     sources=[dict(kind='relation', request_id=b['request_id'])])
    assert (await client.post(report, json=duplicate)).status_code == 409
    for endpoint in ('source_id', 'target_id'):
        items = (await client.get(path + '/' + partner[endpoint])).raise_for_status().json()['data']['items']
        assert len(items) == 2 and first in items
        assert {item['id'] for item in items} == {first['id'], a['id']}
    undo = path.replace('story-relations', 'story-changes/undo')
    assert (await client.get(undo)).raise_for_status().json()['data'] == []


async def test_scoped_parallel_relations(studio):
    client, _ = studio
    path, kin = await setup_relation(client)

    async def submit(**patch):
        return await client.post(path, json=kin | dict(request_id=str(uuid4())) | patch)

    older = (await submit()).raise_for_status().json()['data']
    assert (await submit(semantic='unspecified_kin', term=None, kinship_type=None)).status_code == 409
    other = (await submit(kinship_type='继亲')).raise_for_status().json()['data']
    assert (await submit(relation_id=other['id'], expected_revision=1)).status_code == 409
    mentor = dict(semantic='mentor', term=None, kinship_type=None)
    assert (await submit(semantic='partner', term=None)).status_code == 422
    saved = [(await submit(**mentor, **patch)).raise_for_status().json()['data']
             for patch in [{}, dict(condition='梦中'), dict(scope='童年'),
                           dict(source_id=kin['target_id'], target_id=kin['source_id'])]]
    assert len({item['id'] for item in [older, other, *saved]}) == 6
    query = dict(identity=kin['source_id'], category='social', semantic='mentor', direction='reverse')
    assert (await client.post(path + '/query', json=query)).json()['data']['items'] == saved[-1:]
    current = (await client.get(path + '/' + kin['target_id'])).json()['data']['items']
    assert older in current and other in current


async def test_same_source_preserved_when_another_decision_arrives(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    earlier = (await client.post(path, json=change)).raise_for_status().json()['data']
    other = change | dict(scope='少年时期', request_id=str(uuid4()))
    later = (await client.post(path, json=other)).raise_for_status().json()['data']
    evidence = path.replace('story-relations', 'story-evidence/relation/')
    source = dict(kind='relation', request_id=earlier['request_id'])
    fact = (await client.get(evidence + later['id'])).json()['data']['items'][0]
    group = dict(request_id=str(uuid4()), fact_id=fact['id'], stance='support', sources=[source])
    (await client.post(evidence + later['id'], json=group)).raise_for_status()
    supplement = other | dict(request_id=str(uuid4()), evidence='另一次创作者确认')
    result = (await client.post(path, json=supplement)).raise_for_status().json()['data']
    assert result['id'] == later['id'] != earlier['id']
    updated = (await client.get(evidence + later['id'])).json()['data']['items'][0]
    assert updated['id'] == fact['id'] and len(updated['groups']) == 3
    assert any(item['sources'] == [source] for item in updated['groups'])


async def test_confirmed_stable_relations(studio):
    client, _ = studio
    path, change = await setup_relation(client)
    change.pop('term')
    change.pop('kinship_type')
    change.update(semantic='keeps', evidence='林渡受托长期保管', reusable=True)
    receipt = (await client.post(path, json=change)).raise_for_status().json()['data']
    assert receipt['semantic'] == 'keeps' and receipt['share'] is None
    for invalid in [
        {'semantic': key} for key in ('wears', 'carries', 'connected', 'belongs', 'handover')
    ] + [
        {'semantic': 'uses', 'reusable': False}, {'semantic': 'part_of', 'reusable': False},
        {'semantic': 'located', 'reusable': False}, {'share': '30%'},
        {'semantic': 'owns', 'confirmed_setting': False}, {'semantic': 'owns', 'share': '   '},
        {'semantic': 'special', 'name': '传功', 'source_role': '传授者', 'target_role': '接受者'},
        {'semantic': 'special_pair', 'name': '未知', 'condition': '月圆', 'role': '参与者'},
        {'semantic': 'special_pair', 'name': '共鸣', 'condition': '月圆'},
    ]:
        response = await client.post(path, json={**change, **invalid, 'request_id': str(uuid4())})
        assert response.status_code == 422, invalid
    assert (await client.get(path + '/' + change['target_id'])).json()['data']['items'] == [receipt]
