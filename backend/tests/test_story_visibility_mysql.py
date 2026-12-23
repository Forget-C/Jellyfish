"""Project boundaries and changes of grant or evidence across graph reads."""
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.schemas.studio.common_neighbors import NeighborQuery
from app.schemas.studio.relation_paths import PathQuery
from app.schemas.studio.story_relations import DirectQuery
from app.services.studio.relation_query import RelationAccess
from app.services.studio.story_identities import ProjectStoryGraph
from tests.test_project_relations_mysql import identity, setup_relation, studio
from tests.test_story_withdrawal_mysql import toggle

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def post(client, url, body):
    return (await client.post(url, json=body)).raise_for_status().json()['data']


async def test_foreign_identifiers_and_pages(studio):
    client, _ = studio
    url, change = await setup_relation(client)
    people = url.replace('story-relations', 'story-identities')
    foreign, other = await setup_relation(client)
    outside = await post(client, foreign, other | dict(evidence='外部依据'))
    await identity(client, foreign.replace('story-relations', 'story-identities'), '林 渡')
    a, b, hidden = change['source_id'], change['target_id'], other['target_id']
    first = await post(client, url, change)
    await post(client, url, change | dict(request_id=str(uuid4()), scope='少年'))
    page = (await post(client, people + '/search', dict(queries=[dict(name='林渡')], limit=1)))['pages'][0]
    assert [item['id'] for item in page['items']] == [b]
    assert page['status'] == 'complete' and not page['next_cursor']
    current = await post(client, url + '/query', dict(identity=a, limit=1))
    assert current['next_cursor']
    evidence = url.replace('story-relations', 'story-evidence')
    for response, status in [
        (await client.get(people + '/' + hidden), 404),
        (await client.get(evidence + '/identity/' + hidden), 404),
        (await client.get(evidence + '/relation/' + outside['id']), 404),
        (await client.post(url + '/query', json=dict(identity=hidden, direction='reverse')), 404),
        (await client.post(url + '/paths', json=dict(identity=a, peer=hidden)), 404),
        (await client.post(foreign + '/query', json=dict(identity=other['source_id'], limit=1,
                                                        cursor=current['next_cursor'])), 409),
    ]:
        assert response.status_code == status
        for secret in (hidden, outside['id'], '外部依据', '林渡', first['id']):
            assert secret not in response.text


async def test_restricted_and_withdrawn_intermediates(studio):
    client, sessions = studio
    url, change = await setup_relation(client)
    people = url.replace('story-relations', 'story-identities')
    a, b = change['source_id'], change['target_id']
    c = await identity(client, people, '终点')
    d = await identity(client, people, '另一中间人')
    edges = []
    for source, target in [(a, b), (b, c), (a, d), (d, c)]:
        edges.append(await post(client, url, change | dict(
            source_id=source, target_id=target, request_id=str(uuid4()), start_year=2, end_year=6,
            evidence='受限依据' if b in (source, target) else '公开依据')))
    route = PathQuery(identity=a, peer=c, direction='forward', simultaneous=True, year_from=5, year_to=5)
    common = NeighborQuery(left=dict(identity=a, direction='forward'), right=dict(identity=c, direction='reverse'))
    direct = DirectQuery(identity=a, limit=1)
    page = await post(client, url + '/query', direct.model_dump(mode='json'))
    assert page['status'] == 'more' and page['next_cursor']
    second = direct.model_copy(update={'cursor': page['next_cursor']})
    restricted = RelationAccess(identities=frozenset([a, c, d]))

    async with sessions() as db:
        graph = ProjectStoryGraph(db, url.split('/')[1])
        with graph.local_reader() as local:
            async def compare(query, count, status='complete', uncertain=0):
                public = await post(client, url + '/paths', query.model_dump(mode='json'))
                for reader in (graph, local):
                    answer = await reader.paths(query)
                    assert answer.model_dump(mode='json') == public
                    assert answer.status == status and len(answer.paths) == count
                    assert len(answer.uncertain_paths) == uncertain
                await db.commit()
                return public

            original = await compare(route, 2)
            await compare(route.model_copy(update={'hops': 1}), 0, 'no_match')
            await compare(route.model_copy(update={'scan_limit': 1}), 0, 'limited')
            restricted_reads = []
            for reader in (graph, local):
                assert (await reader.query_relations(direct)).model_dump(mode='json') == page
                paths = await reader.paths(route, access=restricted)
                pairs = await reader.common_neighbors(common, access=restricted)
                reverse = await reader.query_relations(DirectQuery(identity=c, direction='reverse'), access=restricted)
                restricted_reads.append((paths, pairs, reverse))
                for result in (paths, pairs, reverse):
                    assert result.status == 'complete'
                    for secret in (b, '林渡', '受限依据', edges[0]['id'], edges[1]['id']):
                        assert secret not in result.model_dump_json()
                assert len(paths.paths) == len(pairs.items) == len(reverse.items) == 1
                assert str(pairs.items[0].neighbor) == d
                with pytest.raises(HTTPException) as denied:
                    await reader.paths(PathQuery(identity=a, peer=b), access=restricted)
                assert denied.value.status_code == 403
                with pytest.raises(HTTPException) as stale:
                    await reader.query_relations(second, access=restricted)
                assert stale.value.status_code == 409
            assert restricted_reads[0] == restricted_reads[1]
            await db.commit()
            assert await compare(route, 2) == original

            for kind, key, field in [('identity', b, 'identity'), ('relation', edges[0]['id'], 'semantic'),
                                     ('relation', edges[0]['id'], 'end_year')]:
                source = url.replace('story-relations', f'story-evidence/{kind}/{key}')
                facts = (await client.get(source)).raise_for_status().json()['data']['items']
                fact = next(item for item in facts if item['field'] == field)
                page = await post(client, url + '/query', direct.model_dump(mode='json'))
                second = direct.model_copy(update={'cursor': page['next_cursor']})
                await post(client, source + '/source', toggle(fact))
                remaining = await compare(route, 1, uncertain=int(field == 'end_year'))
                assert remaining['paths'][0][0]['relation']['id'] == edges[2]['id']
                assert (await client.post(url + '/query', json=second.model_dump(mode='json'))).status_code == 409
                for reader in (graph, local):
                    with pytest.raises(HTTPException) as stale:
                        await reader.query_relations(second)
                    assert stale.value.status_code == 409
                await db.commit()
                await post(client, source + '/source', toggle(fact, False, 1))
                assert (await compare(route, 2))['paths'] == original['paths']


async def test_story_policy_rechecked_on_every_read(studio, monkeypatch):
    """Changing project grants take effect even with an existing selection and cursor."""
    from app.api.permissions import get_permission_policy
    from app.core.permissions import PermissionUnavailable, ProjectPermissionPolicy, ProjectAccess
    from app.main import app

    client, _ = studio
    url, change = await setup_relation(client)
    foreign, _ = await setup_relation(client)
    people = url.replace('story-relations', 'story-identities')
    a, b = change['source_id'], change['target_id']
    edge = await post(client, url, change)
    await post(client, url, change | dict(request_id=str(uuid4()), scope='少年'))
    page = await post(client, url + '/query', dict(identity=a, limit=1))
    assert page['next_cursor']

    class Policy(ProjectPermissionPolicy):
        grant = ProjectAccess.READ

        async def access_for(self, principal, project_id):
            if project_id != url.split('/')[1]:
                return ProjectAccess.NONE
            if self.grant is None:
                raise PermissionUnavailable
            return self.grant

    policy = Policy()
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: policy)
    assert (await client.get(foreign.replace('story-relations', 'story-identities'))).status_code == 403
    assert (await client.post(url, json=change)).status_code == 403
    for path, body in [
        (people, None), (people + '/' + b, None),
        (people + '/search', dict(queries=[dict(name='林渡')])),
        (url.replace('story-relations', 'story-evidence/relation/') + edge['id'], None),
        (url + '/' + a, None),
        (url + '/query', dict(identity=a, cursor=page['next_cursor'], limit=1)),
        (url + '/query', dict(identity=b, direction='reverse')),
        (url + '/paths', dict(identity=a, peer=b)),
        (url + '/common', dict(left=dict(identity=a), right=dict(identity=b))),
    ]:
        for policy.grant, expected in [(ProjectAccess.READ, 200), (ProjectAccess.NONE, 403),
                                       (None, 503), (ProjectAccess.OPERATE, 200)]:
            response = await client.get(path) if body is None else await client.post(path, json=body)
            assert response.status_code == expected, response.text
            if expected != 200:
                for secret in ('林渡', '江涛', edge['id'], a, b, 'items', 'total'):
                    assert secret not in response.text


async def test_story_actions_and_receipts_after_downgrade(studio, monkeypatch):
    """对项目回执只核读取；预演、重新提交和独立新增各自核权。"""
    from app.api.permissions import get_permission_policy
    from app.core.permissions import PermissionUnavailable
    from app.main import app
    from tests.test_story_identities_mysql import create
    from tests.test_story_merge_mysql import plan

    client, _ = studio
    url, change = await setup_relation(client)
    people = url.replace('story-relations', 'story-identities')
    split = url.replace('story-relations', 'story-splits')
    command = create()
    a, b = change['source_id'], change['target_id']

    class Policy:
        actions = {'read', 'create'}

        async def allows(self, principal, action, resource):
            if action == 'update' and self.actions is None:
                raise PermissionUnavailable
            return self.actions is None or action in self.actions

    policy = Policy()
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: policy)
    original = await post(client, people, command)
    edge = await post(client, url, change)
    extra = dict(change, request_id=str(uuid4()), evidence='同一关系的另一出处')
    assert (await client.post(url, json=extra)).status_code == 403
    edit = dict(change, request_id=str(uuid4()), relation_id=edge['id'], expected_revision=1, scope='少年')
    assert (await client.post(url, json=edit)).status_code == 403
    policy.actions = {'read', 'update'}
    assert (await client.post(people, json=create())).status_code == 403
    await post(client, url, edit)
    _, merge = await plan(client, people, a, b)
    preview = await post(client, split + '/preview', dict(identity_id=a))
    separate = dict(identity_id=a, names=['甲', '乙'], retain=1, assignments={edge['id']: 0},
                    basis=preview['basis'], request_id=str(uuid4()))
    for policy.actions, status in [({'read'}, 403), (None, 503)]:
        receipt = await client.get(people + '/decisions/' + command['request_id'])
        assert receipt.raise_for_status().json()['data'] == original
        for path, body in [(people + '/merge/preview', dict(keep=a, absorb=b)),
                           (people + '/merge', merge), (split + '/preview', dict(identity_id=a)),
                           (split, separate), (url, edit)]:
            assert (await client.post(path, json=body)).status_code == status
        assert (await client.get(url + '/' + a)).json()['data']['items'][0]['scope'] == '少年'
