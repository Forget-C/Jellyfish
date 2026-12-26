"""Evidence refers to original project decisions, never derived graph edges."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.studio.story_identities import StoryFact, StoryIdentity
from app.schemas.studio.story_relations import StoryRelation, Text

Subject = Literal["identity", "relation"]


class EvidenceQuery(BaseModel):
    """Request the current sources for one project subject."""

    model_config = ConfigDict(extra="forbid")
    kind: Subject
    subject_id: UUID


class ReviewWrite(BaseModel):
    """A human assessment of one saved value. Speech alone never establishes a fact."""

    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    fact_id: UUID
    expected_count: int = Field(strict=True, ge=0)
    action: Literal["dialogue", "retelling", "doubt", "conflict", "keep", "revise", "phase",
                    "defer", "exclude", "independent", "distinct", "revoke"]
    reason: Text
    scope: Text
    peer_id: UUID | None = None


class ReviewReceipt(ReviewWrite):
    """Keep the original value and decision for comparison after later edits."""

    subject_id: UUID
    original: StoryFact
    blocked: bool




class DecisionRef(BaseModel):
    """Request IDs are unique within a project and decision family."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    kind: Literal["identity", "relation", "chapter", "setting"]
    request_id: UUID


class EvidenceGroup(BaseModel):
    """Every material in a group is necessary for the same stance."""

    stance: Literal["support", "against"]
    sources: list[DecisionRef]


class SourceWrite(BaseModel):
    """Change a citation only while the same fact and source history are current."""

    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    fact_id: UUID
    source: DecisionRef
    withdrawn: bool = Field(strict=True)
    expected_count: int = Field(strict=True, ge=0)


class SourceReceipt(SourceWrite):
    """Snapshot of the outcome, including any existing review guard."""

    kind: Subject
    subject_id: UUID
    pending: bool
    blocked: bool


class EvidenceFact(StoryFact):
    """A single value with its original and supplementary groups."""

    scope: str
    groups: list[EvidenceGroup]
    changes: list[SourceReceipt] = Field(default_factory=list)
    withdrawn: list[DecisionRef] = Field(default_factory=list)
    pending: bool = False
    reviews: list[ReviewReceipt] = Field(default_factory=list)
    blocked: bool = False


class ChapterCitation(BaseModel):
    """本次有权查阅的正式原句。"""

    chapter_id: str
    chapter_index: int
    excerpt: str
    start: int
    sentence: str


class EvidenceReport(BaseModel):
    """Return each original receipt once even if it supports multiple facts."""

    project_id: str
    subject_id: UUID
    items: list[EvidenceFact]
    decisions: list[StoryIdentity | StoryRelation]
    citations: dict[str, ChapterCitation] = Field(default_factory=dict)
    distinctions: list[ReviewReceipt] = Field(default_factory=list)
    history: list[ReviewReceipt] = Field(default_factory=list)


class EvidenceWrite(EvidenceGroup):
    """Only explicit original decisions can support or oppose a fact."""

    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    fact_id: UUID
    sources: list[DecisionRef] = Field(min_length=1, max_length=32)

    @field_validator("sources")
    @classmethod
    def unique_sources(cls, refs):
        if any(ref.kind in ("chapter", "setting") for ref in refs):
            raise ValueError("正式章源和独立设定须从章节核对入口提交")
        if len(set(refs)) != len(refs):
            raise ValueError("不能重复引用同一决定")
        return refs
