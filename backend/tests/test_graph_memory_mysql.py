"""Run with isolated_mysql pytest -s for per-phase Python allocation samples."""
import asyncio
import gc
import random
import tracemalloc
import weakref
from contextlib import AsyncExitStack
from uuid import uuid4

import pytest

from app.schemas.studio.relation_paths import PathQuery
from app.schemas.studio.story_identities import StoryWrite
from app.schemas.studio.story_relations import DirectQuery, RelationWrite
from app.services.studio.story_identities import ProjectStoryGraph, ProjectStoryGraphReader
from tests.test_story_identities_mysql import project, studio

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def edges(n, shape):
    """Same seeds, hub and layer sizes as .scratch/project-story-graph/bench.py and memory_probe.py."""
    if shape == 'fan':
        layers = [[0], range(1, 21), range(21, 41), range(41, 56), range(56, 71)]
        return [(a, 1, b) for left, right in zip(layers, layers[1:]) for a in left for b in right]
    hub = shape == 'hub'
    rng = random.Random(4801 + hub)
    result = [(0, 1, 1), (1, 2, 3), (3, 3, 4), (0, 1, 2), (2, 2, 3),
              (1, 4, 4), (2, 4, 4), (4, 2, 1), (1, 3, 3)]
    while len(result) < {30: 60, 100: 300, 300: 1000}[n]:
        a, b = rng.sample(range(5, n - 1), 2)
        edge = a, rng.randint(1, 4), 5 if hub and rng.random() < 0.45 else b
        if a != edge[2] and edge not in result:
            result.append(edge)
    return result


async def populate(studio, n, shape):
    client, sessions = studio
    key = (await project(client)).split('/')[1]
    ids = []
    async with sessions.begin() as db:
        graph = ProjectStoryGraph(db, key)
        for i in range(n):
            item = await graph.submit(StoryWrite(request_id=uuid4(), expected_revision=0,
                attributes=dict(kind='person', display_name='林先生' if i in (1, 2) else f'人物{i}')))
            ids.append(item.id)
        for a, kind, b in edges(n, shape):
            await graph.save_relation(RelationWrite(
                request_id=uuid4(), expected_revision=0, source_id=ids[a], target_id=ids[b],
                semantic='older_sibling', kinship_type='收养', term='哥哥', confirmed_setting=True,
                scope=f'第{kind}幕', start_year=kind, end_year=10, evidence=f'设定 {a} 是 {b} 的年长手足'))
    return key, ids


async def load(reader: ProjectStoryGraphReader, query):
    page = query.neighbors(query.identity, query.scan_limit)
    count = 0
    while True:
        result = await reader.query_relations(page)
        count += len(result.items)
        if not result.next_cursor:
            return count
        page.cursor = result.next_cursor


async def measure(sessions, key, query, concurrency, rounds):
    """Trace simultaneous readers together. Keep one answer per reader until serialization."""
    async with AsyncExitStack() as stack:
        readers = []
        for _ in range(concurrency):
            db = await stack.enter_async_context(sessions.begin())
            readers.append(stack.enter_context(ProjectStoryGraph(db, key).local_reader()))
        loaded = await asyncio.gather(*(load(reader, query) for reader in readers))
        build, peak = tracemalloc.get_traced_memory()
        tracemalloc.reset_peak()
        for _ in range(rounds - 1):
            answers = await asyncio.gather(*(reader.paths(query) for reader in readers))
            assert all(answer == answers[0] for answer in answers)
            del answers
        answers = await asyncio.gather(*(reader.paths(query) for reader in readers))
        extra = tracemalloc.get_traced_memory()[1] - build
        if query.hops == 4:
            for answer in answers:
                assert answer.reason == 'paths' and len(answer.paths) == 3
                assert all(len(path) == 4 for path in answer.paths)
                assert len({tuple(step.relation.id for step in path) for path in answer.paths}) == 3
        else:
            assert all(answer.status in ('no_match', 'limited') for answer in answers)
        size = sum(len(answer.model_dump_json().encode()) for answer in answers)
        refs = [weakref.ref(reader) for reader in readers]
    return sum(loaded), peak, extra, size, refs


@pytest.mark.parametrize('n,shape', [(n, shape) for n in (30, 100, 300) for shape in ('spread', 'hub')]
                         + [(300, 'fan')])
async def test_memory(studio, n, shape):
    _, sessions = studio
    key, ids = await populate(studio, n, shape)
    if shape == 'fan':
        assert len(edges(n, shape)) == 945
        # Only here: 20 × 20 × 15 × 15 routes, 6,000 per reachable endpoint.
        query = PathQuery(identity=ids[0], peer=ids[70], direction='forward').model_copy(update={'hops': 4})
    else:
        query = PathQuery(identity=ids[5], peer=ids[-1])
    for concurrency, rounds in [(1, 1), (1, 3), (3, 1)]:
        gc.collect()
        tracemalloc.start()
        try:
            count, build, extra, size, refs = await measure(sessions, key, query, concurrency, rounds)
            await asyncio.sleep(0)
            gc.collect()
            retained = tracemalloc.get_traced_memory()[0]
            assert not any(ref() for ref in refs)
            # Synthetic regression budgets, not RSS limits for application workers.
            assert max(build, extra) < 16 * 1024**2 * concurrency
            assert retained < 2 * 1024**2
            print('memory', n, shape, concurrency, rounds, count, build, extra, size, retained, flush=True)
        finally:
            tracemalloc.stop()
