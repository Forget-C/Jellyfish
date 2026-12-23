"""Historical and simultaneous shortest paths over confirmed project relations."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.studio.story_relations import DirectQuery, StoryRelation, Text, Year


class PathQuery(BaseModel):
    """Apply one set of directional filters at each hop."""

    model_config = ConfigDict(extra="forbid")
    identity: UUID
    peer: UUID
    category: Text | None = None
    semantic: Text | None = None
    direction: Literal["both", "forward", "reverse"] = "both"
    simultaneous: bool = Field(False, strict=True)
    year_from: Year | None = Field(None, strict=True)
    year_to: Year | None = Field(None, strict=True)
    hops: int = Field(default=3, ge=1, le=3, strict=True)
    limit: int = Field(default=3, ge=1, le=3, strict=True)
    node_limit: int = Field(default=300, ge=1, le=300, strict=True)
    scan_limit: int = Field(default=1000, ge=1, le=1000, strict=True)

    @model_validator(mode="after")
    def validate_filters(self):
        if self.identity == self.peer:
            raise ValueError("请选择不同的起点和终点")
        if not self.simultaneous and (self.year_from is not None or self.year_to is not None):
            raise ValueError("仅同时成立查询支持剧情年份范围")
        self.neighbors(self.identity, self.scan_limit)
        return self

    def neighbors(self, identity: UUID, remaining: int) -> DirectQuery:
        """Use the same vocabulary and validation as direct reads."""
        return DirectQuery(identity=identity, category=self.category, semantic=self.semantic,
                           direction=self.direction, scan_limit=remaining,
                           year_from=self.year_from, year_to=self.year_to)


class PathStep(BaseModel):
    """The canonical relation and its orientation relative to travel."""

    relation: StoryRelation
    reverse: bool


class PathPeriod(BaseModel):
    """Inclusive years proven for every step."""

    year_from: int
    year_to: int


class StoryPaths(BaseModel):
    """Only whole paths and their endpoint names are returned."""

    paths: list[list[PathStep]]
    periods: list[PathPeriod] = Field(description="同期查询中与确定路径一一对应的共同年份，含首尾")
    uncertain_paths: list[list[PathStep]] = Field(description="时间依据不足的候选，与确定路径共享返回限额")
    names: dict[str, str]
    basis: str
    status: Literal["complete", "no_match", "limited"]
    reason: Literal["nodes", "relations", "paths"] | None = None
