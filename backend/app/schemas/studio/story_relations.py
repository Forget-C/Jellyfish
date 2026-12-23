"""Confirmed project relation settings and direct reads."""
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.core.story_relations import relations

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]


Semantic = Literal["older_sibling", "parent", "sibling", "spouse", "relative", "unspecified_kin",
                   "mentor", "partner", "member", "employed", "subordinate",
                   "owns", "holds", "keeps", "uses", "manages", "controls",
                   "located", "adjacent", "part_of", "special", "special_pair"]
Category = Literal["kinship", "social", "organization", "ownership", "spatial", "composition", "other"]
Year = Annotated[int, Field(ge=-999999, le=999999)]


class RelationSetting(BaseModel):
    """An explicit setting is required independently of the original term."""

    model_config = ConfigDict(extra="forbid")
    source_id: UUID
    target_id: UUID
    semantic: Semantic
    reusable: bool | None = Field(None, strict=True, description="所有、空间、组成及特殊联系须确认长期或跨章适用")
    share: Text | None = None
    name: Text | None = None
    source_role: Text | None = None
    target_role: Text | None = None
    role: Text | None = None
    position: Text | None = None
    condition: Text | None = None
    start_year: Year | None = Field(None, strict=True)
    end_year: Year | None = Field(None, strict=True)
    term: Text | None = None
    kinship_type: Text | None = None
    scope: Text
    evidence: Text
    confirmed_setting: bool = Field(strict=True)
    request_id: UUID


class RelationWrite(RelationSetting):
    """Create a relation or edit a specific revision."""

    relation_id: UUID | None = None
    expected_revision: int = Field(strict=True, ge=0)


class StoryRelation(RelationSetting):
    """One independent creator decision supports this relation and its qualifiers."""

    project_id: str
    id: UUID
    revision: int
    category: Category
    # First revision of the current fact when subsequent decisions only add support.
    evidence_start: int | None = None
    restored_from: int | None = None
    migrated: bool = False
    symmetric: bool


class DirectRelations(BaseModel):
    """Current facts visible from this identity."""

    items: list[StoryRelation]
    time_status: dict[str, Literal["match", "disjoint", "unknown"]]
    roles: dict[str, list[str]]
    names: dict[str, str]
    status: Literal["complete", "no_match", "more", "limited"]
    basis: str
    next_cursor: str | None = None


class DirectQuery(BaseModel):
    """Filters are conjunctive, with direction relative to identity."""

    model_config = ConfigDict(extra="forbid")
    identity: UUID
    cursor: str | None = Field(default=None, pattern=r"^[1-9][0-9]{0,3}-[0-9a-f]{64}$")
    year_from: Year | None = Field(None, strict=True)
    year_to: Year | None = Field(None, strict=True)
    peer: UUID | None = None
    category: Text | None = None
    semantic: Text | None = None
    direction: Literal["both", "forward", "reverse"] = "both"
    limit: int = Field(default=20, strict=True, ge=1, le=20)
    scan_limit: int = Field(default=1000, strict=True, ge=1, le=1000)

    @model_validator(mode="after")
    def declared_filters(self):
        if (self.year_from is None) != (self.year_to is None) or (
                self.year_from is not None and self.year_from > self.year_to):
            raise ValueError("请填写完整且顺序正确的剧情年份范围")
        catalog = relations()
        if self.category and self.category not in {item.category for item in catalog.values()}:
            raise ValueError("未知关系类型")
        if self.semantic and self.semantic not in catalog:
            raise ValueError("未知关系含义")
        return self
