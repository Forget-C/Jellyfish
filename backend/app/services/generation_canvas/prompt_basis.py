"""按制作归属整理只读创作上下文。记录采纳来源时不创建生成输入。"""

from app.core.contracts.generation_canvas import ReferenceDesignField
from app.schemas.generation_canvas import ModelCard, PromptBasis, PromptBasisStatus, ShotDesignCard
from app.services.generation_canvas.design_references import design_field_references
from app.services.generation_canvas.execution_basis import digest


def requests_prompt(intent: str) -> bool:
    """镜头初稿和提示词编辑需要展开当前制作。"""
    return any(word in intent.lower() for word in ('提示词', '初稿', 'prompt'))


def production_scope(document, targets, request):
    """只将选定镜头的实际制作目标加入可编辑范围，相关依据保持只读。"""
    cards = {card.id: card for card in document.cards}
    board = document.storyboard
    records = {item.card_id: item for item in board.shots} if board else {}
    details = {}
    selected = set(targets)
    for shot in cards.values():
        if not isinstance(shot, ShotDesignCard):
            continue
        record = records.get(shot.id)
        roles = {item.model_card_id: item.role for item in shot.productions}
        if shot.id not in selected and selected.isdisjoint(roles):
            continue
        if shot.id in selected and requests_prompt(request):
            targets.extend(key for key in roles if key in cards and key not in targets)
        details[shot.id] = {'kind': 'shot_intent'}
        # 镜头编辑后，以当前明确采用的对象为准，交付索引中的旧名单不再补回。
        for binding in shot.input_bindings:
            if binding.input_port == 'participant' and binding.source.canvas_id == document.id:
                details[binding.source.card_id] = {'kind': 'participant'}
        for reference, _, _ in design_field_references(shot, effective=True):
            source = reference.source
            if source.canvas_id == document.id and any(
                edge.target_card == shot.id and edge.source_card == source.card_id
                and edge.source_port == source.port_id for edge in document.edges
            ):
                details.setdefault(source.card_id, {'kind': 'shot_reference'})
        sequence = [key for key, role in roles.items() if role == 'segment']
        for key, role in roles.items():
            if key not in targets or key not in cards:
                continue
            info = details[key] = {'kind': 'production', 'shot_card_id': shot.id, 'role': role}
            if role == 'segment':
                info.update(segment_index=sequence.index(key) + 1, segment_count=len(sequence))
            if record and role == 'segment':
                segment = next((seg for seg in record.segments if seg.model_card_id == key), None)
                if segment:
                    info['coverage'] = segment.model_dump(mode='json', exclude_none=True)
                    if segment.basis_card_id != shot.id:
                        details[segment.basis_card_id] = {'kind': 'segment_basis'}
        if not board or not record:
            continue
        scene = next((item for item in board.scenes if record.shot_id in item.shot_ids), None)
        if scene:
            # 交付时追加的任务追溯信息不是新的提示词依据。
            details[scene.card_id] = {'kind': 'scene', 'scene': scene.model_dump(
                mode='json', exclude_none=True, exclude={'shooting_notes', 'source_explanations', 'grouping_sources'})}
        if document.fixed_source:
            original = details.setdefault(document.fixed_source.card_id, {'kind': 'original'})
            if scene and document.fixed_source.whole_chapter:
                original.setdefault('ranges', []).append([scene.start, scene.end])
        for key, origin in board.origins.items():
            prefix = origin.semantic_key.partition(':')[0]
            if prefix not in ('note', 'source_explanation'):
                continue
            if origin.applicability and origin.applicability.shot_ids and record.shot_id not in origin.applicability.shot_ids:
                continue
            if scene and origin.sources and not any(
                source.start is None or source.end is None or source.start < scene.end and scene.start < source.end
                for source in origin.sources
            ):
                continue
            details[key] = {'kind': 'shooting_note' if prefix == 'note' else prefix, 'origin': origin.model_dump(mode='json')}
        if any(word in request for word in ('相邻', '前镜', '上一个镜头', '下一镜', '连续', '衔接', '承接')):
            index = board.shots.index(record)
            for offset in (-1, 1):
                if 0 <= index + offset < len(board.shots):
                    neighbor = board.shots[index + offset]
                    context = {'kind': 'previous_shot' if offset < 0 else 'next_shot'}
                    previous = cards.get(neighbor.card_id)
                    if offset < 0 and isinstance(previous, ShotDesignCard):
                        last = next((item.model_card_id for item in reversed(previous.productions)
                                     if item.role == 'segment'), None)
                        tail = next((seg for seg in neighbor.segments if seg.model_card_id == last), None)
                        if tail and tail.end_state:
                            context['end_state'] = tail.end_state.model_dump(mode='json')
                    details.setdefault(neighbor.card_id, context)
    return {key: value for key, value in details.items() if key in cards}


def scoped_original(text, context):
    """多镜头按原文顺序取所属场次的并集，不重复展开同一场。"""
    spans = sorted({tuple(span) for span in context.get('ranges', [])})
    return '\n'.join(text[start:end] for start, end in spans) if spans else text


def capture_basis(document, target: ModelCard, source_ids: list[str], *, outputs=None) -> list[PromptBasis]:
    """用卡片身份和本次有关的内容计算指纹；不保留整份历史或显示信息。"""
    cards = {card.id: card for card in document.cards}
    scope = production_scope(document, [target.id], '')
    result = []
    for key in dict.fromkeys(source_ids):
        source = cards.get(key)
        if source is None or source.id == target.id:
            continue
        content = source.model_dump(mode='json', include={
            'type', 'name', 'text',
            'shot_id', 'object_id', 'file_id', 'image_binding', 'prompt', 'angle',
        })
        if 'text' in content:
            content['text'] = scoped_original(content['text'], scope.get(key, {}))
        if isinstance(source, ShotDesignCard):
            for field in ('narrative_role', 'visible_result', 'sound', 'estimated_duration'):
                value = getattr(source, field)
                if field == 'sound' and value == ReferenceDesignField():
                    continue
                content[field] = value.model_dump(mode='json', include={'state', 'purpose', 'text'})
                if value.document:
                    content[field]['segments'] = [part.model_dump(mode='json', exclude={'id'}) for part in value.document.segments]
            content['participants'] = sorted(binding.source.card_id for binding in source.input_bindings
                                             if binding.input_port == 'participant')
        if key == scope.get(target.id, {}).get('shot_card_id'):
            content['production'] = scope[target.id]
        if document.storyboard:
            origin = document.storyboard.origins.get(key)
            if origin:
                content['origin'] = origin.model_dump(mode='json', exclude={'manually_edited', 'sources'})
                content['ranges'] = [(item.card_id, item.start, item.end) for item in origin.sources]
        content['uses'] = [binding.model_dump(mode='json', exclude={'id', 'prompt_owned'})
                           for binding in target.input_bindings if binding.source.card_id == key]
        if isinstance(source, ModelCard):
            used = {binding.source.position for binding in target.input_bindings if binding.source.card_id == key}
            for row in (outputs or {}).get(key, ()):
                if row.source.position in used and row.file_id:
                    content.setdefault('files', {})[str(row.source.position)] = row.file_id
        result.append(PromptBasis(card_id=key, fingerprint=digest(content)))
    return result


def review_basis(document, target: ModelCard, outputs) -> list[PromptBasisStatus]:
    """只比较已采纳来源。缺失有稳定指纹，复核后若来源恢复仍会重新提示。"""
    if not target.prompt_basis:
        return []
    latest = capture_basis(document, target, [item.card_id for item in target.prompt_basis], outputs=outputs)
    fingerprints = {item.card_id: item.fingerprint for item in latest}
    missing = digest(None)
    return [PromptBasisStatus(card_id=item.card_id, fingerprint=fingerprints.get(item.card_id, missing),
                              missing=item.card_id not in fingerprints,
                              changed=item.fingerprint != fingerprints.get(item.card_id, missing))
            for item in target.prompt_basis]
