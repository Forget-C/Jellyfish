"""对照转换前的直接映射，逐字段核验候选。"""

from collections import Counter
from dataclasses import dataclass

from app.services.story_facts.source_units import source_units
from app.services.story_facts.coverage import locate_selections
from app.services.structured_script.mapping import MappingEntry, ScriptMapping


@dataclass(frozen=True)
class FieldCheck:
    """原值从原稿取回，映射保留原处和目标。"""

    field: str
    original: str | None
    entry: MappingEntry | None
    baseline: MappingEntry | None
    reason: str


@dataclass(frozen=True)
class VerbatimReport:
    """逐字差异与语义待核对可同时存在。"""

    preserved: tuple[FieldCheck, ...]
    differences: tuple[FieldCheck, ...]
    unverified: tuple[FieldCheck, ...]


def check_verbatim(source: str, direct: ScriptMapping, candidate: ScriptMapping) -> VerbatimReport:
    """按首次转换时确定的目标逐处核对。"""
    units = source_units(source)
    entries = {item.target_id: item for item in candidate.entries}
    preserved = []
    differences = []
    unverified = []
    targets = {item.target_id for item in direct.entries}
    by_source = {}
    for entry in candidate.entries:
        if entry.target_id not in targets:
            by_source.setdefault(entry.sources, []).append(entry)
    # 目标更名后仅在两侧均唯一时按出处配对，避免共享说话人被重复核实。
    unmatched = Counter(item.sources for item in direct.entries if item.target_id not in entries)
    matched = set()
    for item in direct.entries:
        entry = entries.get(item.target_id)
        matches = by_source.get(item.sources, [])
        if not entry and len(matches) == 1 and unmatched[item.sources] == 1:
            entry = matches[0]
        if entry:
            matched.add(entry.target_id)
        location, = item.sources
        span, = locate_selections(source, units, [location.evidence])
        if location.issue or not location.span or location.span != span:
            unverified.append(FieldCheck(item.field, None, entry, item, 'unlocated'))
            continue
        value = source[slice(*span)]
        if not item.method:
            unverified.append(FieldCheck(item.field, value, entry, item, item.destination))
            continue
        if not entry and matches:
            unverified.append(FieldCheck(item.field, value, None, item, 'ambiguous'))
            continue
        if entry and any(s.issue or not s.span for s in entry.sources):
            unverified.append(FieldCheck(item.field, value, entry, item, 'unlocated'))
            continue
        if entry and entry.method in ('inference', 'paraphrase'):
            unverified.append(FieldCheck(item.field, value, entry, item, entry.method))
        reason = ''
        if not entry:
            reason = 'missing'
        elif (item.sources, item.field, item.scene_id) != (entry.sources, entry.field, entry.scene_id):
            reason = 'reference'
        elif value != entry.text:
            reason = 'text'
        group = differences if reason else preserved
        group.append(FieldCheck(item.field, value, entry, item, reason))
    for entry in candidate.entries:
        if entry.target_id not in matched:
            unverified.append(FieldCheck(entry.field, None, entry, None, entry.method))
    return VerbatimReport(tuple(preserved), tuple(differences), tuple(unverified))
