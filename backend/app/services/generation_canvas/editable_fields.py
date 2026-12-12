"""Plain-text field operations used by canvas edit previews."""

from dataclasses import dataclass
import re

from app.core.contracts.generation_canvas import DesignField, DesignFieldDocument, DesignFieldReference, DesignFieldText
from app.schemas.canvas_edit_intents import (
    AcceptanceRequirementEdit, CanvasEditTarget, CardDisplayTitleEdit, CardTextEdit, DesignTextFieldEdit, ModelPromptSegmentEdit, ReferenceNameEdit,
    VideoDurationEdit, VideoPromptSegmentEdit,
)
from app.schemas.generation_canvas import (
    AcceptanceCriterionCard, AcceptanceRequirement, CheckCard, CreativeBasisCard, ModelCard, NamedImageReferenceCard, ObjectDescriptionCard, PromptText,
    TextContentCard, VideoModelCard, VideoModelConfig,
)
from app.services.generation_canvas.prompt_revision import apply_revision, editable_segment
from app.services.generation_canvas.catalog import design_fields
from app.services.generation_canvas.errors import diagnostic


EDITABLE_CONTENT_TYPES = (TextContentCard, CreativeBasisCard, ObjectDescriptionCard)


@dataclass
class _Requirement:
    card: CheckCard | ModelCard | AcceptanceCriterionCard
    requirement_id: str

    @property
    def text(self) -> str:
        return next((item.content for item in self.card.acceptance_requirements if item.id == self.requirement_id), '')

    @text.setter
    def text(self, value: str) -> None:
        for item in self.card.acceptance_requirements:
            if item.id == self.requirement_id:
                item.content = value
                item.document = None
                return
        self.card.acceptance_requirements.append(AcceptanceRequirement(
            id=self.requirement_id, content=value, source='画布助手',
        ))


@dataclass
class _VideoDuration:
    config: VideoModelConfig

    @property
    def text(self) -> str:
        return str(self.config.seconds or '')

    @text.setter
    def text(self, value: str) -> None:
        self.config.seconds = int(value)


@dataclass
class _ReferenceName:
    card: NamedImageReferenceCard

    @property
    def text(self) -> str:
        return self.card.name

    @text.setter
    def text(self, value: str) -> None:
        self.card.name = value


@dataclass
class _DisplayTitle:
    titles: dict[str, str]
    key: str

    @property
    def text(self) -> str:
        return self.titles.get(self.key, '')

    @text.setter
    def text(self, value: str) -> None:
        if value:
            self.titles[self.key] = value
        else:
            self.titles.pop(self.key, None)


def editable_text(card, target: CanvasEditTarget, document):
    """Find a plain-text field that can be edited without replacing its references."""
    if isinstance(target, AcceptanceRequirementEdit) and isinstance(card, (CheckCard, ModelCard, AcceptanceCriterionCard)):
        return _Requirement(card, target.requirement_id)
    if isinstance(target, CardDisplayTitleEdit) and card is not None:
        return _DisplayTitle(document.display_titles, f'card:{card.id}')
    if isinstance(target, VideoDurationEdit) and isinstance(card, VideoModelCard):
        return _VideoDuration(card.config)
    if isinstance(target, ReferenceNameEdit) and isinstance(card, NamedImageReferenceCard):
        if not (card.name_binding or card.scene_object_source):
            return _ReferenceName(card)
    if isinstance(target, CardTextEdit) and isinstance(card, EDITABLE_CONTENT_TYPES):
        return card
    if isinstance(target, DesignTextFieldEdit) and card is not None:
        if any(definition.id == target.field_name for definition in design_fields(type(card))):
            field = getattr(getattr(card, 'fields', card), target.field_name, None)
            if isinstance(field, DesignField) and getattr(field, 'document', None) is None and not hasattr(field, 'size'):
                return field
    if isinstance(card, ModelCard) and (
        isinstance(target, ModelPromptSegmentEdit)
        or isinstance(card, VideoModelCard) and isinstance(target, VideoPromptSegmentEdit)
    ):
        if isinstance(target, ModelPromptSegmentEdit):
            return editable_segment(document, card, target)
        return next((part for part in card.prompt.segments
                     if isinstance(part, PromptText) and part.id == target.segment_id), None)
    return None


def normalize_text(target: CanvasEditTarget, text: str) -> str:
    """Validate constraints that apply to both model and ordinary callers."""
    if isinstance(target, CardDisplayTitleEdit):
        text = text.strip()
        if len(text) > 255:
            raise diagnostic('INVALID_EDIT_VALUE', '卡面标题最多 255 个字符。', {})
    if isinstance(target, ReferenceNameEdit) and len(text) > 255:
        raise diagnostic('INVALID_EDIT_VALUE', 'Reference names must be at most 255 characters', {})
    if isinstance(target, VideoDurationEdit):
        equivalent = re.fullmatch(r'([+-]?\d+)\.0+', text.strip())
        try:
            seconds = int(equivalent.group(1) if equivalent else text)
            if seconds > 0:
                return str(seconds)
        except ValueError:
            pass
        raise diagnostic('INVALID_EDIT_VALUE', '视频时长须为正整数秒。', {})
    return text


def apply_text(card, field, target: CanvasEditTarget, text: str, document, *, outputs=None) -> None:
    """Update editable text and record manual authorship where applicable."""
    if isinstance(target, AcceptanceRequirementEdit) and target.sources:
        from app.services.generation_canvas.output_resolution import CanvasOutputContext, identity_key
        candidates = {identity_key(row.source): row.token for row in CanvasOutputContext(document).resolve_outputs(
            card.id, model_outputs=outputs) if row.available}
        keys = [identity_key(source) for source in target.sources]
        if not isinstance(card, CheckCard) or not all(key in candidates for key in keys):
            raise diagnostic('INVALID_CHECK_SOURCE', '请重新选择验收卡的可用直连候选', {'card_id': card.id})
        content = ' '.join([*(candidates[key] for key in keys), text])
        if len(content) > 16000:
            raise diagnostic('INVALID_EDIT_VALUE', '验收要求过长', {'card_id': card.id})
        field.text = content
        item = next(row for row in card.acceptance_requirements if row.id == target.requirement_id)
        segments = []
        for index, source in enumerate(target.sources):
            segments.extend([DesignFieldReference(id=f'ref-{index}', kind='reference', source=source),
                             DesignFieldText(id=f'space-{index}', kind='text', text=' ')])
        item.document = DesignFieldDocument(segments=[*segments, DesignFieldText(id='body', kind='text', text=text)])
    elif isinstance(target, ModelPromptSegmentEdit):
        apply_revision(document, card, target, text, outputs=outputs)
    else:
        field.text = normalize_text(target, text)
    if isinstance(field, DesignField):
        field.authorship = 'user'
        field.extraction_context = None
        field.extraction_reason = None
    elif isinstance(card, VideoModelCard) and card.generated_prompt and not isinstance(target, (VideoDurationEdit, CardDisplayTitleEdit, AcceptanceRequirementEdit)):
        card.generated_prompt.edit_confirmed = True
