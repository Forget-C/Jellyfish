"""Inclusive story years, independent of revision dates."""
from collections.abc import Iterable

from typing import Protocol


class Period(Protocol):
    """Inclusive bounds supplied by a relation or a traversal step."""

    @property
    def start_year(self) -> int | None: ...

    @property
    def end_year(self) -> int | None: ...


def common_period(edges: Iterable[Period], start: int | None = None, end: int | None = None):
    """Intersect possible and proven years separately across a nonempty chain.

    A single known endpoint proves only that year, but rules out years beyond
    that boundary. A missing date never extends the proven interval.
    """
    lower, upper = start, end
    proven_start, proven_end = start, end
    unknown = False
    for edge in edges:
        left, right = edge.start_year, edge.end_year
        if left is not None:
            lower = left if lower is None else max(lower, left)
        if right is not None:
            upper = right if upper is None else min(upper, right)
        if lower is not None and upper is not None and lower > upper:
            return "disjoint", None, None
        if left is None and right is None:
            unknown = True
            continue
        first = left if left is not None else right
        last = right if right is not None else left
        proven_start = first if proven_start is None else max(first, proven_start)
        proven_end = last if proven_end is None else min(last, proven_end)
    if unknown or proven_start is None or proven_start > proven_end:
        return "unknown", None, None
    return "match", proven_start, proven_end
