"""Intersect authorized contacts by stable identity, keeping separate periods."""
from collections import defaultdict
from itertools import islice

from fastapi import HTTPException

from app.services.studio.story_search import cursor
from app.schemas.studio.common_neighbors import CommonNeighbor, CommonNeighbors, NeighborQuery
from app.schemas.studio.relation_paths import PathStep
from app.services.studio.story_periods import common_period


async def _contacts(graph, side, access, limit, names):
    request = side.direct(limit)
    groups = defaultdict(list)
    while True:
        page = await graph.query_relations(request, access=access)
        names.update(page.names)
        for edge in page.items:
            if any(value is not None and getattr(edge, key) != value
                   for key, value in (("position", side.position), ("condition", side.condition), ("scope", side.scope))):
                continue
            reverse = edge.target_id == side.identity
            neighbor = edge.source_id if reverse else edge.target_id
            groups[neighbor].append(PathStep(relation=edge, reverse=reverse))
        if not page.next_cursor:
            return groups, page
        request.cursor = page.next_cursor


def _pairs(left, right, query):
    for neighbor, contacts in left.items():
        for first in contacts:
            for second in right.get(neighbor, ()):
                status, start, end = "historical", None, None
                if query.simultaneous:
                    status, start, end = common_period(
                        (first.relation, second.relation), query.year_from, query.year_to)
                yield CommonNeighbor(neighbor=neighbor, left=first, right=second,
                                     time_status=status, year_from=start, year_to=end)


async def common_neighbors(graph, query: NeighborQuery, access) -> CommonNeighbors:
    """Read both sides under the same project lock, never materialize a cross product."""
    names = {}
    left, a = await _contacts(graph, query.left, access, query.scan_limit, names)
    right, b = await _contacts(graph, query.right, access, query.scan_limit, names)
    scope = [a.basis, query.model_dump(mode="json", exclude={"cursor"})]
    offset = int(query.cursor.split("-")[0]) if query.cursor else 0
    if query.cursor and (offset >= query.scan_limit or query.cursor != cursor(scope, offset)):
        raise HTTPException(409, "授权、条件或读取依据已变化，请重新查阅")
    stop = min(offset + query.limit, query.scan_limit)
    items = list(islice(_pairs(left, right, query), offset, stop + 1))
    reason = "relations" if "limited" in (a.status, b.status) else None
    continuation = None
    if len(items) > stop - offset:
        items.pop()
        if stop == query.scan_limit:
            reason = "pairs"
        else:
            continuation = cursor(scope, stop)
    status = "more" if continuation else "limited" if reason else "complete" if items else "no_match"
    keys = {str(query.left.identity), str(query.right.identity), *(str(item.neighbor) for item in items)}
    return CommonNeighbors(items=items, names={key: names[key] for key in keys}, basis=a.basis,
                           status=status, reason=reason, next_cursor=continuation)
