"""Same authorized story periods through both public graph readers."""
import asyncio
import gc
import tracemalloc
import weakref
from uuid import uuid4

import pytest

from app.schemas.studio.relation_paths import PathQuery
from app.services.studio.relation_query import RelationAccess
from app.services.studio.story_identities import ProjectStoryGraph
from tests.test_graph_memory_mysql import load, populate
from tests.test_project_relations_mysql import identity, setup_relation, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def test_period_and_visibility(studio):
    client, sessions = studio
    url, change = await setup_relation(client)
    a, b = change['source_id'], change['target_id']
    people = url.replace('story-relations', 'story-identities')
    c, d, e, f, g = [await identity(client, people, name) for name in '甲乙丙丁戊']

    async def link(left, right, start, end):
        body = change | dict(source_id=left, target_id=right, request_id=str(uuid4()),
                             start_year=start, end_year=end, evidence=f'卷宗 {start} 至 {end}')
        (await client.post(url, json=body)).raise_for_status()

    # Adjacent intersections exist, but the entire first chain has none.
    for edge in [(a, c, 1, 4), (c, d, 4, 6), (d, b, 6, 7),
                 (a, e, 3, 6), (e, f, 5, 7), (f, b, 6, 9),
                 (a, g, None, None), (g, b, 3, 9), (a, b, 1, 2)]:
        await link(*edge)

    query = PathQuery(identity=a, peer=b, direction='forward', simultaneous=True, year_from=3, year_to=9)
    async with sessions() as db:
        sql = ProjectStoryGraph(db, url.split('/')[1])
        with sql.local_reader() as local:
            for allowed in [(a, b, c, d, e, f, g), (a, b, c, d, f, g), (a, b, c, d), (a, b, c, d, e, f, g)]:
                access = RelationAccess(identities=frozenset(allowed))
                answer = await sql.paths(query, access=access)
                assert await local.paths(query, access=access) == answer
                assert [len(path) for path in answer.uncertain_paths] == ([2] if g in allowed else [])
                if e in allowed:
                    path, = answer.paths
                    assert [str(step.relation.target_id) for step in path] == [e, f, b]
                    assert [(p.year_from, p.year_to) for p in answer.periods] == [(6, 6)]
                else:
                    assert not answer.paths and e not in answer.model_dump_json()
                    if g not in allowed:
                        assert answer.status == 'no_match'


async def test_concurrent_period_readers(studio):
    """Cancel and fail readers only after all have loaded and searched the three-hop fan."""
    _, sessions = studio
    key, ids = await populate(studio, 71, 'fan')
    query = PathQuery(identity=ids[0], peer=ids[55], direction='forward',
                      simultaneous=True, year_from=5, year_to=7)
    refs = []
    ready = asyncio.Queue()
    release = asyncio.Event()

    async def read(mode):
        async with sessions.begin() as db:
            with ProjectStoryGraph(db, key).local_reader() as local:
                refs.append(weakref.ref(local))
                assert await load(local, query) == 20
                answer = await local.paths(query)
                assert answer.status == 'limited' and answer.reason in ('relations', 'nodes')
                assert len(answer.paths) == len(answer.periods) == 3
                assert all(len(path) == 3 for path in answer.paths)
                await ready.put((answer.reason, len(answer.model_dump_json().encode())))
                await release.wait()
                if mode == 'revoked':
                    await local.paths(query, access=RelationAccess(identities=frozenset()))

    gc.collect()
    tracemalloc.start()
    try:
        tasks = [asyncio.create_task(read(mode)) for mode in ('ok', 'cancel', 'revoked')]
        try:
            samples = [await asyncio.wait_for(ready.get(), 60) for _ in tasks]
            tasks[1].cancel()
            release.set()
            outcomes = await asyncio.gather(*tasks, return_exceptions=True)
            assert outcomes[0] is None and isinstance(outcomes[1], asyncio.CancelledError)
            assert outcomes[2].status_code == 403
            del outcomes
        finally:
            release.set()
            await asyncio.gather(*tasks, return_exceptions=True)
        del tasks
        await asyncio.sleep(0)
        gc.collect()
        retained, peak = tracemalloc.get_traced_memory()
        print('simultaneous fan', samples, retained, peak, flush=True)
        assert not any(ref() for ref in refs)
        assert retained < 2 * 1024**2 and peak < 48 * 1024**2
    finally:
        tracemalloc.stop()
