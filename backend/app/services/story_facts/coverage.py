"""剧情事实依据的原文定位。坐标为 Unicode 字符半开区间。"""

from dataclasses import dataclass, field

Span = tuple[int, int]
_CHECKED = {'checked', 'reused', 'no_additions'}
_OUTCOMES = _CHECKED | {'unprocessed', 'failed', 'truncated', 'review'}


@dataclass(frozen=True)
class Selection:
    """在指定单元内选取原文。重复片段按相对偏移或从 1 起的出现次序区分，重叠也计数。"""

    unit: str
    quote: str
    offset: int | None = None
    occurrence: int | None = None


@dataclass
class Coverage:
    """引用按判断和选段序号报告，只有整组有效才交付该判断的定位。"""

    missing_facts: set[str] = field(default_factory=set)
    locations: dict[str, list[Span]] = field(default_factory=dict)
    reference_errors: dict[str, list[tuple[int, str]]] = field(default_factory=dict)
    invalid_rows: dict[int, str] = field(default_factory=dict)
    outcomes: dict[str, list[Span]] = field(default_factory=dict)
    checked: list[Span] = field(default_factory=list)
    body_errors: list[tuple[str, Span | None]] = field(default_factory=list)


def _locate(source: str, units: dict[str, Span], item: Selection) -> Span | str:
    if item.unit not in units:
        return 'unknown_unit'
    if not item.quote:
        return 'empty_quote'
    start, end = units[item.unit]
    if not 0 <= start < end <= len(source):
        return 'out_of_bounds'
    if item.occurrence is not None:
        return _at_occurrence(source, item, start, end)
    if item.offset is not None:
        return _at_offset(source, item.quote, start, end, item.offset)
    return _unique_quote(source, item.quote, start, end)


def _unique_quote(source: str, quote: str, start: int, end: int) -> Span | str:
    first = source.find(quote, start, end)
    if first < 0:
        return 'quote_mismatch'
    if source.find(quote, first + 1, end) >= 0:
        return 'ambiguous'
    return first, first + len(quote)


def _at_occurrence(source: str, item: Selection, start: int, end: int) -> Span | str:
    occurrence = item.occurrence
    if isinstance(occurrence, bool) or not isinstance(occurrence, int) or occurrence < 1:
        return 'invalid_occurrence'
    position = start - 1
    for _ in range(occurrence):
        # 每次前进一个字符，保留与上一处重叠的原文匹配。
        position = source.find(item.quote, position + 1, end)
        if position < 0:
            return 'quote_mismatch'
    if item.offset is not None and item.offset != position - start:
        return 'quote_mismatch'
    return position, position + len(item.quote)


def _at_offset(source, quote, start, end, offset):
    if offset < 0 or start + offset + len(quote) > end:
        return 'out_of_bounds'
    if not source.startswith(quote, start + offset):
        return 'quote_mismatch'
    return start + offset, start + offset + len(quote)


def locate_selections(source: str, units: dict[str, Span],
                      selections: list[Selection]) -> list[Span | str]:
    """逐处返回原文范围或待核对原因，不将相隔的引文合并。"""
    return [_locate(source, units, item) for item in selections]


def check_coverage(source: str, units: dict[str, Span], body: list[Selection],
                   references: dict[str, list[Selection]], *,
                   outcomes: list[str] | None = None,
                   required: set[str] | None = None) -> Coverage:
    """按给定的原文单元核验判断依据，共享标注不消费正文。

    outcomes 与正文逐行对应，省略时沿用仅提交成功行的约定。只有实际
    核对、可靠复用及明确无新增进入 checked 并集，其余状态仅保留位置。
    required 由调用方提供，仅检查是否有可定位依据，不判定语义正确性。
    """
    result = Coverage()
    spans = []
    previous = -1
    if outcomes is None:
        outcomes = ['checked'] * len(body)
    for row, (item, state) in enumerate(zip(body, outcomes, strict=True)):
        if state not in _OUTCOMES:
            raise ValueError(f'未知正文处理状态：{state}')
        span = _locate(source, units, item)
        if isinstance(span, str):
            result.invalid_rows[row] = span
            result.body_errors.append((span, units.get(item.unit)))
            continue
        result.outcomes.setdefault(state, []).append(span)
        if state not in _CHECKED:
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
        if start < end and end > cursor:
            if result.checked and start <= cursor:
                result.checked[-1] = (result.checked[-1][0], end)
            else:
                result.checked.append((start, end))
        cursor = max(cursor, end)

    for name, selections in references.items():
        spans = []
        for index, span in enumerate(locate_selections(source, units, selections)):
            if isinstance(span, str):
                result.reference_errors.setdefault(name, []).append((index, span))
            else:
                spans.append(span)
        if selections and name not in result.reference_errors:
            result.locations[name] = spans
    result.missing_facts = (required or set()).difference(result.locations)
    return result
