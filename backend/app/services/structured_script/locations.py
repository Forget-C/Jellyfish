"""剧本转换输入的逐处原文核对。"""

from bisect import bisect_left, bisect_right
from dataclasses import dataclass

from app.services.chapters.revision import locate_quote, quote_context
from app.services.story_facts.coverage import Selection, Span, locate_selections
from app.services.story_facts.source_units import source_units


@dataclass(frozen=True)
class ScriptLocation:
    """保留原始请求与当前原稿中的 Unicode 半开区间。"""

    evidence: Selection | str
    span: Span | None
    units: tuple[str, ...]
    issue: str | None = None
    original_span: Span | None = None


def _coordinate(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _resolve(source, units, item):
    if isinstance(item, str):
        item = Selection("body", item)
    if item.offset is not None and not _coordinate(item.offset):
        return "invalid_offset"
    if item.unit == "body":
        units = {"body": (0, len(source))}
    span, = locate_selections(source, units, [item])
    return span


def _project(before, source, original):
    if before == source:
        return original, None
    quote = before[slice(*original)]
    expected = quote_context(before, *original)
    start = locate_quote(source, quote, expected)
    if start is None:
        return None, 'ambiguous' if quote in source else 'quote_mismatch'
    span = start, start + len(quote)
    return span, None if quote_context(source, *span) == expected else 'context_changed'


def authorized_ranges(source: str, allowed: list[Span]) -> list[Span]:
    """仅合并有效的相邻或重叠授权区间。"""
    scope = []
    valid = ((a, b) for a, b in allowed if _coordinate(a) and _coordinate(b))
    for left, right in sorted(valid):
        if not 0 <= left < right <= len(source):
            continue
        if scope and left <= scope[-1][1]:
            scope[-1] = (scope[-1][0], max(right, scope[-1][1]))
        else:
            scope.append((left, right))
    return scope


def locate_script_sources(source: str, evidence: list[Selection | str], *,
                          allowed: list[Span], previous: str | None = None) -> list[ScriptLocation]:
    """按输入顺序核对单元选段或可跨行的裸摘录。改稿时先在 previous 核实旧依据。

    Selection("body", quote, offset=位置) 使用全文绝对位置，可区分重复的跨行摘录。
    allowed 仅指定当前稿可用范围。全文可用于消歧，语境变化的位置仅供复核。
    """
    before = source if previous is None else previous
    units = source_units(source)
    names = tuple(units)
    starts = [a for a, _ in units.values()]
    ends = [b for _, b in units.values()]
    old_units = units if before == source else source_units(before)
    scope = authorized_ranges(source, allowed)
    results = []
    for item in evidence:
        original = _resolve(before, old_units, item)
        if isinstance(original, str):
            results.append(ScriptLocation(item, None, (), original))
            continue
        span, issue = _project(before, source, original)
        if span and not any(a <= span[0] and span[1] <= b for a, b in scope):
            results.append(ScriptLocation(item, None, (), 'outside_scope'))
            continue
        keys = names[bisect_right(ends, span[0]):bisect_left(starts, span[1])] if span else ()
        results.append(ScriptLocation(item, span, keys, issue, original))
    return results
