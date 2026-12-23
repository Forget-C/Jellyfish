"""Graph budgets over synthetic, authorized project decisions."""
import asyncio
import gc
import weakref
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.schemas.studio.relation_paths import PathQuery
from app.schemas.studio.story_relations import DirectQuery, RelationWrite, StoryRelation
from app.schemas.studio.story_identities import StoryDetails, StoryWrite
from app.schemas.studio.story_search import StorySearchBatch
from app.services.studio.relation_query import RelationAccess
from app.services.studio.story_identities import ProjectStoryGraph
from tests.test_project_relations_mysql import setup_relation
from tests.test_story_identities_mysql import create, project, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_identity_budgets(studio):
    client, sessions = studio
    key = (await project(client)).split('/')[1]
    async with sessions.begin() as db:
        graph = ProjectStoryGraph(db, key)
        ids = []
        for i in range(1, 12):
            ids.append((await graph.submit(StoryWrite(**create()))).id)
            if i in (4, 5, 6):
                batch = StorySearchBatch(queries=[{}] * 10)
                pages = (await graph.search(batch)).pages
                assert len(pages) == 10
                for page in pages:
                    assert len(page.items) == min(i, 5)
                    assert page.status == ('more' if i == 6 else 'complete')
                    assert bool(page.next_cursor) == (i == 6)
                if i == 6:
                    batch.queries[0].cursor = pages[0].next_cursor
                    last = (await graph.search(batch)).pages[0]
                    assert last.status == 'complete' and not last.next_cursor
                    assert {p.id for p in pages[0].items + last.items} == set(ids)
            if i in (9, 10):
                assert len((await graph.search(StorySearchBatch(queries=[{}] * i))).pages) == i
                result = await graph.details(StoryDetails(ids=ids))
                assert [p.id for p in result.items] == ids
        with pytest.raises(ValidationError):
            StoryDetails(ids=ids)
        with pytest.raises(ValidationError):
            StorySearchBatch(queries=[{}] * 11)
        with pytest.raises(HTTPException) as missing:
            await graph.details(StoryDetails(ids=[ids[0], uuid4()]))
        assert missing.value.status_code == 404


async def test_traversal_budgets(studio):
    client, sessions = studio
    path, change = await setup_relation(client)
    a, b = change['source_id'], change['target_id']
    async with sessions.begin() as db:
        graph = ProjectStoryGraph(db, path.split('/')[1])

        async def person():
            return (await graph.submit(StoryWrite(**(create() | dict(
                attributes=dict(kind='person', display_name='林先生')))))).id

        async def link(source, target, index):
            return await graph.save_relation(RelationWrite(**(change | dict(
                request_id=uuid4(), source_id=source, target_id=target, scope=f'第{index}幕'))))

        goal = await person()
        query = dict(identity=a, peer=goal, direction='forward')
        for field, maximum in [('limit', 3), ('hops', 3), ('node_limit', 300), ('scan_limit', 1000)]:
            with pytest.raises(ValidationError):
                PathQuery(**query, **{field: maximum + 1})
        with pytest.raises(ValidationError):
            DirectQuery(identity=a, limit=21)
        c = await person()
        await link(b, c, 1)
        await link(c, goal, 1)
        for i in range(1, 5):
            await link(a, b, i)
            assert (await graph.paths(PathQuery(**query, hops=2))).status == 'no_match'
            result = await graph.paths(PathQuery(**query, hops=3))
            assert len(result.paths) == min(i, 3)
            assert all(len(steps) == 3 for steps in result.paths)
            assert result.status == ('complete' if i <= 3 else 'limited')
            assert result.reason == ('paths' if i > 3 else None)

        # The isolated target forces expansion of the start and every reachable vertex.
        query['peer'] = await person()
        peers = []
        for i in range(5, 302):
            peer = await person()
            peers.append(peer)
            await link(a, peer, i)
            if i in (19, 20, 21):
                page = await graph.relations(a)
                assert len(page.items) == min(i, 20)
                assert page.status == ('more' if i == 21 else 'complete')
                assert bool(page.next_cursor) == (i == 21)
                if i == 21:
                    last = await graph.query_relations(DirectQuery(identity=a, cursor=page.next_cursor))
                    assert last.status == 'complete' and not last.next_cursor
                    assert len({r.id for r in page.items + last.items}) == 21
            # b and c expand, goal at depth three does not.
            if i in (300, 301):
                result = await graph.paths(PathQuery(**query))
                assert result.status == 'no_match'
        await link(a, await person(), 302)
        assert (await graph.paths(PathQuery(**query))).reason == 'nodes'
        for i in range(303, 1002):
            await link(a, peers[i % len(peers)], i)
            if i >= 999:
                request = DirectQuery(identity=a)
                seen = set()
                while True:
                    page = await graph.query_relations(request)
                    seen.update(edge.id for edge in page.items)
                    if not page.next_cursor:
                        break
                    assert page.status == 'more'
                    request.cursor = page.next_cursor
                assert len(seen) == min(i, 1000)
                assert page.status == ('limited' if i > 1000 else 'complete')
                result = await graph.paths(PathQuery(**query, hops=1))
                assert result.status == ('limited' if i > 1000 else 'no_match')
                assert result.reason == ('relations' if i > 1000 else None)


async def test_released_pages(studio):
    """Observe live public receipt objects independently of the reader's cache layout."""
    client, sessions = studio
    path, change = await setup_relation(client)
    a, b = change['source_id'], change['target_id']
    for i in range(2):
        (await client.post(path, json=change | dict(scope=f'第{i}幕', request_id=str(uuid4())))).raise_for_status()
    query = DirectQuery(identity=a, limit=1)
    key = path.split('/')[1]

    def live():
        gc.collect()
        return sum(isinstance(obj, StoryRelation) and obj.project_id == key for obj in gc.get_objects())

    async with sessions.begin() as db:
        graph = ProjectStoryGraph(db, key)
        ready = asyncio.Event()
        refs = []

        async def run(mode):
            with graph.local_reader() as reader:
                refs.append(weakref.ref(reader))
                cursor = (await reader.query_relations(query)).next_cursor
                assert cursor and live() > 0
                if mode == 'cancel':
                    ready.set()
                    await asyncio.Event().wait()
                if mode == 'failure':
                    await reader.query_relations(DirectQuery(identity=a, peer=b, limit=1, cursor=cursor))
                if mode == 'revoke':
                    access = RelationAccess(identities=frozenset([a]))
                    with pytest.raises(HTTPException) as stale:
                        await reader.query_relations(DirectQuery(identity=a, limit=1, cursor=cursor), access=access)
                    assert stale.value.status_code == 409
                    assert live() == 0
                    assert (await reader.query_relations(query, access=access)).status == 'no_match'

        for _ in range(3):
            await run('complete')
            with pytest.raises(HTTPException) as failed:
                await run('failure')
            assert failed.value.status_code == 409
            del failed
            await run('revoke')
            ready.clear()
            task = asyncio.create_task(run('cancel'))
            await asyncio.wait_for(ready.wait(), timeout=10)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            del task
            await asyncio.sleep(0)
            assert live() == 0
            assert all(ref() is None for ref in refs)
