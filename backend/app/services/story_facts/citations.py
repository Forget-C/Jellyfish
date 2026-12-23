"""按判断核验章节原文出处，保留部分可查证的位置。"""

from dataclasses import dataclass

from app.services.story_facts.coverage import Selection, Span, locate_selections
from app.services.story_facts.source_units import source_units


@dataclass
class Citations:
    """parts 逐处保留位置或错误，locations 仅包含出处全部齐备的判断。"""

    parts: dict[str, list[Span | str]]
    editable: dict[str, list[int]]

    @property
    def locations(self) -> dict[str, list[Span]]:
        """位置齐备只说明可以回读，不确认语义。"""
        return {key: spans for key, spans in self.parts.items() if all(isinstance(s, tuple) for s in spans)}


@dataclass(frozen=True, kw_only=True)
class Within(Selection):
    """引用必须落在同一单元内可独立定位的上下文或动作中。"""

    context: Selection


def _covered(span, ranges):
    return any(a <= span[0] and span[1] <= b for a, b in ranges)


def _locate(source, units, item, readable):
    if item.offset is not None and (isinstance(item.offset, bool) or not isinstance(item.offset, int)):
        return 'invalid_offset'
    unit = units.get(item.unit)
    if unit is None or _covered(unit, readable):
        return locate_selections(source, units, [item])[0]
    # 局部授权不泄露范围外的匹配次数。次序依赖此前全部文字。
    if item.occurrence is not None:
        limit = next((b for a, b in readable if a <= unit[0] < b), None)
        if limit is None:
            return 'not_readable'
        ranges = [(unit[0], limit)]
    elif item.offset is not None:
        start = unit[0] + item.offset
        if not _covered((start, start + len(item.quote)), readable):
            return 'not_readable'
        return locate_selections(source, units, [item])[0]
    else:
        ranges = [(max(a, unit[0]), min(b, unit[1])) for a, b in readable]
    return _unique_readable_match(source, item, ranges)


def _unique_readable_match(source, item, ranges):
    matches = set()
    for start, end in ranges:
        if start < end:
            found, = locate_selections(source, {item.unit: (start, end)}, [item])
            if found == 'ambiguous':
                return found
            if isinstance(found, tuple):
                matches.add(found)
    if not matches:
        return 'not_readable'
    return matches.pop() if len(matches) == 1 else 'ambiguous'


def _resolve(source, units, item, readable):
    if not isinstance(item, Within):
        return _locate(source, units, item, readable)
    if item.context.unit != item.unit:
        return 'context_mismatch'
    context = _locate(source, units, item.context, readable)
    if isinstance(context, str):
        return context
    if item.offset is None and item.occurrence is None:
        return locate_selections(source, {item.unit: context}, [item])[0]
    # 显式位置始终相对原单元，不能在缩小后的语境内重新编号。
    span = _locate(source, units, item, readable)
    if isinstance(span, tuple) and not context[0] <= span[0] < span[1] <= context[1]:
        return 'context_mismatch'
    return span


def check_citations(source: str, judgments: dict[str, list[Selection]], *,
                    readable: list[Span] | None = None, writable: tuple[Span, ...] | list[Span] = ()) -> Citations:
    """从当前原稿重建单元。未限定时全文可读，默认不可改，editable 仅列可改出处序号。"""
    for a, b in [*(readable or []), *writable]:
        if any(not isinstance(i, int) or isinstance(i, bool) for i in (a, b)) or not 0 <= a < b <= len(source):
            raise ValueError('原文授权范围无效')
    units = source_units(source)
    if readable is None:
        readable = [(0, len(source))]
    parts = {key: [_resolve(source, units, item, readable) for item in items] or ['missing_reference']
             for key, items in judgments.items()}
    result = Citations(parts, {})
    for key, spans in result.locations.items():
        indexes = [i for i, span in enumerate(spans) if _covered(span, writable)]
        if indexes:
            result.editable[key] = indexes
    return result
