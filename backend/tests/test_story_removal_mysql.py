"""Removal through project API and caller-owned transactions."""
from uuid import uuid4

import pytest

from tests.test_story_merge_mysql import post, project, setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_new_reference_blocks_previewed_removal(studio):
    client, _ = studio
    relations, seed = await setup_relation(client)
    people = relations.replace('story-relations', 'story-identities')
    path = people + '/remove'
    target = dict(identity_id=seed['target_id'])
    plan = await post(client, path + '/preview', **target)
    assert not plan['blockers']
    other = await project(client)
    assert (await client.post(other + '/remove/preview', json=target)).status_code == 404
    edge = await post(client, relations, **seed)
    command = dict(**target, basis=plan['basis'], request_id=str(uuid4()))
    assert (await client.post(path, json=command)).status_code == 409
    fresh = await post(client, path + '/preview', **target)
    assert fresh['blockers'] and fresh['relations'] == [edge]
    assert (await client.post(path, json={**command, 'basis': fresh['basis']})).status_code == 409
    assert len((await client.get(people)).json()['data']['items']) == 2


async def test_rollback_replay_and_history(studio):
    from app.schemas.studio.story_removal import RemovalCommand
    from app.services.studio.story_identities import ProjectStoryGraph
    from app.services.studio.story_removal import commit

    client, sessions = studio
    relations, seed = await setup_relation(client)
    people = relations.replace('story-relations', 'story-identities')
    key = seed['source_id']
    detail = people + '/' + key
    original = (await client.get(detail)).json()['data']
    plan = await post(client, people + '/remove/preview', identity_id=key)
    command = dict(identity_id=key, basis=plan['basis'], request_id=str(uuid4()))
    async with sessions() as session:
        await commit(ProjectStoryGraph(session, people.split('/')[1]), RemovalCommand(**command))
        await session.rollback()
    assert (await client.get(detail)).json()['data'] == original
    receipt = await post(client, people + '/remove', **command)
    assert await post(client, people + '/remove', **command) == receipt
    current = (await client.get(detail)).json()['data']
    assert current == receipt['result'] and current['removed']
    assert current['attributes'] == original['attributes'] and current['facts'] == original['facts']
    assert [item['id'] for item in (await client.get(people)).json()['data']['items']] == [seed['target_id']]
    assert (await client.post(relations, json=seed)).status_code == 404
    edit = dict(identity_id=key, request_id=str(uuid4()), expected_revision=2, attributes=current['attributes'])
    assert (await client.post(people, json=edit)).status_code == 404
    assert (await client.post(people + '/remove/preview', json={'identity_id': key})).status_code == 404


async def test_unlink_undo_cannot_restore_a_removed_endpoint(studio):
    client, _ = studio
    path, seed = await setup_relation(client)
    edge = await post(client, path, **seed)
    changes = path.replace('story-relations', 'story-changes')
    removal = path.replace('story-relations', 'story-identities/remove')
    items = [dict(relation_id=edge['id'], unlink=True)]
    batch = await post(client, changes + '/preview', items=items)
    key = str(uuid4())
    await post(client, changes, request_id=key, items=items, basis=batch['basis'])
    undo = changes + '/undo/' + key
    before = (await client.get(undo)).raise_for_status().json()['data']
    assert before['items'][0]['status'] == 'ready'
    target = dict(identity_id=seed['source_id'])
    plan = await post(client, removal + '/preview', **target)
    await post(client, removal, **target, request_id=str(uuid4()), basis=plan['basis'])
    after = (await client.get(undo)).raise_for_status().json()['data']
    assert after['items'][0]['status'] == 'blocked'
    for preview in (before, after):
        command = dict(change_id=key, request_id=str(uuid4()), basis=preview['basis'], selected=[edge['id']])
        assert (await client.post(changes + '/undo', json=command)).status_code == 409
    assert not (await client.get(path + '/' + seed['target_id'])).json()['data']['items']


async def test_suspended_relation_still_requires_resolution(studio):
    from tests.test_story_withdrawal_mysql import toggle

    client, _ = studio
    path, seed = await setup_relation(client)
    edge = await post(client, path, **seed)
    url = path.replace('story-relations', 'story-evidence/identity/') + seed['source_id']
    fact = (await client.get(url)).json()['data']['items'][0]
    await post(client, url + '/source', **toggle(fact))
    assert not (await client.get(path + '/' + seed['target_id'])).json()['data']['items']
    removal = path.replace('story-relations', 'story-identities/remove')
    target = dict(identity_id=seed['target_id'])
    plan = await post(client, removal + '/preview', **target)
    assert plan['relations'] == [edge] and plan['blockers']
    command = dict(**target, request_id=str(uuid4()), basis=plan['basis'])
    assert (await client.post(removal, json=command)).status_code == 409


async def test_removal_requires_delete_at_preview_and_commit(studio, monkeypatch):
    """独立移除与关系修订分开授权，变更凭据不能替代当前资格。"""
    from app.api.permissions import get_permission_policy
    from app.main import app

    client, _ = studio
    path, seed = await setup_relation(client)
    people = path.replace('story-relations', 'story-identities')
    removal = people + '/remove'
    target = dict(identity_id=seed['target_id'])

    class Policy:
        actions = {'read', 'update'}

        async def allows(self, principal, action, resource):
            return resource.kind == 'story' and action in self.actions

    policy = Policy()
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: policy)
    assert (await client.post(removal + '/preview', json=target)).status_code == 403
    policy.actions = {'read', 'delete'}
    preview = await post(client, removal + '/preview', **target)
    command = dict(**target, request_id=str(uuid4()), basis=preview['basis'])
    policy.actions = {'read', 'update'}
    assert (await client.post(removal, json=command)).status_code == 403
    assert len((await client.get(people)).json()['data']['items']) == 2
    policy.actions = {'read', 'delete'}
    await post(client, removal, **command)
    policy.actions = {'read'}
    assert (await client.post(removal, json=command)).status_code == 403
    assert [item['id'] for item in (await client.get(people)).json()['data']['items']] == [seed['source_id']]
