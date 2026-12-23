"""Historical shortest paths over confirmed project relations."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.studio.story_relations import DirectQuery, StoryRelation, Text


class PathQuery(BaseModel):
    """Apply one set of directional filters at each hop."""

    model_config = ConfigDict(extra="forbid")
    identity: UUID
    peer: UUID
    category: Text | None = None
    semantic: Text | None = None
    direction: Literal["both", "forward", "reverse"] = "both"
    hops: int = Field(default=3, ge=1, le=3, strict=True)
    limit: int = Field(default=3, ge=1, le=3, strict=True)
    node_limit: int = Field(default=300, ge=1, le=300, strict=True)
    scan_limit: int = Field(default=1000, ge=1, le=1000, strict=True)

    @model_validator(mode="after")
    def validate_filters(self):
        if self.identity == self.peer:
            raise ValueError("请选择不同的起点和终点")
        self.neighbors(self.identity, self.scan_limit)
        return self

    def neighbors(self, identity: UUID, remaining: int) -> DirectQuery:
        """Use the same vocabulary and validation as direct reads."""
        return DirectQuery(identity=identity, category=self.category, semantic=self.semantic,
                           direction=self.direction, scan_limit=remaining)


class PathStep(BaseModel):
    """The canonical relation and its orientation relative to travel."""

    relation: StoryRelation
    reverse: bool


class StoryPaths(BaseModel):
    """Only whole paths and their endpoint names are returned."""

    paths: list[list[PathStep]]
    names: dict[str, str]
    basis: str
    status: Literal["complete", "no_match", "limited"]
    reason: Literal["nodes", "relations", "paths"] | None = None
