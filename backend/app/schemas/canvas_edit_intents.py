"""Typed canvas targets and edit intent shared by service callers."""

from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.canvas_assistant_structure import (
    AddCanvasCardTarget, AdoptFirstFrameTarget, AdjustShotMovementTarget, ChapterSceneTarget, ConnectCardsTarget, MovementFieldName, VideoInputTarget,
)


class VideoPromptSegmentEdit(BaseModel):
    """Replace an existing plain-text video prompt segment."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['video_prompt_segment']
    segment_id: str = Field(min_length=1, max_length=128)


class ModelPromptSegmentEdit(VideoPromptSegmentEdit):
    """Replace an existing plain-text prompt segment on any model card."""

    kind: Literal['model_prompt_segment']
    match_text: str | None = Field(None, min_length=1, max_length=16000, exclude_if=lambda value: value is None)
    text_source_id: str | None = Field(None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    requirement_id: str | None = Field(None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    exclude: bool = Field(False, exclude_if=lambda value: not value)
    basis_ids: list[str] | None = Field(default=None, max_length=64, exclude_if=lambda value: value is None,
                                       description='初稿实际采用的已读来源卡 ID，不包含仅浏览过的材料。')


class AcceptanceRequirementEdit(BaseModel):
    """Propose one independently selectable acceptance requirement."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['acceptance_requirement'] = Field(json_schema_extra={'enum': ['acceptance_requirement']})
    requirement_id: str = Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')


class CardTextEdit(BaseModel):
    """Replace the plain-text body of a content card."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['card_text']


class ReferenceNameEdit(BaseModel):
    """Set the manually entered name of a reference card."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['reference_name']


class CardDisplayTitleEdit(BaseModel):
    """Change the visible title without editing the card's content or object name."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['card_display_title'] = Field(json_schema_extra={'enum': ['card_display_title']})


class DesignTextFieldEdit(BaseModel):
    """Replace a plain-text parameter exposed in the design card catalog."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['design_text_field']
    field_name: str = Field(min_length=1, max_length=64)


class MovementFieldEdit(BaseModel):
    """Edit the text of an existing camera movement field."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['movement_field']
    field: MovementFieldName


class VideoDurationEdit(BaseModel):
    """Set the duration in seconds for one video model card."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['video_duration'] = Field(json_schema_extra={'enum': ['video_duration']})


class DeleteCardEdit(BaseModel):
    """Remove one saved card and its incidental connections."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['delete_card']


class ReleaseBindingEdit(BaseModel):
    """Release one adopted input binding on the target card."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['release_binding']
    binding_id: str = Field(min_length=1, max_length=128)


class DisconnectCardsEdit(BaseModel):
    """Remove a candidate edge while leaving adopted inputs intact."""

    model_config = ConfigDict(extra='forbid')
    kind: Literal['disconnect_cards']
    edge_id: str = Field(min_length=1, max_length=128)


CanvasFieldTarget = Annotated[
    VideoPromptSegmentEdit | ModelPromptSegmentEdit | CardTextEdit | CardDisplayTitleEdit | ReferenceNameEdit
    | AcceptanceRequirementEdit | DesignTextFieldEdit | MovementFieldEdit | VideoDurationEdit,
    Field(discriminator='kind'),
]
CanvasRemovalTarget = Annotated[DeleteCardEdit | ReleaseBindingEdit | DisconnectCardsEdit, Field(discriminator='kind')]
CanvasEditTarget = Annotated[
    VideoPromptSegmentEdit | ModelPromptSegmentEdit | CardTextEdit | CardDisplayTitleEdit | ReferenceNameEdit
    | AcceptanceRequirementEdit | DesignTextFieldEdit | MovementFieldEdit | VideoDurationEdit
    | DeleteCardEdit | ReleaseBindingEdit | DisconnectCardsEdit | AddCanvasCardTarget | AdoptFirstFrameTarget
    | AdjustShotMovementTarget | ChapterSceneTarget | ConnectCardsTarget | VideoInputTarget,
    Field(discriminator='kind'),
]


@dataclass(frozen=True, slots=True)
class CanvasEditIntent:
    """Change a typed target using the caller's observed value and source basis."""

    card_id: str
    target: CanvasEditTarget
    before: str
    after: str
    copy_of: str | None = None
    impact_fingerprint: str | None = None
