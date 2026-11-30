"""保存时只校验本次新采用的图片组合，保留已有配置及引用。"""
from app.schemas.generation_canvas import ImageModelCard
from app.services.generation_canvas.capabilities import image_reference_issues, model_capability
from app.services.generation_canvas.compiler import compile_card
from app.services.generation_canvas.current_state import CanvasCurrentState
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.output_resolution import CanvasOutputContext, identity_key


async def validate_image_adoptions(db, canvas, previous_document, context, moved_sources, restored_slots, capabilities):
    """与预检一样解析实际引用，而未发布的图片仍需通过新增用途检查。"""
    previous = CanvasOutputContext(previous_document)
    published = None
    for card in context.cards.values():
        if not isinstance(card, ImageModelCard) or not card.model_id:
            continue
        prior = previous.cards.get(card.id)
        old_sources = {identity_key(binding.source) for binding in prior.input_bindings} if prior else set()
        added = [
            binding for binding in card.input_bindings
            if identity_key(binding.source) not in old_sources
            and not _replaced_result(binding, card.id, old_sources, moved_sources, restored_slots)
        ]
        if not added:
            continue
        if published is None:
            published = await CanvasCurrentState(db, context.document.project_id).current_outputs(canvas, context=previous)
        current_media = compile_card(context.document, card.id, model_outputs=published, context=context).media
        old_media = compile_card(previous_document, card.id, model_outputs=published, context=previous).media if prior else []
        old_media_sources = {identity_key(item.source) for item in old_media}
        new_media = any(identity_key(item.source) not in old_media_sources for item in current_media)
        image_binding = next((binding for binding in added if binding.input_port == 'image'), None)
        if not (new_media or image_binding):
            continue
        if card.model_id not in capabilities:
            capabilities[card.model_id] = await model_capability(db, card.model_id)
        capability = capabilities[card.model_id]
        target = {'card_id': card.id, 'path': ['input_bindings', (image_binding or added[0]).id]}
        if 'image' not in capability.input_ports:
            raise diagnostic('UNSUPPORTED_INPUT', '当前模型不支持采用参考图', target)
        for code, message in image_reference_issues(capability, current_media):
            raise diagnostic(code, message, target)


def _replaced_result(binding, card_id, old_sources, moved_sources, restored_slots):
    """固定或恢复同一成果只迁移已有引用；不作为新增参考限制旧配置。"""
    source = binding.source
    moved = moved_sources.get(source.card_id)
    if moved:
        return (source.canvas_id, moved['card_id'], moved['port_id'], moved['position']) in old_sources
    restored = restored_slots.get((source.card_id, source.port_id, card_id, binding.input_port), ())
    return source.position in restored
