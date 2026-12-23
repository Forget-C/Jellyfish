"""Project path reads over the authorized direct reader."""
from collections import defaultdict, deque
from itertools import islice

from fastapi import HTTPException

from app.models import StoryDecision
from app.schemas.studio.relation_paths import PathQuery, PathStep, StoryPaths
from app.services.studio.relation_query import read_basis


def _paths(parents, start, node):
    """Walk the predecessor DAG lazily, keeping parallel relations distinct."""
    if node == start:
        yield []
        return
    for previous, step in parents[node]:
        for prefix in _paths(parents, start, previous):
            yield [*prefix, step]


async def shortest_paths(graph, query: PathQuery, access) -> StoryPaths:
    """Finish the first reaching layer only. A truncated layer can still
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
    depth = {query.identity: 0}
    queue = deque([query.identity])
    expanded = 0
    remaining = query.scan_limit
    reason = None
    while queue:
        node = queue.popleft()
        if depth[node] >= depth.get(query.peer, query.hops):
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
                if other not in depth:
                    depth[other] = depth[node] + 1
                    queue.append(other)
                if depth[other] == depth[node] + 1:
                    parents[other].append((node, PathStep(relation=edge, reverse=reverse)))
            if not page.next_cursor:
                if page.status == "limited":
                    reason = "relations"
                break
            request.cursor = page.next_cursor
        if reason:
            break

    paths = list(islice(_paths(parents, query.identity, query.peer), query.limit + 1))
    if len(paths) > query.limit:
        paths.pop()
        reason = reason or "paths"
    for path in paths:
        for step in path:
            endpoints.update((str(step.relation.source_id), str(step.relation.target_id)))
    status = "limited" if reason else "complete" if paths else "no_match"
    return StoryPaths(paths=paths, names={key: names[key] for key in endpoints},
                      basis=basis, status=status, reason=reason)
