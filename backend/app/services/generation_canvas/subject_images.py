"""Resolve optional character images for one submission without rewriting the saved card."""
from collections import defaultdict
import re

from app.core.contracts.generation_canvas import InputBinding, OutputIdentity
from app.core.integrations.video_adapter_usage import preferred_video_reference_ports
from app.services.directing.storyboard_visual_continuity import suspended_subject_sources

from app.schemas.generation_canvas import CanvasDiagnostic, NamedImageReferenceCard, PromptInstruction, PromptReference, PromptText
from app.services.generation_canvas.capabilities import video_reference_ports
from app.services.generation_canvas.output_resolution import identity_key
from app.services.generation_canvas.reference_rules import reference_object_id


def _appearance_sources(context, card, selected):
    storyboard = context.document.storyboard
    if not storyboard:
        return {}, set(), {}
    objects = {row.object_id: row for row in storyboard.objects if row.story_id and row.appearance_id}
    explicit = {row.story_id for key in selected
                if isinstance((source := context.cards.get(key)), NamedImageReferenceCard)
                and (row := objects.get(reference_object_id(source)))}
    linked = defaultdict(set)
    for shot in storyboard.shots:
        for segment in shot.segments:
            if segment.model_card_id != card.id:
                continue
            for key in segment.object_ids:
                if row := objects.get(key):
                    linked[row.story_id].add(shot.reference_overrides.get(key, row.reference_card_id))
    return objects, explicit, linked


def _participant_bindings(context, card, shot, outputs, warnings):
    """镜头限定人物范围，只有已接入主体候选的图片可按本镜安排自动采用。"""
    connected = {edge.source_card for edge in context.incoming.get(card.id, ())
                 if edge.source_port == 'image' and edge.target_port == 'subject_image' and edge.includes_position(0)}
    selected = {b.source.card_id for b in card.input_bindings if b.input_port == 'subject_image'}
    names = {(b.subject_name or '').strip().casefold() for b in card.input_bindings if b.input_port == 'subject_image'}
    linked = {b.id: b.source.card_id for b in shot.input_bindings if b.input_port == 'participant'}
    bindings = []
    seen = set()
    for person in shot.participants:
        role = context.cards.get(linked.get(person.binding_id))
        identity = person.identity.strip() or getattr(role, 'name', '')
        name = '-'.join(part for part in (identity, person.look.strip()) if part)
        images = {ref.card_id: ref.file_id for ref in person.references}
        if not images and isinstance(role, NamedImageReferenceCard) and role.image_binding:
            images[role.id] = role.image_binding.file_id
        if selected.intersection(images) or (name and name.casefold() in names):
            continue
        choices = [key for key in images if key in connected and key not in card.excluded_subject_card_ids]
        if not choices:
            continue
        target = {'card_id': shot.id, 'path': ['participants', person.participant_id, 'references']}
        key = choices[0]
        source = OutputIdentity(canvas_id=context.document.id, card_id=key, port_id='image', position=0)
        output = outputs.get(identity_key(source))
        if not name or len(choices) > 1 or name.casefold() in seen or any(b.source == source for b in bindings):
            warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_AMBIGUOUS', blocks=['run'], target=target,
                message=f'请区分「{name or "参与者"}」的形象并选择本次主体参考图'))
        elif not output or not output.available or output.file_id != images[key]:
            warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_UNAVAILABLE', blocks=['run'], target=target,
                message=f'「{name}」指定图片已失效，请重新选择'))
        else:
            seen.add(name.casefold())
            bindings.append(InputBinding(id=f'auto-subject:{key}', input_port='subject_image', subject_name=name, source=source))
    return bindings


def _automatic_bindings(context, card, warnings, *, supports_subjects):
    """派生本次输入，按直接来源身份和角色名消歧；不向保存文档追加采用。"""
    text = '\n'.join(segment.text for segment in card.prompt.segments if isinstance(segment, PromptText))
    storyboard = context.document.storyboard
    paused = suspended_subject_sources(storyboard, card) if storyboard else set()
    excluded = set(card.excluded_subject_card_ids)
    selected = {b.source.card_id for b in card.input_bindings if b.input_port == 'subject_image'}
    used = {identity_key(b.source) for b in card.input_bindings}
    objects, explicit, linked = _appearance_sources(context, card, selected)
    preferred = {}
    groups = defaultdict(dict)
    order = context.document.input_order.get(card.id, {})
    for port in dict.fromkeys(['subject_image', *order]):
        for edge_id in order.get(port, ()):
            edge = context.edges[edge_id]
            role = context.cards[edge.source_card]
            if (role.type != 'reference.character' or edge.source_port != 'image' or not edge.includes_position(0)):
                continue
            name = role.name.strip()
            names = [name]
            if row := objects.get(reference_object_id(role)):
                if row.story_id in explicit:
                    continue
                if row.story_id in linked:
                    if role.id in linked[row.story_id] and role.id not in excluded:
                        preferred[role.id] = (name, role)
                    continue
                if row.story_name:
                    names.append(row.story_name)
                    if row.appearance_name:
                        names.append(f'{row.story_name}-{row.appearance_name}')
            for label in names:
                if label and label in text:
                    groups[label][role.id] = role
    # At the same position, prefer the complete longer name (孙悟空 before 孙).
    patterns = []
    for name in sorted(groups, key=len, reverse=True):
        pattern = re.escape(name)
        if name.isascii():
            pattern = r'(?<![A-Za-z0-9_])' + pattern + r'(?![A-Za-z0-9_])'
        patterns.append(pattern)
    matched = set(re.findall('|'.join(patterns), text)) if patterns else set()
    for name, roles in groups.items():
        if name not in matched:
            continue
        roles = {key: role for key, role in roles.items() if key not in excluded or key in selected}
        identities = {reference_object_id(role) for role in roles.values()}
        # 同一形象可有不同场次的独立选图。仅凭提示词不能把它们当成同组多角度输入。
        scene_files = {role.image_binding.file_id for role in roles.values()
                       if reference_object_id(role) in objects and role.image_binding}
        if len(identities) > 1 or len(scene_files) > 1:
            if supports_subjects and identities.intersection(objects) and not selected.intersection(roles):
                warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_AMBIGUOUS', blocks=['run'],
                    message=f'请在关联来源中选择「{name}」的具体形象和参考图',
                    target={'card_id': card.id, 'path': ['input_bindings']}))
            elif not selected.intersection(roles):
                warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_AMBIGUOUS', severity='warning', blocks=[],
                    message=f'多个不同人物使用名称「{name}」，请在角色参考中选择要采用的图片',
                    target={'card_id': card.id, 'path': ['input_bindings']}))
            continue
        for role in roles.values():
            preferred[role.id] = (name, role)
    bindings = []
    for name, role in preferred.values():
        source = OutputIdentity(canvas_id=context.document.id, card_id=role.id, port_id='image', position=0)
        if identity_key(source) in used or identity_key(source) in paused:
            continue
        bindings.append(InputBinding(id=f'auto-subject:{role.id}', input_port='subject_image', subject_name=name, source=source))
    return bindings


def resolve_subject_images(context, card, capability, candidates):
    if card.type != 'model.video' or card.video_intent == 'edit' or not capability:
        return card, [], {}
    outputs = {identity_key(item.source): item for item in candidates}
    warnings, skipped = [], {}
    ordinary = 'reference_image' in capability.input_ports and any(
        b.input_port == 'reference_image' and (output := outputs.get(identity_key(b.source)))
        and output.available and output.file_id for b in card.input_bindings
    )
    if capability._vidu_q3_references and 'subject_image' in capability.input_ports:
        bindings = []
        for binding in card.input_bindings:
            source = context.cards.get(binding.source.card_id)
            if binding.input_port == 'subject_image' and not binding.subject_name and isinstance(source, NamedImageReferenceCard):
                binding = binding.model_copy(update={'subject_name': source.name})
            bindings.append(binding)
        card = card.model_copy(update={'input_bindings': bindings})
    shot = None if context.document.storyboard else next((item for item in context.cards.values() if item.type == 'direction.shot' and item.participants
                 and any(p.model_card_id == card.id for p in item.productions)), None)
    if shot:
        automatic = _participant_bindings(context, card, shot, outputs, warnings)
    else:
        automatic = [] if ordinary else _automatic_bindings(
            context, card, warnings, supports_subjects='subject_image' in capability.input_ports)
    card = card.model_copy(update={'input_bindings': [*card.input_bindings, *automatic]})
    for binding in card.input_bindings:
        if binding.input_port != 'subject_image' or binding.source.port_id != 'image':
            continue
        source = context.cards.get(binding.source.card_id)
        if not shot and capability.advisory_subject_image_limit is None and not isinstance(source, NamedImageReferenceCard):
            continue
        output = outputs.get(identity_key(binding.source))
        if output and output.available and output.file_id:
            continue
        name = binding.subject_name or getattr(source, 'name', None) or '主体'
        skipped[binding.id] = name
        if shot:
            warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_UNAVAILABLE', blocks=['run'],
                message=f'「{name}」指定图片已失效，请重新选择',
                target={'card_id': card.id, 'path': ['input_bindings', binding.id]}))
            continue
        warnings.append(CanvasDiagnostic(code='SUBJECT_IMAGE_SKIPPED', severity='warning', blocks=[],
            message=f'{name}参考图本次跳过（图片不可用）', target={'card_id': card.id, 'path': ['input_bindings', binding.id]}))
    adopted = {b.source.card_id: b.subject_name for b in automatic if b.id not in skipped}
    return prune_video_references(card, skipped), warnings, adopted


def classify_video_references(context, card, capability, media):
    """Classify actual bindings against adapter ports and the selected request route."""
    if capability is None or capability._declared_video_modes is None:
        return {}, []
    declared_ports = set(video_reference_ports(capability._declared_video_modes))
    labels = {'first_frame': '首帧', 'last_frame': '尾帧', 'key_frame': '关键帧',
              'subject_image': '主体参考图', 'subject_video': '主体参考视频', 'reference_image': '普通参考图'}
    skipped, warnings = {}, []
    actual = []
    for binding in card.input_bindings:
        output = media.get(identity_key(binding.source))
        expected_kind = 'video' if binding.input_port == 'subject_video' else 'image'
        if (binding.input_port in labels and output and output.available and output.file_id
                and output.modality == expected_kind):
            actual.append(binding)
    route_ports = preferred_video_reference_ports(
        {binding.input_port for binding in actual if binding.input_port in capability.input_ports},
        combine_subjects_and_frames=capability.supports_subject_reference_with_frame_reference,
    )
    for binding in actual:
        label = labels[binding.input_port]
        source = context.cards.get(binding.source.card_id)
        name = binding.subject_name or getattr(source, 'name', None) or context.document.display_titles.get('card:' + binding.source.card_id) or label
        path = ['design_media_uses', binding.id.removeprefix('design-use:')] if binding.id.startswith('design-use:') else ['input_bindings', binding.id]
        target = {'card_id': card.id, 'path': path, 'source_card_id': binding.source.card_id}
        if binding.input_port not in capability.input_ports:
            skipped[binding.id] = name
            warnings.append(CanvasDiagnostic(code='VIDEO_REFERENCE_UNAVAILABLE', severity='warning', blocks=[],
                message=f'{name} · {label}本次跳过（当前接入无法发送此用途）', target=target))
        elif binding.input_port not in route_ports:
            skipped[binding.id] = name
            warnings.append(CanvasDiagnostic(code='VIDEO_REFERENCE_COMBINATION_OMITTED', severity='warning', blocks=[],
                message=f'{name} · {label}本次跳过（所选请求入口无法混用这些参考）', target=target))
        elif binding.input_port not in declared_ports:
            warnings.append(CanvasDiagnostic(code='VIDEO_REFERENCE_DECLARATION_MISMATCH', severity='warning', blocks=[],
                message=f'{name} · {label}与模型能力声明不符，将按原用途尝试提交', target=target))
    return skipped, warnings


def prune_video_references(card, skipped: dict[str, str]):
    """Project omitted bindings out of the request and preserve any plain-text names."""
    if not skipped:
        return card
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
                                   'prompt': card.prompt.model_copy(update={'segments': segments})})
