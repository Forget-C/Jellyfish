"""Project-scoped manual settings and their per-value evidence."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.story_attributes import validate


class StoryWrite(BaseModel):
    """Create with revision zero, or submit the complete edited setting."""

    model_config = ConfigDict(extra='forbid')
    request_id: UUID
    expected_revision: int = Field(ge=0, strict=True)
    identity_id: UUID | None = None
    attributes: dict[str, str | list[str] | None]

    @field_validator("attributes")
    @classmethod
    def explicit_setting(cls, values):
        """Reject the entire write if any value lacks an applicable declaration."""
        result = validate(values)
        if result.errors:
            raise ValueError(str(result.errors))
        return result.values


class StoryFact(BaseModel):
    """A manual decision can independently support several atomic facts."""

    id: str
    field: str
    value: str | None
    decision_id: str
    origin: Literal["manual"] = "manual"
    confirmation: Literal["confirmed"] = "confirmed"
    validity: Literal["valid"] = "valid"


class StoryIdentity(BaseModel):
    """The receipt also serves as the detail read model."""

    project_id: str
    id: str
    revision: int
    request_id: str
    attributes: dict[str, str | list[str] | None]
    facts: list[StoryFact]


class StoryList(BaseModel):
    """Current settings within a project."""

    project_id: str
    items: list[StoryIdentity]


class StoryQuery(BaseModel):
    """Read the current project list or one specific identity."""

    identity_id: UUID | None = None
