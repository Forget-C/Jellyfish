"""按预先核对的语义关系复查剧情事实的依据。"""

from collections.abc import Container
from dataclasses import dataclass, field
from typing import Literal


@dataclass
class EvidenceGroup:
    """origins 引用原始资料标识，转述沿用原标识。"""

    claim: str
    scope: str
    source: str
    strength: Literal['直接', '间接', '弱线索']
    origins: set[str]
    refutes: bool = False

    def __post_init__(self):
        if self.strength not in ('直接', '间接', '弱线索'):
            raise ValueError('未知依据力度')


@dataclass
class EvidenceReview:
    """同一组原始依据的不同表述共同展示。"""

    support: dict[frozenset[str], list[EvidenceGroup]] = field(default_factory=dict)
    counter: dict[frozenset[str], list[EvidenceGroup]] = field(default_factory=dict)
    clues: list[EvidenceGroup] = field(default_factory=list)
    recognitions: list[EvidenceGroup] = field(default_factory=list)
    incomplete: list[tuple[EvidenceGroup, set[str]]] = field(default_factory=list)


def review_evidence(claim: str, scope: str, groups: list[EvidenceGroup],
                    available: Container[str]) -> EvidenceReview:
    """仅复核给定判断和适用范围，位置本身不表示支持。"""
    result = EvidenceReview()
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
            index.setdefault(frozenset(group.origins), []).append(group)
    return result
