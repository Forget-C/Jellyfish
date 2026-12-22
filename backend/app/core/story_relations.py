"""Story relations shared by chapter and project callers."""

from dataclasses import dataclass

from app.core.story_attributes import kinds


@dataclass(frozen=True)
class Relation:
    """Read forward from source, reverse from target. Types are advisory."""

    category: str
    sources: tuple[str, ...]
    targets: tuple[str, ...]
    qualifiers: tuple[str, ...]
    symmetric: bool
    chapter_only: bool
    source: str
    target: str
    forward: str
    reverse: str

    def normalize(self, left: str, right: str, *, reverse=False):
        """Canonicalize participants within a scope, without inferring missing roles."""
        if not left or not right or not left.strip() or not right.strip():
            raise ValueError("missing endpoint")
        if left == right:
            raise ValueError("self loop")
        swap = left > right if self.symmetric else reverse
        return (right, left) if swap else (left, right)


def relations(language="zh"):
    """Return an independent catalog. Project eligibility also requires scope checks."""
    english = language.startswith("en")
    individuals = ("person", "creature")
    groups = ("group",)
    actors = individuals + groups
    objects = ("object",)
    resources = objects + ("place",)
    all_types = tuple(kinds())
    return {
        "parent": Relation(
            "kinship", individuals, individuals, ("note", "term", "kinship_type"),
            False, False,
            *(["parent", "child", "child", "parent"]
              if english else ["父母", "子女", "子女", "父母"]),
        ),
        "older_sibling": Relation(
            "kinship", individuals, individuals, ("note", "term", "kinship_type"),
            False, False,
            *(["older sibling", "younger sibling", "younger sibling", "older sibling"]
              if english else ["年长手足", "年幼手足", "年幼手足", "年长手足"]),
        ),
        "sibling": Relation(
            "kinship", individuals, individuals, ("note", "term", "kinship_type"),
            True, False,
            *(["sibling", "sibling", "sibling", "sibling"]
              if english else ["手足", "手足", "手足", "手足"]),
        ),
        "spouse": Relation(
            "kinship", individuals, individuals, ("note", "term", "kinship_type"),
            True, False,
            *(["spouse", "spouse", "spouse", "spouse"]
              if english else ["配偶", "配偶", "配偶", "配偶"]),
        ),
        "relative": Relation(
            "kinship", individuals, individuals, ("note", "term", "kinship_type"),
            True, False,
            *(["known relative", "known relative", "relative", "relative"]
              if english else ["其他明确亲属", "其他明确亲属", "亲属", "亲属"]),
        ),
        "unspecified_kin": Relation(
            "kinship", individuals, individuals, ("note", "term", "kinship_type"),
            True, False,
            *(["unspecified kin", "unspecified kin", "kin", "kin"]
              if english else ["亲属未细分", "亲属未细分", "亲属", "亲属"]),
        ),
        "partner": Relation(
            "social", actors, actors, ("note",),
            True, False,
            *(["partner", "partner", "partner", "partner"]
              if english else ["合伙人", "合伙人", "合伙人", "合伙人"]),
        ),
        "mentor": Relation(
            "social", individuals, individuals, ("note",),
            False, False,
            *(["mentor", "student", "mentors", "studies under"]
              if english else ["导师", "学生", "指导", "师从"]),
        ),
        "member": Relation(
            "organization", individuals, groups, ("note",),
            False, False,
            *(["member", "group", "belongs to", "includes"]
              if english else ["成员", "群体", "加入", "成员"]),
        ),
        "employed": Relation(
            "organization", individuals, groups, ("note", "position"),
            False, False,
            *(["worker", "organization", "works at", "employs"]
              if english else ["任职者", "任职组织", "任职于", "聘用"]),
        ),
        "subordinate": Relation(
            "organization", groups, groups, ("note",),
            False, False,
            *(["subordinate", "superior", "reports to", "oversees"]
              if english else ["下级组织", "上级组织", "隶属于", "下辖"]),
        ),
        "owns": Relation(
            "ownership", actors, resources, ("note", "share"),
            False, False,
            *(["owner", "property", "owns", "owned by"]
              if english else ["所有者", "被拥有对象", "拥有", "归…所有"]),
        ),
        "holds": Relation(
            "ownership", actors, objects, ("note",),
            False, False,
            *(["holder", "item", "holds", "held by"]
              if english else ["持有者", "持有物", "持有", "由…持有"]),
        ),
        "keeps": Relation(
            "ownership", actors, objects, ("note",),
            False, False,
            *(["custodian", "item", "keeps", "entrusted to"]
              if english else ["保管者", "保管物", "保管", "由…保管"]),
        ),
        "uses": Relation(
            "ownership", actors, resources, ("note",),
            False, False,
            *(["user", "resource", "uses", "used by"]
              if english else ["使用者", "使用对象", "使用", "由…使用"]),
        ),
        "manages": Relation(
            "ownership", actors, resources, ("note",),
            False, False,
            *(["manager", "resource", "manages", "managed by"]
              if english else ["管理者", "管理对象", "管理", "由…管理"]),
        ),
        "controls": Relation(
            "ownership", actors, all_types, ("note",),
            False, False,
            *(["controller", "subject", "controls", "controlled by"]
              if english else ["控制者", "受控对象", "控制", "受控于"]),
        ),
        "located": Relation(
            "spatial", all_types, resources, ("note", "condition"),
            False, False,
            *(["subject", "reference", "located in", "contains"]
              if english else ["定位对象", "参照物", "位于", "容纳"]),
        ),
        "adjacent": Relation(
            "spatial", resources, resources, ("note", "condition"),
            True, False,
            *(["neighbor", "neighbor", "adjacent to", "adjacent to"]
              if english else ["相邻方", "相邻方", "相邻", "相邻"]),
        ),
        "part_of": Relation(
            "composition", resources, resources, ("note",),
            False, False,
            *(["component", "whole", "part of", "has part"]
              if english else ["部件", "整体", "组成", "包含部件"]),
        ),
        "connected": Relation(
            "composition", resources, resources, ("note",),
            True, True,
            *(["endpoint", "endpoint", "temporarily connected", "temporarily connected"]
              if english else ["连接方", "连接方", "临时连接", "临时连接"]),
        ),
        "wears": Relation(
            "other", individuals, objects, ("note",),
            False, True,
            *(["wearer", "accessory", "wears", "worn by"]
              if english else ["佩戴者", "饰物", "佩戴", "由…佩戴"]),
        ),
        "carries": Relation(
            "other", individuals, objects, ("note",),
            False, True,
            *(["carrier", "item", "carries", "carried by"]
              if english else ["携带者", "携带物", "携带", "由…携带"]),
        ),
        "special": Relation(
            "other", all_types, all_types, ("note", "name", "source_role", "target_role", "condition", "evidence"),
            False, False,
            *(["source", "target", "forward", "reverse"]
              if english else ["起点", "终点", "正向", "反向"]),
        ),
        "special_pair": Relation(
            "other", all_types, all_types, ("note", "name", "role", "condition", "evidence"),
            True, False,
            *(["participant", "participant", "mutual", "mutual"]
              if english else ["参与方", "参与方", "双向", "双向"]),
        ),
    }


@dataclass(frozen=True)
class Endpoint:
    """Use distinct chapter IDs even when participants share a verified identity."""

    participant: str
    kind: str | None = None
    project: str | None = None
    identity: str | None = None

    def unusual(self, common):
        """An undecided kind suspends only this endpoint's type check."""
        if self.kind is None:
            return False
        if self.kind not in kinds():
            raise ValueError("unknown kind")
        return self.kind not in common


@dataclass(frozen=True)
class Assessment:
    """Maximum permitted scope and advisory type mismatch."""

    scope: str
    rare: bool


def _check_qualifiers(code, definition, values):
    if not isinstance(values, dict) or values.keys() - set(definition.qualifiers):
        raise ValueError("unknown qualifier")
    if any(not isinstance(v, str) or not v.strip() or len(v) > 255 for v in values.values()):
        raise ValueError("invalid qualifier")
    if code in ("special", "special_pair") and set(definition.qualifiers) - {"note"} - values.keys():
        raise ValueError("special relation details required")
    if code == "relative" and not values.get("kinship_type"):
        raise ValueError("kinship type required")


def assess(code, source, target, *, category=None, qualifiers=None, independent=True,
           temporary=False, reusable=False, evidenced=False, approved=False):
    """Assess a confirmed link in standard direction, never infer one from actions.

    Callers supply verified project IDs and attest lasting value or cross-chapter
    reuse, evidence and authorization independently of occurrence count.
    """
    definition = relations().get(code)
    if definition is None:
        raise ValueError("unknown relation")
    if category is not None and definition.category != category:
        raise ValueError("category mismatch")
    if not source or not target:
        raise ValueError("missing endpoint")
    for endpoint in (source, target):
        for identifier in (endpoint.project, endpoint.identity):
            if identifier is not None and (not isinstance(identifier, str) or not identifier.strip()):
                raise ValueError("invalid identifier")
    definition.normalize(source.participant, target.participant)
    if source.project and target.project and source.project != target.project:
        raise ValueError("cross-project endpoints")
    _check_qualifiers(code, definition, {} if qualifiers is None else qualifiers)
    rare = any((source.unusual(definition.sources), target.unusual(definition.targets)))
    if not independent:
        return Assessment("state", rare)
    distinct = (source.project and source.project == target.project
                and source.identity and target.identity and source.identity != target.identity)
    durable = reusable and not temporary and not definition.chapter_only
    if distinct and durable and evidenced and approved:
        return Assessment("project", rare)
    return Assessment("chapter", rare)
