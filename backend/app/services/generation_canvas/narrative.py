"""叙事设计只发布本卡内容；故事对象引用与全文输出分开。"""
from app.core.contracts.generation_canvas import (
    DesignField, DesignTextPayload, DesignScope,
    ShotDesignFields, NarrativeReferencePayload,
    NarrativeDesignRelation, ObjectReferencePayload, OutputIdentity,
)
from app.schemas.generation_canvas import ShotDesignCard, CanvasResolvedOutput
from app.services.generation_canvas.formatting import design_field_line
from app.services.generation_canvas.errors import diagnostic



FIELD_LABELS = {'narrative_role': '叙事作用', 'visible_result': '可见结果', 'sound': '声音', 'estimated_duration': '预计时长'}
RELATION_LABELS = {'participant': '参与对象'}


def direct_relations(card, adopted_inputs):
    """只记录明确采用的直接身份和用途，不读取祖先设计。"""
    return [NarrativeDesignRelation(input_port=binding.input_port, reference=item.payload)
            for binding in card.input_bindings for item in adopted_inputs
            if item.source == binding.source and item.available and isinstance(item.payload, ObjectReferencePayload)]


def relation_lines(relations):
    """名称用于展示；稳定身份不从名称推断。"""
    return [f'{RELATION_LABELS.get(row.input_port, row.input_port)}：{row.reference.name}（{row.reference.object_id if isinstance(row.reference, ObjectReferencePayload) else row.reference.reference_id}）'
            for row in relations]


def publish_narrative(canvas_id, card, adopted_inputs):
    """镜头身份出口不携带正文。"""
    field_type = ShotDesignFields
    fields = field_type(**{key: getattr(card, key) for key in field_type.model_fields})
    relations = direct_relations(card, adopted_inputs)
    lines = ['名称：' + card.name] if card.name.strip() else []
    lines.extend(relation_lines(relations))
    lines.extend(design_field_line(FIELD_LABELS[key], field)
                 for key in field_type.model_fields if isinstance((field := getattr(fields, key)), DesignField) and field.state not in ('empty', 'not_applicable') and (field.text or field.state == 'absent'))
    if card.source_locator:
        lines.append('来源：' + card.source_locator)
    outputs = []
    if lines:
        outputs.append(CanvasResolvedOutput(source=OutputIdentity(canvas_id=canvas_id, card_id=card.id, port_id='text', position=0), modality='text',
            payload=DesignTextPayload(design_type=card.type, text='\n'.join(lines), fields=fields, scope=DesignScope(),
                objects=[row.reference for row in relations if isinstance(row.reference, ObjectReferencePayload)],
                narrative_relations=relations, source_locator=card.source_locator)))
    category = card.type.removeprefix('direction.')
    identifier = getattr(card, category + '_id', None)
    if identifier and card.name.strip():
        outputs.append(CanvasResolvedOutput(source=OutputIdentity(canvas_id=canvas_id, card_id=card.id, port_id=category, position=0, object_id=identifier), modality='text',
            payload=NarrativeReferencePayload(category=category, reference_id=identifier, name=card.name.strip())))
    return outputs


def narrative_binding_allowed(port, payload):
    """按接收用途限制对象类别，避免把名称或设计全文当身份。"""
    if isinstance(payload, ObjectReferencePayload):
        return port == 'participant' and payload.category in ('character', 'prop', 'costume')
    return False


def _validate_external_sources(shot, cards):
    """现有内容卡负责文件权限与保护，只有显式指定才计为该位置的成果。"""
    for plan in (shot, *shot.alternatives):
        for position in plan.production_positions:
            allowed = set()
            if position.purpose in ('start_frame', 'end_frame', 'key_frame', 'image', 'external', 'live_action'):
                allowed.add('content.image')
            if position.purpose in ('video', 'segment', 'external', 'live_action'):
                allowed.add('content.video')
            if position.purpose in ('audio', 'external'):
                allowed.add('content.audio')
            if position.selection and f'content.{position.selection.modality}' not in allowed:
                raise diagnostic('INVALID_SHOT_SELECTION', '选片类型与制作用途不符',
                                 {'card_id': shot.id, 'path': ['production_positions', position.position_id, 'selection']})
            files = set()
            for source in position.external_sources:
                card = cards.get(source.card_id)
                if (not card or card.type not in allowed or card.uploading
                        or card.file_id != source.file_id or source.file_id in files):
                    raise diagnostic('INVALID_EXTERNAL_SOURCE', '请解除重复、失效或用途不符的外部成果',
                                     {'card_id': shot.id, 'path': ['production_positions', position.position_id]})
                files.add(source.file_id)


def validate_shot_productions(document):
    """制作关系独立于输入连线，同一生成卡仅有一个镜头和用途。"""
    cards = {card.id: card for card in document.cards}
    roles = {'model.image': {'image', 'start_frame', 'end_frame', 'alternative'},
             'model.video': {'segment', 'alternative'}, 'model.text': {'text'}}
    assigned = set()
    for shot in document.cards:
        if shot.type != 'direction.shot':
            continue
        _validate_external_sources(shot, cards)
        for index, production in enumerate(shot.productions):
            target = {'card_id': shot.id, 'path': ['productions', index]}
            if production.role not in roles.get(getattr(cards.get(production.model_card_id), 'type', None), ()):
                raise diagnostic('INVALID_SHOT_PRODUCTION', '请选择与制作用途匹配的生成卡', target)
            if production.model_card_id in assigned:
                raise diagnostic('DUPLICATE_SHOT_PRODUCTION', '该生成卡已归属镜头，请先解除原有归属', target)
            assigned.add(production.model_card_id)


def validate_narrative_relations(document, published, previous, *, context=None):
    """稳定身份及直接关系校验；所有候选仍由统一 DAG 检查。"""
    from app.services.generation_canvas.design_bindings import inspect_design_bindings
    validate_shot_productions(document)
    identities = set()
    for card in document.cards:
        if not isinstance(card, ShotDesignCard):
            continue
        category = card.type.removeprefix('direction.')
        field = category + '_id'
        value = getattr(card, field, None)
        old = next((item.get(field) for item in previous.get('cards', []) if item['id'] == card.id), None)
        target = {'card_id': card.id, 'path': [field]}
        if old and old != value:
            raise diagnostic('IMMUTABLE_NARRATIVE_IDENTITY', '已建立故事对象身份不可修改', target)
        if value:
            if (category, value) in identities:
                raise diagnostic('DUPLICATE_NARRATIVE_IDENTITY', '独立故事对象身份必须唯一', target)
            identities.add((category, value))
        for check in inspect_design_bindings(document, card, card.input_bindings, published, context=context):
            binding, item = check.binding, check.output
            if not check.binding_valid or not item:
                raise diagnostic('INVALID_NARRATIVE_BINDING', '请选择直接候选中的明确关系', {'card_id': card.id, 'path': ['input_bindings', binding.id]})
            if not narrative_binding_allowed(binding.input_port, item.payload):
                raise diagnostic('INVALID_NARRATIVE_CATEGORY', '对象类别不适用于此叙事关系', {'card_id': card.id, 'path': ['input_bindings', binding.id]})
