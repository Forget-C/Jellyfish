"""按预先核对的语义关系复查剧情事实的依据。"""

from collections.abc import Container
from dataclasses import dataclass, field, replace
from typing import Literal

from .citations import Citations
from .coverage import Span

Strength = Literal['直接', '间接', '弱线索']
_STRENGTHS = ('直接', '间接', '弱线索')


@dataclass(frozen=True)
class EvidenceScope:
    """时期与条件参与精确匹配，证明限定的出处仍须列入组内必要材料。"""

    scope: str
    period: str
    condition: str


@dataclass
class EvidenceGroup:
    """origins 引用原始资料标识，转述沿用原标识。"""

    claim: str
    scope: str | EvidenceScope
    source: str
    strength: Strength
    origins: set[str]
    refutes: bool = False

    def __post_init__(self):
        if self.strength not in _STRENGTHS:
            raise ValueError('未知依据力度')


@dataclass
class EvidenceReview:
    """同一组原始依据的不同表述共同展示。"""

    support: dict[frozenset[str], list[EvidenceGroup]] = field(default_factory=dict)
    counter: dict[frozenset[str], list[EvidenceGroup]] = field(default_factory=dict)
    clues: list[EvidenceGroup] = field(default_factory=list)
    recognitions: list[EvidenceGroup] = field(default_factory=list)
    incomplete: list[tuple[EvidenceGroup, set[str]]] = field(default_factory=list)
    breaks: dict[str, tuple[str, str]] = field(default_factory=dict)
    verified: dict[str, list[Span]] = field(default_factory=dict)

    def new_evidence(self, read: list[Span]) -> set[Span]:
        """在同一稿内，只列完整支持或反证组中此前未读的原文范围。"""
        remaining = {span for group in (*self.support, *self.counter)
                     for key in group for span in self.verified.get(key, ())}
        for start, end in read:
            if not 0 <= start < end:
                raise ValueError('已读范围无效')
            remaining = {(a, b) for left, right in remaining
                         for a, b in ((left, min(start, right)), (max(end, left), right)) if a < b}
        return remaining


def review_evidence(claim: str, scope: str | EvidenceScope, groups: list[EvidenceGroup],
                    available: Container[str], *, roots: dict[str, str] | None = None,
                    locations: dict[str, list[Span]] | None = None) -> EvidenceReview:
    """仅复核给定判断和适用范围，位置本身不表示支持。"""
    result = EvidenceReview()
    canonical = {}
    for group in groups:
        if (group.claim, group.scope) != (claim, scope):
            continue
        missing = {key for key in group.origins if key not in available}
        if missing or not group.origins:
            result.incomplete.append((group, missing))
            continue
        if group.source == '人工认可':
            result.recognitions.append(group)
        elif group.strength == '弱线索':
            result.clues.append(group)
        else:
            index = result.counter if group.refutes else result.support
            keys = group.origins if roots is None else (roots[key] for key in group.origins)
            origins = frozenset(keys)
            if locations is not None:
                # 单条多处引用与分列的必要材料可指向同一组原句。
                spans = frozenset(span for key in origins for span in locations[key])
                origins = canonical.setdefault((group.refutes, spans), origins)
            index.setdefault(origins, []).append(group)
    return result


@dataclass(frozen=True)
class EvidenceLink:
    """转述沿用上游判断，链尾必须引用本次核对的出处。"""

    parent: str | None = None
    target: str | None = None
    expected: str | None = None
    pending: bool = False
    strength: Strength = '直接'
    unavailable: Literal['not_readable', 'query_failed', 'unspecified', 'invalidated'] | None = None

    def __post_init__(self):
        if self.strength not in _STRENGTHS:
            raise ValueError('未知依据力度')


def review_chapter_evidence(claim: str, scope: str | EvidenceScope, groups: list[EvidenceGroup],
                            citations: Citations, links: dict[str, EvidenceLink]) -> EvidenceReview:
    """按实际原文位置归并同源判断，保留各次表述以供回读。"""
    roots = {key: spans for key, spans in citations.locations.items()
             if key in links and not links[key].unavailable}
    resolved = {}
    breaks = {}
    checked = []
    for group in groups:
        if (group.claim, group.scope) != (claim, scope):
            continue
        weakest = group.strength
        for key in group.origins:
            root, reason, strength = _trace_origin(key, links, roots)
            if reason == 'invalid_citation':
                parts = citations.parts.get(root, [])
                reason = 'not_readable' if 'not_readable' in parts else next(
                    (part for part in parts if isinstance(part, str)), reason)
            if reason:
                breaks[key] = (root, reason)
            else:
                resolved[key] = root
                weakest = max(weakest, strength, key=_STRENGTHS.index)
        restricted = any(key in breaks and breaks[key][1] == 'not_readable' for key in group.origins)
        checked.append(replace(group, strength=weakest, source='受限' if restricted else group.source))
    result = review_evidence(claim, scope, checked, resolved, roots=resolved, locations=roots)
    result.breaks = breaks
    result.verified = roots
    return result


def _trace_origin(key, links, roots):
    """只沿证明依赖回溯，对象之间的剧情关系不参与环检查。"""
    seen = set()
    strength = '直接'
    while key not in seen:
        seen.add(key)
        link = links.get(key)
        if link is None:
            return key, 'missing', strength
        if link.unavailable:
            return key, link.unavailable, strength
        if link.target != link.expected:
            return key, 'wrong_target', strength
        if link.pending:
            return key, 'pending', strength
        strength = max(strength, link.strength, key=_STRENGTHS.index)
        if link.parent is None:
            return key, None if key in roots else 'invalid_citation', strength
        key = link.parent
    return key, 'cycle', strength
