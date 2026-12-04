"""Resolve optional character images for one submission without rewriting the saved card."""
from collections import defaultdict
import re

from app.core.contracts.generation_canvas import InputBinding, OutputIdentity
from app.services.directing.storyboard_visual_continuity import suspended_subject_sources

from app.schemas.generation_canvas import CanvasDiagnostic, NamedImageReferenceCard, PromptInstruction, PromptReference, PromptText
from app.services.generation_canvas.output_resolution import identity_key
from app.services.generation_canvas.reference_rules import reference_object_id


def _automatic_bindings(context, card, warnings):
    """派生本次输入，按直接来源身份和角色名消歧；不向保存文档追加采用。"""
    text = '\n'.join(segment.text for segment in card.prompt.segments if isinstance(segment, PromptText))
    storyboard = context.document.storyboard
    paused = suspended_subject_sources(storyboard, card) if storyboard else set()
    excluded = set(card.excluded_subject_card_ids)
    selected = {b.source.card_id for b in card.input_bindings if b.input_port == 'subject_image'}
    used = {identity_key(b.source) for b in card.input_bindings}
    groups = defaultdict(dict)
    order = context.document.input_order.get(card.id, {})
    for port in dict.fromkeys(['subject_image', *order]):
        for edge_id in order.get(port, ()):
            edge = context.edges[edge_id]
            role = context.cards[edge.source_card]
            if (role.type != 'reference.character' or edge.source_port != 'image' or not edge.includes_position(0)):
                continue
            name = role.name.strip()
            if not name or name not in text:
                continue
            groups[name][role.id] = role
    if not groups:
        return []
    # At the same position, prefer the complete longer name (孙悟空 before 孙).
    patterns = []
    for name in sorted(groups, key=len, reverse=True):
        pattern = re.escape(name)
        if name.isascii():
            pattern = r'(?<![A-Za-z0-9_])' + pattern + r'(?![A-Za-z0-9_])'
        patterns.append(pattern)
    matched = set(re.findall('|'.join(patterns), text))
    bindings = []
    for name, roles in groups.items():
        if name not in matched:
            continue
        roles = {key: role for key, role in roles.items() if key not in excluded or key in selected}
        identities = {reference_object_id(role) for role in roles.values()}
        if len(identities) > 1:
            if not selected.intersection(roles):
                warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_AMBIGUOUS', severity='warning', blocks=[],
                    message=f'多个不同人物使用名称「{name}」，请在角色参考中选择要采用的图片',
                    target={'card_id': card.id, 'path': ['input_bindings']}))
            continue
        for role in roles.values():
            source = OutputIdentity(canvas_id=context.document.id, card_id=role.id, port_id='image', position=0)
            if identity_key(source) in used or identity_key(source) in paused:
                continue
            bindings.append(InputBinding(id=f'auto-subject:{role.id}', input_port='subject_image', subject_name=name, source=source))
    return bindings


def resolve_subject_images(context, card, capability, candidates):
    if card.type != 'model.video' or not capability:
        return card, [], {}
    outputs = {identity_key(item.source): item for item in candidates}
    warnings, skipped = [], {}
    ordinary = capability._vidu_q3_references and any(b.input_port == 'reference_image' for b in card.input_bindings)
    if ordinary and any(b.input_port.startswith('subject_') for b in card.input_bindings):
        warnings.append(CanvasDiagnostic(code='REFERENCE_MODE_CONFLICT', severity='error', blocks=['run'],
            message='普通参考图片与命名主体不能同时提交，请选择一种用途',
            target={'card_id': card.id, 'path': ['input_bindings']}))
    if capability._vidu_q3_references and 'subject_image' in capability.input_ports:
        bindings = []
        for binding in card.input_bindings:
            source = context.cards.get(binding.source.card_id)
            if binding.input_port == 'subject_image' and not binding.subject_name and isinstance(source, NamedImageReferenceCard):
                binding = binding.model_copy(update={'subject_name': source.name})
            bindings.append(binding)
        card = card.model_copy(update={'input_bindings': bindings})
    automatic = [] if ordinary else _automatic_bindings(context, card, warnings)
    card = card.model_copy(update={'input_bindings': [*card.input_bindings, *automatic]})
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

    adopted = {b.source.card_id: b.subject_name for b in automatic if b.id not in skipped}
    if not skipped:
        return card, warnings, adopted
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
                                   'prompt': card.prompt.model_copy(update={'segments': segments})}), warnings, adopted
