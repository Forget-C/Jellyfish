"""针对单一正文片段的替换、排除和动态引用。"""
from uuid import uuid4

from app.core.contracts.generation_canvas import InputBinding, OutputIdentity
from app.schemas.generation_canvas import AcceptanceCriterionCard, PromptReference, PromptRequirement, PromptText, TextContentCard
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.prompt_basis import capture_basis


def source_text(document, card_id, requirement_id, receiver_id):
    """引用的实际内容只从当前文档读取。"""
    card = next((item for item in document.cards if item.id == card_id), None)
    if requirement_id and (card_id == receiver_id or isinstance(card, AcceptanceCriterionCard)):
        return next((item.content for item in getattr(card, 'acceptance_requirements', ())
                     if item.id == requirement_id and item.content.strip()), None)
    if not requirement_id and isinstance(card, TextContentCard):
        return card.text
    return None


def editable_segment(document, card, target):
    """纯文本只接受唯一匹配。动态引用必须整体替换。"""
    if not card.prompt.segments and target.basis_ids is not None and not target.match_text:
        return PromptText(id=target.segment_id, kind='text')
    part = next((item for item in card.prompt.segments if item.id == target.segment_id), None)
    if isinstance(part, PromptText):
        if not target.match_text:
            return part
        if 0 <= part.text.find(target.match_text) == part.text.rfind(target.match_text):
            return part.model_copy(update={'text': target.match_text})
    elif not target.match_text:
        if isinstance(part, PromptRequirement):
            value = source_text(document, part.card_id, part.requirement_id, card.id)
        elif isinstance(part, PromptReference):
            value = source_text(document, part.source.card_id, None, card.id)
        else:
            return None
        if value is not None:
            return PromptText(id=part.id, kind='text', text=value)
    return None


def _reference(document, card, target):
    key = target.text_source_id
    if target.requirement_id:
        return PromptRequirement(id=target.segment_id, kind='requirement', card_id=key, requirement_id=target.requirement_id)
    if not any(edge.source_card == key and edge.target_card == card.id and edge.target_port == 'text' for edge in document.edges):
        raise diagnostic('INVALID_EDIT_SOURCE', '请先连接要引用的文本卡。', {'card_id': card.id})
    source = OutputIdentity(canvas_id=document.id, card_id=key, port_id='text', position=0)
    binding = next((item for item in card.input_bindings if item.source == source and item.input_port == 'text'), None)
    if not binding:
        binding = InputBinding(id=uuid4().hex, input_port='text', source=source, prompt_owned=True)
        card.input_bindings.append(binding)
    return PromptReference(id=target.segment_id, kind='reference', binding_id=binding.id, source=source)


def apply_revision(document, card, target, text, *, outputs=None):
    """在命中处原位替换，保留本次未复核的依据、其他引用和媒体用途。"""
    parts = card.prompt.segments
    index = next((i for i, part in enumerate(parts) if part.id == target.segment_id), len(parts))
    before, after = '', ''
    if target.match_text:
        before, _, after = parts[index].text.partition(target.match_text)
    if target.text_source_id:
        replacement = [_reference(document, card, target)]
        if before:
            replacement.insert(0, PromptText(id=uuid4().hex, kind='text', text=before))
        if after:
            replacement.append(PromptText(id=uuid4().hex, kind='text', text=after))
    else:
        value = before + text + after
        replacement = [PromptText(id=target.segment_id, kind='text', text=value)] if value else []
    parts[index:index + 1] = replacement
    if target.basis_ids:
        tracked = {item.card_id: item for item in card.prompt_basis}
        tracked.update((item.card_id, item) for item in capture_basis(document, card, target.basis_ids, outputs=outputs))
        card.prompt_basis = list(tracked.values())
