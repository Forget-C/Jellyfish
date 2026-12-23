"""Two independently filtered sets of direct contacts."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.studio.relation_paths import PathStep
from app.schemas.studio.story_relations import DirectQuery, Text, Year


class NeighborSide(BaseModel):
    """Direction is relative to this side's starting identity."""

    model_config = ConfigDict(extra="forbid")
    identity: UUID
    semantic: Text | None = None
    category: Text | None = None
    direction: Literal["both", "forward", "reverse"] = "both"
    position: Text | None = None
    condition: Text | None = None
    scope: Text | None = None

    def direct(self, limit):
        return DirectQuery(**self.model_dump(exclude={"position", "condition", "scope"}), scan_limit=limit)


class NeighborQuery(BaseModel):
    """Inspect at most scan_limit relations per side and as many pairs in total."""

    model_config = ConfigDict(extra="forbid")
    left: NeighborSide
    right: NeighborSide
    simultaneous: bool = Field(False, strict=True)
    year_from: Year | None = Field(None, strict=True)
    year_to: Year | None = Field(None, strict=True)
    cursor: str | None = Field(None, pattern=r"^[1-9][0-9]{0,3}-[0-9a-f]{64}$")
    limit: int = Field(5, strict=True, ge=1, le=20)
    scan_limit: int = Field(1000, strict=True, ge=1, le=1000)

    @model_validator(mode="after")
    def filters(self):
        self.left.direct(self.scan_limit)
        self.right.direct(self.scan_limit)
        if self.year_from is not None or self.year_to is not None:
            if not self.simultaneous or self.year_from is None or self.year_to is None or self.year_from > self.year_to:
                raise ValueError("同时成立查询需要完整且顺序正确的剧情年份范围")
        return self


class CommonNeighbor(BaseModel):
    """One whole pair. Only match proves a simultaneous association."""

    neighbor: UUID
    left: PathStep
    right: PathStep
    time_status: Literal["historical", "match", "disjoint", "unknown"]
    year_from: int | None = None
    year_to: int | None = None


class CommonNeighbors(BaseModel):
    items: list[CommonNeighbor]
    names: dict[str, str]
    basis: str
    status: Literal["no_match", "complete", "more", "limited"]
    reason: Literal["relations", "pairs"] | None = None
    next_cursor: str | None = None
