"""Project path reads over the authorized direct reader."""
from collections import defaultdict, deque
from itertools import islice
from typing import NamedTuple
from uuid import UUID

from fastapi import HTTPException

from app.models import StoryDecision
from app.schemas.studio.relation_paths import PathPeriod, PathQuery, PathStep, StoryPaths
from app.services.studio.relation_query import read_basis
from app.services.studio.story_periods import common_period


class Visit(NamedTuple):
    """Parallel edges with identical periods can share a frontier state."""

    identity: UUID
    start_year: int | None
    end_year: int | None


def _paths(parents, start, node):
    """Walk the predecessor DAG lazily, keeping parallel relations distinct."""
    if node == start:
        yield []
        return
    for previous, step in parents[node]:
        for prefix in _paths(parents, start, previous):
            yield [*prefix, step]


async def shortest_paths(graph, query: PathQuery, access) -> StoryPaths:
    """Finish the first proven layer only. A truncated layer can still
    prove shortest distance because all earlier layers have been exhausted.
    """
    endpoints = {str(query.identity), str(query.peer)}
    if access.identities is not None and not endpoints.issubset(access.identities):
        raise HTTPException(403, "无权查阅此关系")
    basis = await read_basis(graph.db, graph.project_id, access)
    people = await graph.db.scalars(graph.current_receipts().where(StoryDecision.identity_id.in_(endpoints)))
    names = {row["id"]: row["attributes"]["display_name"] for row in people}
    if names.keys() != endpoints:
        raise HTTPException(404, "找不到本项目的关系端点")

    parents = defaultdict(list)
    start = (query.identity, ())
    depth = {start: 0}
    queue = deque([start])
    shortest = query.hops
    goals = []
    uncertain = []
    expanded = 0
    remaining = query.scan_limit
    reason = None
    while queue:
        state = queue.popleft()
        node, trail = state
        if depth[state] >= shortest:
            break
        if not remaining:
            reason = "relations"
            break
        if expanded >= query.node_limit:
            reason = "nodes"
            break
        expanded += 1
        request = query.neighbors(node, remaining)
        while True:
            page = await graph.query_relations(request, access=access)
            names.update(page.names)
            remaining -= len(page.items)
            for edge in page.items:
                reverse = edge.target_id == node
                other = edge.source_id if reverse else edge.target_id
                status = "historical"
                history = ()
                if query.simultaneous:
                    if any(visit.identity == other for visit in trail):
                        continue
                    history = (*trail, Visit(node, edge.start_year, edge.end_year))
                    status, _, _ = common_period(history, query.year_from, query.year_to)
                    if status == "disjoint":
                        continue
                child = (other, history)
                distance = depth[state] + 1
                if child not in depth:
                    depth[child] = distance
                    if other == query.peer:
                        if status == "unknown":
                            uncertain.append(child)
                        else:
                            goals.append(child)
                            shortest = distance
                    else:
                        queue.append(child)
                if depth[child] == distance:
                    parents[child].append((state, PathStep(relation=edge, reverse=reverse)))
            if not page.next_cursor:
                if page.status == "limited":
                    reason = "relations"
                break
            request.cursor = page.next_cursor
        if reason:
            break

    # Confirmed paths take priority within the shared output budget.
    candidates = ((goal, path) for goal in (*goals, *uncertain) for path in _paths(parents, start, goal))
    paths, periods, pending = [], [], []
    for goal, path in islice(candidates, query.limit + 1):
        if len(paths) + len(pending) == query.limit:
            reason = reason or "paths"
            break
        if goal[1]:
            status, first, last = common_period(goal[1], query.year_from, query.year_to)
            if status == "match":
                periods.append(PathPeriod(year_from=first, year_to=last))
                paths.append(path)
            else:
                pending.append(path)
        else:
            paths.append(path)
        for step in path:
            endpoints.update((str(step.relation.source_id), str(step.relation.target_id)))
    status = "limited" if reason else "complete" if paths or pending else "no_match"
    return StoryPaths(paths=paths, periods=periods, uncertain_paths=pending,
                      names={key: names[key] for key in endpoints}, basis=basis, status=status, reason=reason)
