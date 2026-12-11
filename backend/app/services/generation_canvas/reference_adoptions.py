"""保存时核对本次新增的参考采用，保留既有配置及引用。"""
from collections import Counter

from app.schemas.generation_canvas import ImageModelCard, VideoModelCard
from app.services.directing.storyboard_continuity_choices import planned_frame_modes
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
        adopted = {identity_key(binding.source) for binding in card.input_bindings if binding.input_port == 'image'}
        pending = [output for output in context.resolve_outputs(card.id, model_outputs=published)
                   if output.modality == 'image' and output.processing_status and not output.available
                   and identity_key(output.source) in adopted]
        for code, message in image_reference_issues(capability, [*current_media, *pending]):
            raise diagnostic(code, message, target)


_VIDEO_COMBINATION_ERRORS = {
    'UNSUPPORTED_INPUT', 'VIDEO_MODE_UNSUPPORTED', 'VIDEO_REFERENCE_LIMIT_EXCEEDED',
    'UNSUPPORTED_REFERENCE_COMBINATION', 'SUBJECT_LIMIT_EXCEEDED', 'FIRST_FRAME_REQUIRED',
}


def _video_use_key(use):
    return identity_key(use.source), use.input_port, (use.subject_name or '').strip().casefold()


def _added_video_uses(card, prior, moved_sources, restored_slots):
    """Identify actual source/purpose additions even when a client reuses binding IDs."""
    old_uses = [*prior.input_bindings, *prior.design_media_uses] if isinstance(prior, VideoModelCard) else []
    remaining = Counter(_video_use_key(use) for use in old_uses)
    for use in [*card.input_bindings, *card.design_media_uses]:
        key = _video_use_key(use)
        if remaining[key]:
            remaining[key] -= 1
        elif use.input_port != 'text' and not _replaced_result(
            use, card.id, {source for source, port, name in remaining if (port, name) == key[1:]},
            moved_sources, restored_slots,
        ):
            yield use


async def validate_video_adoptions(db, canvas, previous_document, context, moved_sources, restored_slots, capabilities):
    """Check complete adopted combinations without rejecting unfinished prompt syntax."""
    previous = CanvasOutputContext(previous_document)
    planned = planned_frame_modes(context.document.storyboard)
    published = None
    for card in context.cards.values():
        if not isinstance(card, VideoModelCard):
            continue
        added = list(_added_video_uses(card, previous.cards.get(card.id), moved_sources, restored_slots))
        if any(use.input_port == 'base_video' for use in added) and sum(
            binding.input_port == 'base_video' for binding in card.input_bindings
        ) > 1:
            raise diagnostic('BASE_VIDEO_LIMIT', '每次编辑只能采用一段原片', {'card_id': card.id, 'path': ['input_bindings']})
        if not card.model_id or not any(use.input_port != 'base_video' for use in added):
            continue
        if card.model_id not in capabilities:
            capabilities[card.model_id] = await model_capability(db, card.model_id)
        if published is None:
            published = await CanvasCurrentState(db, context.document.project_id).current_outputs(canvas, context=previous)
        capability = capabilities[card.model_id]
        editing = card.video_intent == 'edit'
        if editing and 'base_video' not in capability.input_ports:
            # Still check other uses in the same save, even when the original cannot run yet.
            capability = capability.model_copy(update={'input_ports': [*capability.input_ports, 'base_video']})
        compiled = compile_card(context.document, card.id, model_outputs=published, context=context, capability=capability)
        media = compiled.video_media
        pair = capability.video_modes.get('first_last_frames')
        partial_pair = (planned.get(card.id) == 'first_last_frames' and pair and pair.supported and media
                        and media.frames.first and not (media.frames.last or media.frames.keys or media.subjects))
        for issue in compiled.diagnostics:
            edit_mode = editing and (issue.target.get('path') == ['model_id'] or media and media.base_video)
            if issue.code == 'VIDEO_MODE_UNSUPPORTED' and (partial_pair or edit_mode):
                # An incomplete frame pair or unsupported edit stays editable until precheck.
                continue
            if issue.code in _VIDEO_COMBINATION_ERRORS:
                raise diagnostic(issue.code, issue.message, issue.target)


def _replaced_result(binding, card_id, old_sources, moved_sources, restored_slots):
    """固定或恢复同一成果只迁移已有引用；不作为新增参考限制旧配置。"""
    source = binding.source
    moved = moved_sources.get(source.card_id)
    if moved:
        return (source.canvas_id, moved['card_id'], moved['port_id'], moved['position']) in old_sources
    restored = restored_slots.get((source.card_id, source.port_id, card_id, binding.input_port), ())
    return source.position in restored
