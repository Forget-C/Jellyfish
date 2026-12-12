"""Preserve explicit frame adoption independently of regenerated model cards."""

from app.schemas.generation_canvas import CanvasDiagnostic, ImageContentCard, ShotDesignCard, VideoModelCard
from app.services.directing.storyboard_reference_cleanup import card_name, clean_lost_references


_FRAME_PORTS = {'first_frame', 'last_frame', 'key_frame'}
_SUBJECT_PORTS = {'subject_image', 'subject_video'}


def planned_tail_predecessors(storyboard):
    """Use the previous production segment in the same story shot, independent of layout."""
    return {segment.model_card_id: previous.model_card_id for shot in (storyboard.shots if storyboard else ())
            for previous, segment in zip(shot.segments, shot.segments[1:]) if segment.mode == 'first_frame'}


def continuity_order(document):
    """Resolve the saved plan against current ownership and segment order."""
    indices = {shot.card_id: index for index, shot in enumerate(document.storyboard.shots)}
    planned = planned_tail_predecessors(document.storyboard)
    shots, predecessors = {}, {}
    for shot in document.cards:
        if not isinstance(shot, ShotDesignCard):
            continue
        previous = None
        for item in shot.productions:
            if shot.id in indices:
                shots[item.model_card_id] = indices[shot.id]
            if item.role == 'segment':
                if previous and item.model_card_id in planned:
                    predecessors[item.model_card_id] = previous
                previous = item.model_card_id
    return shots, predecessors


def planned_frame_modes(storyboard):
    """Locate model cards whose verified plan calls for actual frames."""
    return {segment.model_card_id: segment.mode for shot in (storyboard.shots if storyboard else ())
            for segment in shot.segments if segment.mode in ('first_frame', 'first_last_frames')}


def planned_frame_issue(document, card, cards, media):
    """Require actual frame inputs for the saved production mode before a run."""
    issue = required_tail_frame_issue(document, card, cards, media)
    if issue and issue.blocks:
        return issue
    mode = planned_frame_modes(document.storyboard).get(card.id)
    first, last = media.frames.first, media.frames.last
    if mode == 'first_last_frames' and (not (first and last) or media.frames.keys or media.subjects):
        return CanvasDiagnostic(code='STORYBOARD_FRAME_PAIR_REQUIRED', message='请按分镜计划采用首帧及尾帧实际图片',
            severity='error', target={'card_id': card.id, 'path': ['input_bindings']}, blocks=['run'])
    if mode == 'first_frame' and (not first or last or media.frames.keys or media.subjects):
        return CanvasDiagnostic(code='STORYBOARD_FIRST_FRAME_REQUIRED', message='请按分镜计划采用首帧实际图片',
            severity='error', target={'card_id': card.id, 'path': ['input_bindings']}, blocks=['run'])
    return issue


def required_tail_frame_issue(document, card, cards, media):
    """Validate the image actually compiled for a planned same-shot handoff."""
    shots, predecessors = continuity_order(document)
    previous = predecessors.get(card.id)
    relation = document.storyboard.visual_continuity.get(card.id)
    binding = next((item for item in card.input_bindings if relation and item.id == relation.binding_id), None)
    frame = cards.get(binding.source.card_id) if binding else None
    first = media.frames.first
    origin = frame.frame_origin if isinstance(frame, ImageContentCard) else None
    if origin and (origin.source_card_id != previous if previous else
                   shots.get(origin.source_card_id, len(document.storyboard.shots)) >= shots.get(card.id, -1)):
        return CanvasDiagnostic(code='STORYBOARD_CONTINUITY_REVIEW', severity='warning', blocks=[],
            message='制作顺序已变化，请重新选择承接画面或保留原参考',
            target={'card_id': card.id, 'path': ['input_bindings', binding.id], 'source_card_id': origin.source_card_id})
    if previous is None or (not binding and previous != planned_tail_predecessors(document.storyboard).get(card.id)):
        return None
    verified_tail = origin and origin.boundary == 'end' and origin.result and origin.result_set_id and origin.source_card_id == previous
    if verified_tail and binding.input_port == 'first_frame' and first and first.file_id == frame.file_id:
        return None
    message = ('已采用的前段末帧已失效，请重新采用' if relation and relation.binding_id
               else '请采用同一镜头前一制作片段的实际末帧作为首帧')
    return CanvasDiagnostic(code='STORYBOARD_TAIL_FRAME_REQUIRED', message=message,
                            target={'card_id': card.id, 'path': ['input_bindings', binding.id if binding else 'first_frame'],
                                    'source_card_id': previous}, blocks=['run'])


def adopted_frames(document, cards):
    """Read live adoptions and inactive validated reference choices."""
    adopted = {}
    for target_id, relation in (document.storyboard.visual_continuity.items() if document.storyboard else ()):
        target = cards.get(target_id)
        if not isinstance(target, VideoModelCard):
            continue
        if relation.binding_id is None and relation.suspended:
            adopted[target_id] = (relation, None, None, None)
            continue
        binding = next((item for item in target.input_bindings if item.id == relation.binding_id), None)
        frame = cards.get(binding.source.card_id) if binding else None
        if not isinstance(frame, ImageContentCard) or not frame.frame_origin:
            continue
        edge = next((item for item in document.edges if item.target_card == target_id
                     and item.target_port == binding.input_port and item.source_card == frame.id
                     and item.source_port == binding.source.port_id), None)
        if edge:
            adopted[target_id] = (relation, binding, frame, edge)
    return adopted


def visual_continuity_state(document):
    """Record exact fixed inputs authorized by a reversible storyboard application."""
    cards = {card.id: card for card in document.cards}
    return {key: {'relation': relation.model_dump(mode='json'), 'binding': binding.model_dump(mode='json') if binding else None,
                  'frame': frame.model_dump(mode='json') if frame else None, 'model_id': cards[key].model_id}
            for key, (relation, binding, frame, _) in adopted_frames(document, cards).items()}


def non_continuity_edits(current, prior, adopted):
    """A frame choice alone does not pin the whole previous model or its design inputs."""
    if not prior:
        return set(adopted)
    originals = {card.id: card for card in prior.cards}
    existing = {card.id: card for card in current.cards}
    edits = set()
    for key, (relation, binding, frame, _) in adopted.items():
        card = existing[key]
        suspended = relation.suspended if not relation.restored else None
        # The extracted model has no manual prompt or carried media instructions.
        if suspended and (suspended.prompt_segments or suspended.design_media_uses):
            edits.add(key)
            continue
        inputs = [item for item in card.input_bindings if not binding or item.id != binding.id]
        if suspended:
            for index, item in sorted(suspended.input_bindings.items()):
                inputs.insert(index, item)
        comparable = card.model_copy(update={'input_bindings': inputs})
        if comparable != originals.get(key) or _ordered_connections(current, key, frame.id if frame else None) != _ordered_connections(prior, key):
            edits.add(key)
    return edits


def _ordered_connections(document, card_id, excluded_source=None):
    edges = {edge.id: edge for edge in document.edges if edge.target_card == card_id and edge.source_card != excluded_source}
    return {port: selected for port, ids in document.input_order.get(card_id, {}).items()
            if (selected := [(edges[key].source_card, edges[key].source_port, edges[key].result_scope) for key in ids if key in edges])}


def _shot_labels(shots, cards):
    return {model_id: card_name(cards[shot.card_id]) + (f' · 第 {index} 段' if len(shot.model_card_ids) > 1 else '')
            for shot in shots if shot.card_id in cards for index, model_id in enumerate(shot.model_card_ids, 1)}


def _design_inputs(card, cards):
    if not isinstance(card, VideoModelCard):
        return ()
    return tuple(cards[item.source.card_id] for item in card.input_bindings
                 if item.input_port == 'text' and item.source.card_id in cards)


def _remove_edge(edges, order, edge):
    edges[:] = [item for item in edges if item.id != edge.id]
    for ids in order.get(edge.target_card, {}).values():
        if edge.id in ids:
            ids.remove(edge.id)


def _keep_frame_port(target, binding, shots, capability):
    """Do not reactivate generated subject inputs that would displace a chosen frame."""
    if (binding.input_port not in _FRAME_PORTS or target.model_id != capability.get('model_id')
            or capability.get('supports_subject_reference_with_frame_reference')):
        return False
    managed = {use.binding_id for shot in shots for use in shot.reference_uses if use.model_card_id == target.id and use.active}
    muted = {item.id for item in target.input_bindings if item.id in managed and item.input_port in _SUBJECT_PORTS}
    _mute_references(target, shots, muted, declared=managed)
    return bool(muted)


def _mute_references(target, shots, muted, *, declared=None):
    if not muted and not declared:
        return
    target.input_bindings = [item for item in target.input_bindings if item.id not in muted]
    inactive = (declared if declared is not None else muted) - {item.id for item in target.input_bindings}
    for index, shot in enumerate(shots):
        uses = [use.model_copy(update={'active': False}) if use.model_card_id == target.id and use.binding_id in inactive else use
                for use in shot.reference_uses]
        shots[index] = shot.model_copy(update={'reference_uses': uses})


def carry_visual_continuity(current, shots, previous, cards, edges, order, adopted, capability):
    """Merge fixed inputs only for surviving target identities and report reviewed impacts."""
    if not adopted:
        return {}, []
    old_labels = _shot_labels(current.storyboard.shots, previous)
    labels = _shot_labels(shots, cards)
    result, impacts = {}, []
    for target_id, (relation, binding, frame, edge) in adopted.items():
        label = old_labels.get(target_id, card_name(previous[target_id]))
        target = cards.get(target_id)
        if not binding:
            if target_id in labels and isinstance(target, VideoModelCard):
                if not relation.restored:
                    original_ids = {item.id for item in relation.suspended.input_bindings.values()}
                    _mute_references(target, shots, {item.id for item in target.input_bindings
                                                     if item.id in original_ids and item.input_port in _SUBJECT_PORTS})
                result[target_id] = relation
            elif not relation.restored:
                impacts.append(f'{label}：接收镜头已移除，暂停参考记录不再适用。')
            continue
        if target_id not in labels or not isinstance(target, VideoModelCard):
            if isinstance(target, VideoModelCard):
                clean_lost_references(target, previous, cards, current.id, {binding.id: binding}, set())
                _remove_edge(edges, order, edge)
            impacts.append(f'{label}：接收镜头已移除，将解除人工承接，保留固定图片。')
            continue
        if _keep_frame_port(target, binding, shots, capability):
            impacts.append(f'{label}：新提取的主体参考与固定帧不兼容，将保留人工承接。')
        if not any(item.id == binding.id for item in target.input_bindings):
            target.input_bindings.append(binding)
        if not any(item.id == edge.id for item in edges):
            edges.append(edge.model_copy(update={'order_anchor': None}))
            order.setdefault(target_id, {}).setdefault(binding.input_port, []).append(edge.id)
        result[target_id] = relation
        source_id = frame.frame_origin.source_card_id
        if source_id not in labels:
            impacts.append(f'{label}：来源镜头已移除，仍保留人工承接与固定图片。')
        elif any(_design_inputs(previous.get(key), previous) != _design_inputs(cards.get(key), cards)
                 for key in (source_id, target_id)):
            impacts.append(f'{label}：设计变化可能影响人工承接，应用后仍保留固定图片。')
    return result, impacts
