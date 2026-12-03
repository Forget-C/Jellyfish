"""Resolve optional character images for one submission without rewriting the saved card."""
import re

from app.schemas.generation_canvas import CanvasDiagnostic, NamedImageReferenceCard, PromptInstruction, PromptReference, PromptText
from app.services.generation_canvas.output_resolution import identity_key


def resolve_subject_images(context, card, capability, candidates):
    if card.type != 'model.video' or not capability:
        return card, []
    outputs = {identity_key(item.source): item for item in candidates}
    warnings, skipped = [], {}
    for binding in card.input_bindings:
        if (binding.input_port != 'subject_image' or binding.source.port_id != 'image'
                or not (capability.advisory_subject_image_limit is not None or isinstance(context.cards.get(binding.source.card_id), NamedImageReferenceCard))):
            continue
        output = outputs.get(identity_key(binding.source))
        if not output or not output.available or not output.file_id:
            reason = '图片不可用'
        elif binding.input_port not in capability.input_ports:
            reason = '模型未启用主体图片'
        else:
            continue
        name = binding.subject_name or '主体'
        skipped[binding.id] = name
        warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_SKIPPED', severity='warning', blocks=[],
            message=f'{name}参考图本次跳过（{reason}）', target={'card_id': card.id, 'path': ['input_bindings', binding.id]}))

    # A legacy free canvas has no storyboard object identity. Only suggest a name when
    # the prompt explicitly labels one character and there is exactly one candidate.
    if not context.document.storyboard and capability.advisory_subject_image_limit is not None:
        characters = [item for item in candidates if item.modality == 'image'
                      and getattr(context.cards.get(item.source.card_id), 'type', '') == 'reference.character']
        names = re.findall(r'^人物[：:]\s*([\w·]{1,32})\s*(?=[（(]|$)', '\n'.join(
            part.text for part in card.prompt.segments if isinstance(part, PromptText)), re.MULTILINE)
        if len(characters) == len(names) == 1 and all(b.source.card_id != characters[0].source.card_id for b in card.input_bindings):
            warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_NOT_ADOPTED', severity='warning', blocks=[],
                message=f'人物「{names[0]}」有一张候选角色图尚未采用，本次不会发送这张图片',
                target={'card_id': card.id, 'path': ['model_id'], 'source_card_id': characters[0].source.card_id,
                        'subject_name': names[0]}))
    if not skipped:
        return card, warnings
    segments = []
    for segment in card.prompt.segments:
        if isinstance(segment, PromptReference) and segment.binding_id in skipped:
            segments.append(PromptText(id=segment.id, kind='text', text=skipped[segment.binding_id]))
        elif isinstance(segment, PromptInstruction) and any(ref.binding_id in skipped for ref in segment.references):
            remaining = [ref for ref in segment.references if ref.binding_id not in skipped]
            if remaining:
                segments.append(segment.model_copy(update={'references': remaining}))
        else:
            segments.append(segment)
    return card.model_copy(update={'input_bindings': [b for b in card.input_bindings if b.id not in skipped],
                                   'prompt': card.prompt.model_copy(update={'segments': segments})}), warnings
