"""由真实卡类端点构建静态目录，并供候选图与客户端共享兼容规则。"""
from typing import get_args
from app.core.contracts.canvas_catalog import CanvasCatalog, CanvasCardTypeDefinition, CanvasInputPortDefinition, CanvasOutputPortDefinition, CanvasDesignFieldDefinition
from app.core.contracts.generation_canvas import DesignField, ReferenceDesignField
from app.schemas.generation_canvas import CanvasDocument, ImageContentCard, VideoContentCard, AudioContentCard, NamedImageReferenceCard, ImageModelCard, VideoModelCard
from app.services.generation_canvas import narrative, guidance

CARD_TITLES = {'processor.pick_frame': '选帧为图片', 'processor.audio_track': '提取音轨', 'processor.first_frame': '提取首帧', 'processor.last_frame': '提取尾帧', 'review.check': '检查卡', 'direction.criterion': '验收要求卡', 'direction.shot': '镜头设计卡', 'reference.character': '角色参考卡', 'reference.place': '场所参考卡', 'reference.prop': '道具参考卡', 'reference.costume': '服装参考卡', 'content.character': '人物描述卡', 'content.prop': '道具描述卡', 'content.costume': '服装描述卡', 'content.place': '场所描述卡', 'content.text': '文本内容卡', 'content.basis': '原文／创作依据卡', 'content.image': '图片内容卡', 'content.video': '视频内容卡', 'content.audio': '音频内容卡', 'model.text': '文本生成卡', 'model.image': '图片生成卡', 'model.video': '视频生成卡'}

PORT_LABELS = {'check_basis': '生成检查依据', 'criterion': '验收要求', 'shot': '镜头对象', 'participant': '参与对象', 'acceptance_basis': '验收依据', 'name': '名称关联', 'image_source': '图片来源', 'object': '对象引用', 'text': '文本', 'image': '参考图片', 'video': '视频', 'audio': '音频', 'first_frame': '首帧', 'last_frame': '尾帧', 'reference_image': '普通参考图片', 'key_frame': '关键帧', 'subject_image': '主体图片', 'reference_video': '特征参考视频', 'base_video': '待编辑原片', 'subject_video': '主体视频'}

VALUE_KINDS = {'check_basis': 'check_basis', 'criterion': 'criterion', 'shot': 'shot', 'participant': 'object_reference', 'acceptance_basis': 'criterion', 'name': 'object_reference', 'image_source': 'image', 'object': 'object_reference', 'text': 'text', 'image': 'image', 'video': 'video', 'audio': 'audio', 'first_frame': 'image', 'last_frame': 'image', 'reference_image': 'image', 'key_frame': 'image', 'subject_image': 'image', 'reference_video': 'video', 'base_video': 'video', 'subject_video': 'video'}

CATEGORIES = {'检查': ('review.check',), '叙事与镜头': ('direction.shot',), '连续性与约束': ('direction.criterion',)}


def input_definition(card_type, port):
    """同一声明用于保存图校验与前端候选提示，不借用模态表达业务身份。"""
    from app.services.generation_canvas.connection_policy import single_source_port
    accepts = [VALUE_KINDS[port]]
    relation = 'generation_input' if port in ('text', 'image', 'first_frame', 'last_frame', 'reference_image', 'key_frame', 'subject_image', 'subject_video', 'reference_video', 'base_video') else 'material_association' if port == 'image_source' else 'business_reference'
    if port == 'check_basis':
        relation = 'observation'
    return CanvasInputPortDefinition(id=port, label='所属镜头' if port == 'shot' else PORT_LABELS[port], relation=relation, accepts=accepts, max_sources=1 if single_source_port(card_type, port) else None)


def ports_compatible(source_port, receiver_type, target_port, source_type=None):
    """只判断声明的值种类；具体对象类别和实际采用仍由接收业务校验。"""
    if source_type == 'direction.criterion' and receiver_type.startswith('direction.') and source_port == 'text':
        return False
    return VALUE_KINDS[source_port] in input_definition(receiver_type, target_port).accepts


def design_fields(card_model):
    """目录声明具体卡片可定位的设计字段，不将它们变为独立采用项。"""
    labels = narrative.FIELD_LABELS | guidance.FIELD_LABELS
    names = [name for name, field in card_model.model_fields.items() if field.annotation is ReferenceDesignField]
    owner = card_model
    definitions = []
    for name in names:
        value = owner.model_fields[name].get_default(call_default_factory=True)
        default = DesignField(**{key: getattr(value, key) for key in DesignField.model_fields})
        definitions.append(CanvasDesignFieldDefinition(id=name, label=labels[name], default_value=default))
    return definitions


def canvas_card_models():
    """Map the persisted card type IDs to the actual card schemas."""
    return {
        card_type: card_model
        for card_model in get_args(get_args(CanvasDocument.model_fields['cards'].annotation)[0])
        for card_type in get_args(card_model.model_fields['type'].annotation)
    }


def canvas_catalog(*, kind=None):  # pylint: disable=unused-argument
    """三类画布仅公开当前允许写入的卡片。"""
    cards = []
    for card_type, card_model in canvas_card_models().items():
        category = next((name for name, types in CATEGORIES.items() if card_type in types), None)
        group = '媒体处理' if card_type.startswith('processor.') else '导演工具箱' if category else '模型生成' if card_type.startswith('model.') else '基础内容'
        modality = card_model.output_ports[0] if card_type.startswith('processor.') else 'image' if issubclass(card_model, (ImageContentCard, NamedImageReferenceCard, ImageModelCard)) else 'video' if issubclass(card_model, (VideoContentCard, VideoModelCard)) else 'audio' if issubclass(card_model, AudioContentCard) else 'text'
        cards.append(CanvasCardTypeDefinition(type=card_type, title=CARD_TITLES[card_type], group=group, category=category, modality=modality,
            inputs=[input_definition(card_type, port) for port in card_model.input_ports],
            outputs=[CanvasOutputPortDefinition(id=port, label=PORT_LABELS[port], value_kind=VALUE_KINDS[port], adoption='observation' if port == 'check_basis' else 'whole_card' if category and port == 'text' else 'object' if VALUE_KINDS[port] not in ('text', 'image', 'video', 'audio') else 'item') for port in card_model.output_ports],
            fields=design_fields(card_model), entries=[]))
    from app.services.generation_canvas.connection_policy import connection_policies
    return CanvasCatalog(cards=cards, connection_policies=connection_policies(cards))
