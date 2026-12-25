"""Project-scoped manual settings and their per-value evidence."""
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.story_attributes import attributes, validate

Statement = Literal["affirmed", "denied", "disputed"]


ShortText = Annotated[str, Field(max_length=255, pattern=r"\S")]


class AliasCondition(BaseModel):
    """Creator-supplied context for one occurrence, without inferring identities."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    speaker: ShortText | None = None
    occasion: ShortText | None = None
    place: ShortText | None = None
    stage: ShortText | None = None
    note: ShortText | None = None


class RoleWrite(BaseModel):
    """Omit id to make the implicit stage explicit or add a further stage."""

    model_config = ConfigDict(extra="forbid")
    id: ShortText | None = None
    name: ShortText
    identification: ShortText | None = None
    stage: ShortText
    plot_scope: ShortText | None = None
    traits: list[ShortText] = Field(default_factory=list)
    evidence: ShortText
    confirmation: Literal["pending", "confirmed"]


class RoleNote(BaseModel):
    """Source-bound snapshot, never an assertion about a later relation revision."""

    key: str
    label: str
    value: str
    evidence: str
    decision: str
    pending: bool = False


class StoryRole(RoleWrite):
    """A stage is owned by one identity. Its confirmation covers only this stage."""

    id: str
    identity_id: str
    decision_id: str
    created_by_decision: str
    notes: list[RoleNote] = Field(default_factory=list)


class StoryWrite(BaseModel):
    """Create with revision zero, or submit the complete edited setting."""

    model_config = ConfigDict(extra='forbid')
    request_id: UUID
    expected_revision: int = Field(ge=0, strict=True)
    identity_id: UUID | None = None
    attributes: dict[str, str | list[str] | None]

    role: RoleWrite | None = None
    alias_conditions: list[AliasCondition] | None = None
    dispositions: dict[str, str] = Field(default_factory=dict)
    statements: dict[str, list[Statement]] = Field(default_factory=dict)

    @model_validator(mode="after")
    def check_conditions(self):
        """Use occurrence order because even identical words can have different contexts."""
        if self.alias_conditions is not None and len(self.alias_conditions) != len(self.attributes.get("aliases", [])):
            raise ValueError("称谓与使用条件应逐项对应")
        return self

    @model_validator(mode="after")
    def statement_scope(self):
        """Only supplied specialty values can be denied or disputed."""
        fields = attributes(self.attributes["kind"])
        for key in self.statements:
            states = self.statements[key]
            value = self.attributes.get(key)
            if (value is None or not fields[key].kinds or fields[key].required
                    or len(states) != (len(value) if isinstance(value, list) else 1)):
                raise ValueError(f"{key}: invalid statement scope")
        return self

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
    condition: AliasCondition | None = None
    decision_id: str
    sources: list[str] = Field(default_factory=list)
    statement: Statement = "affirmed"
    origin: Literal["manual", "chapter"] = "manual"
    confirmation: Literal["confirmed"] = "confirmed"
    validity: Literal["valid", "pending"] = "valid"


class StoryIdentity(BaseModel):
    """The receipt also serves as the detail read model."""

    project_id: str
    id: str
    revision: int
    request_id: str
    attributes: dict[str, str | list[str] | None]
    facts: list[StoryFact]
    dispositions: dict[str, str] = Field(default_factory=dict)
    statements: dict[str, list[Statement]] = Field(default_factory=dict)
    roles: list[StoryRole] = Field(default_factory=list)
    merged_into: str | None = None
    removed: bool = False


class StoryList(BaseModel):
    """Current settings within a project."""

    project_id: str
    items: list[StoryIdentity]


class StoryQuery(BaseModel):
    """Read the current project list or one specific identity."""

    identity_id: UUID | None = None


class StoryDetails(BaseModel):
    """One bounded batch of active project identities, in caller order."""

    model_config = ConfigDict(extra="forbid")
    ids: tuple[UUID, ...] = Field(min_length=1, max_length=10)
