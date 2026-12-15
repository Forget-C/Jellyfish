"""在任务结果的副本上应用本场镜头形象修正，不覆盖受理依据和已生成任务。"""
from fastapi import HTTPException

from app.core.contracts.generation_canvas import InputBinding, OutputIdentity
from app.schemas.generation_canvas import CanvasDocument, GenerationCanvasEdge
from app.services.generation_canvas.graph_edit import append_edge, remove_edges


def change(row, task, body):
    """修正始终从原始参与对象映射到最终选择，改回原值即移除映射。"""
    shots = task.result['review_draft']['shots']
    if body.number > len(shots) or shots[body.number - 1]['id'] != body.shot_id:
        raise HTTPException(409, '镜头已变化，请刷新后重试')
    source, target = body.source_object_id, body.target_object_id
    members = {obj['id']: obj for obj in task.input_snapshot['scene_context']['objects']}
    if not source or not target or source == target or source not in members or target not in members:
        raise HTTPException(422, '请选择本场已确认的其他形象')
    before, after = members[source], members[target]
    if (before['kind'] != after['kind'] or (before.get('story_id') or source) != (after.get('story_id') or target)
            or before.get('appearance_id', 'default') == after.get('appearance_id', 'default')):
        raise HTTPException(422, '请选择同一故事身份的其他形象')
    changes = dict(row.shot_corrections or {})
    overrides = dict(changes.get(task.id, {}))
    chosen = dict(overrides.get(body.shot_id, {}))
    original = task.result['document']['storyboard']['shots'][body.number - 1]['object_ids']
    active = {chosen.get(key, key): key for key in original}
    if source not in active or target in active:
        raise HTTPException(409, '请核对当前镜头参与的形象')
    key = active[source]
    if key == target:
        chosen.pop(key)
    else:
        chosen[key] = target
    if chosen:
        overrides[body.shot_id] = chosen
    else:
        overrides.pop(body.shot_id, None)
    if overrides:
        changes[task.id] = overrides
    else:
        changes.pop(task.id, None)
    row.shot_corrections = changes or None


def carry(row, task, revision):
    """保留未被拆分或合并的镜头修正，整场重做不套用旧选择。"""
    if not revision or not revision.get('chapter_candidate'):
        return
    previous = (row.shot_corrections or {}).get(revision['chapter_revision_from'], {})
    change_set = revision.get('chapter_change') or {}
    replaced = change_set.get('shot_ids', []) if change_set.get('kind') in ('split', 'merge') else []
    retained = {key: choices for key, choices in previous.items() if key not in replaced}
    if retained:
        row.shot_corrections = {**row.shot_corrections, task.id: retained}


def _switch_reference(document, model, use, reference):
    """保留绑定 ID 和用户排除，修正时按新形象本场图片核实实际输入。"""
    video = model.type == 'model.video'
    port = 'subject_image' if video else 'image'
    edge = next((item for item in document.edges if item.id == use.binding_id), None)
    if use.active and not reference.image_binding:
        if any(getattr(part, 'binding_id', None) == use.binding_id or
               any(ref.binding_id == use.binding_id for ref in getattr(part, 'references', ()))
               for part in model.prompt.segments):
            raise HTTPException(409, '该片段明确引用了图片，请选择有参考图的形象')
        remove_edges(document, {use.binding_id})
        model.input_bindings = [item for item in model.input_bindings if item.id != use.binding_id]
        use.active = False
    elif reference.image_binding:
        if not edge:
            append_edge(document, GenerationCanvasEdge(id=use.binding_id, source_card=reference.id, source_port='image',
                                                      target_card=model.id, target_port=port))
            model.input_bindings.append(InputBinding(id=use.binding_id, input_port=port, prompt_owned=False,
                source=OutputIdentity(canvas_id=document.id, card_id=reference.id, port_id='image', position=0)))
        else:
            edge.source_card = reference.id
        binding = next(item for item in model.input_bindings if item.id == use.binding_id)
        binding.source.card_id = reference.id
        binding.subject_name = reference.name if video else None
        use.active = True


def apply(document: CanvasDocument, task, overrides):
    """只在指定镜头内换接参与对象和制作卡。正文和其他镜头的绑定保持不变。"""
    if not overrides:
        return
    index = document.storyboard
    objects = {item.object_id: item for item in index.objects}
    cards = {card.id: card for card in document.cards}
    args = task.input_snapshot['run_args']
    for design, shot in zip(task.result['review_draft']['shots'], index.shots, strict=True):
        mapping = overrides.get(design['id'])
        if not mapping:
            continue
        for part in [shot, *shot.segments]:
            part.object_ids = [mapping.get(key, key) for key in part.object_ids]
        for binding in cards[shot.card_id].input_bindings:
            if target := mapping.get(binding.source.object_id):
                binding.source.object_id = target
                binding.source.card_id = objects[target].description_card_id
                next(item for item in document.edges if item.id == binding.id).source_card = binding.source.card_id
        for use in shot.reference_uses:
            source = use.object_id
            if source not in mapping:
                continue
            target = use.object_id = mapping[source]
            reference = cards[objects[target].reference_card_id]
            model = cards[use.model_card_id]
            segment = next((part for part in shot.segments if part.model_card_id == model.id), None)
            if not use.active and (source in args.get('excluded_production_references', {}).get(design['id'], [])
                                   or cards[objects[source].reference_card_id].image_binding
                                   or segment and segment.mode in ('first_frame', 'first_last_frames')):
                continue
            _switch_reference(document, model, use, reference)
            if segment and segment.mode in ('subject_reference', 'text_to_video'):
                active = any(item.active and item.model_card_id == model.id for item in shot.reference_uses)
                segment.mode = 'subject_reference' if active else 'text_to_video'
