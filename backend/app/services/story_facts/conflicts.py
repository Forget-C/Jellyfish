"""按章节对象引用和所谈事项的剧情位置复核拥有关系。"""
from dataclasses import dataclass, field

from .information import Cognition
from .periods import StoryTime
from .relations import ChapterRelation


@dataclass(frozen=True)
class Ownership:
    """认知记录引用的拥有内容本身不作为客观事实。"""
    relation: ChapterRelation | None
    when: StoryTime
    basis: str
    thought: Cognition | None = None

    def __post_init__(self):
        if self.relation and (self.relation.code != "owns" or self.relation.status != "confirmed"):
            raise ValueError("须提供已核对类型的拥有关系")
        if not self.basis.strip():
            raise ValueError("须提供依据")


@dataclass
class OwnershipReview:
    pending_scope: set[tuple[str, str]] = field(default_factory=set)
    semantic_unchecked: set[str] = field(default_factory=set)
    excluded: dict[str, ChapterRelation] = field(default_factory=dict)
    conflicts: dict[tuple[str, str], StoryTime] = field(default_factory=dict)
    missing_identities: set[str] = field(default_factory=set)
    missing_endpoints: set[str] = field(default_factory=set)

    @property
    def paused(self):
        """双方都暂停直接采用。"""
        pairs = self.conflicts.keys() | self.pending_scope
        return self.missing_identities | self.missing_endpoints | {
            key for pair in pairs for key in pair
        }


def _scope(left, right):
    for a, b in ((left.layer, right.layer), (left.condition, right.condition)):
        if a and b and a != b:
            return "different"
    if not left.layer or not right.layer:
        return "unknown"
    return left.compare(right)


def check_ownership(facts: dict[str, Ownership], *, identities: set[str]):
    """仅检查结构化反证。合法引用和自洽内容仍需读证。"""
    result = OwnershipReview(semantic_unchecked=set(facts))
    assertions = {}
    for key, fact in facts.items():
        link = fact.relation
        if not link or not link.source or not link.target:
            result.missing_endpoints.add(key)
            continue
        refs = {link.source, link.target}
        if fact.thought:
            refs.add(fact.thought.actor)
        if not refs <= identities:
            result.missing_identities.add(key)
        if not fact.thought:
            assertions[key] = link
        elif fact.thought.stance == "误认":
            result.excluded[key] = link

    for key, link in assertions.items():
        for ref, other in result.excluded.items():
            if (link.source, link.target) != (other.source, other.target):
                continue
            when = facts[key].when
            order = _scope(when, facts[ref].when)
            if order == "same" and set(other.qualifiers) <= set(link.qualifiers):
                result.conflicts[key, ref] = when
            elif order in {"same", "unknown", "overlap"}:
                result.pending_scope.add((key, ref))
    return result
