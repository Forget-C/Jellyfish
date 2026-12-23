"""Bounded project candidate searches; no identity decisions."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.story_attributes import Attribute, attributes, kinds
from app.schemas.studio.story_identities import ShortText, StoryFact, StoryIdentity


def searchable():
    """Only expose declared, searchable fields."""
    return {key: field.label for kind in kinds() for key, field in attributes(kind).items() if field.searchable}


class CandidateQuery(BaseModel):
    """Match names and aliases as whole words, intersect other filters by substring."""

    model_config = ConfigDict(extra="forbid")
    name: ShortText | None = None
    exact: bool = False
    kind: ShortText | None = None
    keyword: ShortText | None = None
    filters: dict[str, ShortText] = Field(default_factory=dict)
    cursor: str | None = Field(default=None, pattern=r"^[0-9]{1,5}-[0-9a-f]{64}$")

    @model_validator(mode="after")
    def check_scope(self):
        if self.kind and self.kind not in kinds():
            raise ValueError("未知类型")
        if not set(self.filters).issubset(searchable()):
            raise ValueError("属性不可检索")
        return self


class StorySearchBatch(BaseModel):
    """Limits apply per query and per shared scan respectively."""

    model_config = ConfigDict(extra="forbid")
    queries: list[CandidateQuery] = Field(min_length=1, max_length=10)
    limit: int = Field(default=5, ge=1, le=20, strict=True)
    scan_limit: int = Field(default=1000, ge=1, le=5000, strict=True)


class CandidatePage(BaseModel):
    """Each hit list refers to the identity at the same position."""

    items: list[StoryIdentity] = Field(default_factory=list)
    hits: list[list[StoryFact]] = Field(default_factory=list)
    status: Literal["complete", "more", "limited", "no_match"] = "no_match"
    next_cursor: str | None = None
    previous_cursor: str | None = None


class CandidateResults(BaseModel):
    project_id: str
    empty: bool
    fields: dict[str, str]
    pages: list[CandidatePage]
    definitions: dict[str, Attribute] = Field(default_factory=lambda: {
        key: spec for kind in kinds() for key, spec in attributes(kind).items()
    })
