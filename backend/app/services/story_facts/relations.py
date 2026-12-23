"""Independent chapter relations within one narrative scope."""

from dataclasses import dataclass

from app.core.story_relations import Endpoint, assess, relations


@dataclass(frozen=True)
class ChapterRelation:
    """Canonical chapter endpoints, independent of project and event membership."""

    code: str
    source: str
    target: str
    status: str
    qualifiers: tuple[tuple[str, str], ...]

    def read(self, participant: str, language="zh"):
        """Read the predicate and counterpart from either chapter identifier."""
        definition = relations(language).get(self.code)
        if definition is None:
            raise ValueError("unknown relation")
        if participant == self.source:
            return dict(self.qualifiers).get("name", definition.forward), self.target
        if participant == self.target:
            if definition.symmetric:
                return dict(self.qualifiers).get("name", definition.reverse), self.source
            return definition.reverse, self.source
        raise ValueError("unrelated participant")


def chapter_relation(code: str, left: Endpoint, right: Endpoint, *,
                     reverse=False, basis="story", qualifiers=None, category=None):
    """Interpret a chapter assertion using the shared relation catalog."""
    definition = relations().get(code)
    if definition is None:
        return ChapterRelation(code, left.participant, right.participant, "unknown_relation", ())
    source, target = definition.normalize(left.participant, right.participant, reverse=reverse)
    if source != left.participant:
        left, right = right, left
    check = assess(code, left, right, qualifiers=qualifiers, category=category)
    status = {"story": "confirmed", "frame": "outside_story"}.get(basis, "pending")
    if basis == "story":
        if check.rare:
            status = "review"
        elif left.kind is None or right.kind is None:
            status = "kind_pending"
    return ChapterRelation(code, source, target, status, tuple(sorted((qualifiers or {}).items())))


def distinct_relations(links):
    """Keep supported refinements within one scope, never combining unrelated qualifiers."""
    unique = set(links)
    return {
        link for link in unique
        if not any(
            (link.code, link.source, link.target, link.status)
            == (other.code, other.source, other.target, other.status)
            and set(link.qualifiers) < set(other.qualifiers)
            for other in unique
        )
    }
