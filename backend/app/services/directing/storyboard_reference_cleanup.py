"""Preserve retained text and detach invalid workbench adoption before a common save."""

from app.core.contracts.generation_canvas import DesignFieldText
from app.schemas.generation_canvas import ModelCard, NamedImageReferenceCard, PromptInstruction, PromptReference, PromptText
from app.services.generation_canvas.catalog import CARD_TITLES
from app.services.generation_canvas.design_references import design_fields


def card_name(card):
    """Use the card's visible name or the catalog label without expanding its body."""
    return getattr(card, 'name', '').strip() or CARD_TITLES[card.type]


def clean_lost_references(card, before, after, canvas_id: str, expired, invalidated) -> set[str]:
    """Remove actual adoption and translate only body references to the old name."""
    lost = set()

    def removed(source):
        if not source or source.canvas_id != canvas_id or source.card_id not in before:
            return False
        if source.card_id not in after or (source.card_id, source.port_id) in invalidated:
            lost.add(source.card_id)
            return True
        return False

    removed_bindings = {binding.id: binding.source for binding in getattr(card, 'input_bindings', ()) if removed(binding.source)}
    for key, binding in (expired or {}).items():
        removed_bindings[key] = binding.source
        lost.add(binding.source.card_id)
    if removed_bindings:
        card.input_bindings = [binding for binding in card.input_bindings if binding.id not in removed_bindings]
    if isinstance(card, ModelCard):
        segments = []
        for segment in card.prompt.segments:
            if isinstance(segment, PromptReference) and segment.binding_id in removed_bindings:
                source = removed_bindings[segment.binding_id]
                segments.append(PromptText(id=segment.id, kind='text', text=_plain_prompt_name(card_name(before[source.card_id]))))
            elif isinstance(segment, PromptInstruction):
                references = [ref for ref in segment.references if ref.binding_id not in removed_bindings]
                if len(references) == len(segment.references):
                    segments.append(segment)
                elif references:
                    segments.append(segment.model_copy(update={'references': references}))
            else:
                segments.append(segment)
        card.prompt.segments = segments
    if hasattr(card, 'design_media_uses'):
        card.design_media_uses = [item for item in card.design_media_uses if not removed(item.source)]
    if isinstance(card, NamedImageReferenceCard):
        if removed(card.name_binding):
            card.name_binding = None
        if card.image_binding and removed(card.image_binding.source):
            card.image_binding = None
    for _, field, _ in design_fields(card):
        if not field.document:
            continue
        field.document.segments = [
            DesignFieldText(id=segment.id, kind='text', text=card_name(before[segment.source.card_id]), literal=True)
            if segment.kind == 'reference' and removed(segment.source) else segment
            for segment in field.document.segments
        ]
    return lost


def _plain_prompt_name(name: str) -> str:
    # The prompt compiler unescapes these characters without recognizing a new token.
    return name.replace('@', r'\@').replace('/', r'\/')
