"""剧情事实依据的原文定位。坐标为 Unicode 字符半开区间。"""

from dataclasses import dataclass, field

Span = tuple[int, int]


@dataclass(frozen=True)
class Selection:
    """在指定单元内选取原文。重复片段须给出相对单元起点的偏移。"""

    unit: str
    quote: str
    offset: int | None = None


@dataclass
class Coverage:
    """引用按判断和选段序号报告，只有整组有效才交付该判断的定位。"""

    missing_facts: set[str] = field(default_factory=set)
    locations: dict[str, list[Span]] = field(default_factory=dict)
    reference_errors: dict[str, list[tuple[int, str]]] = field(default_factory=dict)
    invalid_rows: dict[int, str] = field(default_factory=dict)
    body_errors: list[tuple[str, Span | None]] = field(default_factory=list)


def _locate(source: str, units: dict[str, Span], item: Selection) -> Span | str:
    if item.unit not in units:
        return 'unknown_unit'
    if not item.quote:
        return 'empty_quote'
    start, end = units[item.unit]
    if not 0 <= start < end <= len(source):
        return 'out_of_bounds'
    offset = item.offset
    if offset is None:
        first = source.find(item.quote, start, end)
        if first < 0:
            return 'quote_mismatch'
        if source.find(item.quote, first + 1, end) >= 0:
            return 'ambiguous'
        offset = first - start
    return _at_offset(source, item.quote, start, end, offset)


def _at_offset(source, quote, start, end, offset):
    if offset < 0 or start + offset + len(quote) > end:
        return 'out_of_bounds'
    if not source.startswith(quote, start + offset):
        return 'quote_mismatch'
    return start + offset, start + offset + len(quote)


def check_coverage(source: str, units: dict[str, Span], body: list[Selection],
                   references: dict[str, list[Selection]], *,
                   required: set[str] | None = None) -> Coverage:
    """按给定的原文单元核验判断依据，共享标注不消费正文。

    required 由调用方提供，仅检查是否有可定位依据，不判定语义正确性。
    """
    result = Coverage()
    spans = []
    previous = -1
    for row, item in enumerate(body):
        span = _locate(source, units, item)
        if isinstance(span, str):
            result.invalid_rows[row] = span
            result.body_errors.append((span, units.get(item.unit)))
            continue
        if span[0] < previous:
            result.body_errors.append(('out_of_order', span))
        previous = span[0]
        spans.append(span)

    # 独立检查区间并集，避免把错序误报为漏读。忽略正文之间的排版空白。
    cursor = 0
    for start, end in sorted(spans) + [(len(source), len(source))]:
        if start < cursor:
            result.body_errors.append(('duplicate', (start, min(cursor, end))))
        elif gap := source[cursor:start].strip():
            left = source.index(gap, cursor, start)
            result.body_errors.append(('gap', (left, left + len(gap))))
        cursor = max(cursor, end)

    for name, selections in references.items():
        spans = []
        for index, selection in enumerate(selections):
            span = _locate(source, units, selection)
            if isinstance(span, str):
                result.reference_errors.setdefault(name, []).append((index, span))
            else:
                spans.append(span)
        if selections and name not in result.reference_errors:
            result.locations[name] = spans
    result.missing_facts = (required or set()).difference(result.locations)
    return result
