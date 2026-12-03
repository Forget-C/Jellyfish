"""参考映射的就绪条件；草稿校验不阻止自动保存，也不虚构有效输出。"""
from app.schemas.generation_canvas import (
    CanvasDiagnostic, ModelCard, NamedImageReferenceCard, ObjectDescriptionCard, ShotDesignCard,
)


def reference_name_issue(document, card, *, distinguish_characters=False):
    """按类型、去首尾空白的名称及角度判重；不同角度可共享同一对象。"""
    if card.name_binding:
        source = next((item for item in document.cards if item.id == card.name_binding.card_id), None)
        if (not isinstance(source, ObjectDescriptionCard) or source.category != card.type.split('.')[1]
                or not source.object_id or source.object_id != card.name_binding.object_id):
            return 'INVALID_NAME_BINDING', '关联描述对象无效，请重新选择名称'
    name = card.name.strip()
    if not name:
        return 'REFERENCE_NAME_REQUIRED', '请填写参考名称'
    if sum(isinstance(item, NamedImageReferenceCard) and item.type == card.type and item.name.strip() == name
           and (not distinguish_characters or card.type != 'reference.character' or reference_object_id(item) == reference_object_id(card))
           and (item.angle.strip() or '正面') == (card.angle.strip() or '正面') for item in document.cards) > 1:
        return 'DUPLICATE_REFERENCE_NAME', '同类型、同名称、同角度的参考已存在'
    return None


def reference_object_id(card):
    return card.name_binding.object_id if card.name_binding else card.object_id or (card.scene_object_source.object_id if card.scene_object_source else card.id)


def storyboard_reference_warnings(context, card, capability, *, model_outputs):
    """按当前绑定及主图出口提示未采用的空占位，不以提取时的采用标记替代实际选择。"""
    storyboard = context.document.storyboard
    if not storyboard or not isinstance(card, ModelCard) or not capability:
        return []
    port = {'model.image': 'image', 'model.video': 'subject_image'}.get(card.type)
    if capability.modality != card.type.removeprefix('model.') or (port not in capability.input_ports and card.type != 'model.video'):
        return []
    bindings = {binding.id for binding in card.input_bindings}
    adopted = {
        reference_object_id(source)
        for binding in card.input_bindings
        if binding.input_port == port and binding.source.port_id == 'image'
        and isinstance(source := context.cards.get(binding.source.card_id), NamedImageReferenceCard)
    }
    defaults = {row.object_id: row.reference_card_id for row in storyboard.objects}
    warnings = {}
    for shot in storyboard.shots:
        design = context.cards.get(shot.card_id)
        if card.id not in shot.model_card_ids or not isinstance(design, ShotDesignCard) or design.shot_id != shot.shot_id:
            continue
        for use in shot.reference_uses:
            if (use.model_card_id != card.id or use.binding_id in bindings
                    or use.object_id not in shot.object_ids or use.object_id in adopted):
                continue
            reference = context.cards.get(shot.reference_overrides.get(use.object_id, defaults.get(use.object_id)))
            if (card.type == 'model.video' and port not in capability.input_ports and isinstance(reference, NamedImageReferenceCard)
                    and reference_object_id(reference) == use.object_id):
                warnings[reference.id] = CanvasDiagnostic(code='SUBJECT_IMAGE_UNSUPPORTED',
                    message=f'{reference.name}参考图本次跳过（模型未启用主体图片）', severity='warning',
                    target={'card_id': card.id, 'path': ['model_id']}, blocks=[])
            elif (isinstance(reference, NamedImageReferenceCard) and not reference.image_binding
                    and reference_object_id(reference) == use.object_id and not reference_name_issue(context.document, reference)
                    and not any(output.source.port_id == 'image' and output.source.position == 0 and output.available
                                for output in context.published_outputs(reference.id, model_outputs=model_outputs))):
                warnings[reference.id] = CanvasDiagnostic(
                    code='CREATIVE_REFERENCE_IMAGE_MISSING', message=f'{reference.name} 尚未选择创作参考图，可确认不携带该图片继续',
                    severity='warning', target={'card_id': reference.id, 'path': []}, blocks=[])
    return list(warnings.values())
