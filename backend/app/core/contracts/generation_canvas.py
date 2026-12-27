"""跨层画布输入输出值契约，不包含运行编排或存储行为。"""
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_serializer, model_validator


class StoryboardBoundaryState(BaseModel):
    """Planned state at one side of a cut, grounded separately from adopted media."""

    model_config = ConfigDict(extra='forbid')
    position: str = Field(min_length=1, max_length=500)
    facing: str = Field(min_length=1, max_length=500)
    held_objects: str = Field(min_length=1, max_length=500)
    motion: str = Field(min_length=1, max_length=500)
    sound: str = Field(min_length=1, max_length=500)


class OutputIdentity(BaseModel):
    """稳定输出位置不等于历史产物 ID；不得按文件合并来源。"""
    model_config = ConfigDict(extra='forbid')
    canvas_id: str
    card_id: str
    port_id: str
    position: int = Field(ge=0)
    object_id: str | None = None

    @model_serializer(mode='wrap')
    def serialize_identity(self, handler):
        """旧输出身份不写空选择器，保持原始引用、结果依据与哈希语义。"""
        value = handler(self)
        if self.object_id is None:
            value.pop('object_id', None)
        return value



class TextOutputPayload(BaseModel):
    """已声明的正文出口，不包含来源卡的其他字段。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['text'] = 'text'
    text: str


class BasisTextOutputPayload(BaseModel):
    """创作依据直接输出正文与只读来源定位，定位信息不是模型指令。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['basis'] = Field(default='basis', json_schema_extra={'enum': ['basis']})
    text: str
    source_locator: str
    selection_start: int | None = None
    selection_end: int | None = None


class MediaOutputPayload(BaseModel):
    """明确媒体引用，禁止由正文或名称猜测内容。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['image', 'video', 'audio']
    file_id: str



class InputBinding(BaseModel):
    """接收端明确采用的唯一来源记录，提示词通过身份引用它。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1)
    source: OutputIdentity
    input_port: str
    subject_name: str | None = None
    # 编辑来源不参与生成依据；正文独占的采用可随最后一处引用删除，独立采用仍保留。
    prompt_owned: bool | None = Field(default=None, exclude_if=lambda value: value is None)


class DesignMediaUse(BaseModel):
    """视频接收端对设计实际携带素材的用途；不创建候选或采用关系。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1)
    source: OutputIdentity
    input_port: Literal['first_frame', 'last_frame', 'key_frame', 'subject_image', 'subject_video']
    subject_name: str | None = None


class ObjectReferencePayload(BaseModel):
    """关系出口只携带对象身份，不传递描述、媒体或祖先内容。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['object_reference'] = 'object_reference'
    object_id: str
    name: str
    category: Literal['character', 'prop', 'costume', 'place']


class DescriptionTextPayload(BaseModel):
    """描述出口保留本卡对象与来源信息；模型只展开正文。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['description'] = 'description'
    object_id: str | None
    name: str
    category: Literal['character', 'prop', 'costume', 'place']
    text: str
    source_locator: str


class NamedImageObject(BaseModel):
    """名称、身份与图内定位；绝不携带描述或穿着动作。"""
    model_config = ConfigDict(extra='forbid')
    object_id: str = Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')
    name: str = Field(default='', max_length=255)
    category: Literal['character', 'prop', 'costume', 'place']
    position: str = ''


class ReferenceImageBinding(BaseModel):
    """固定具体文件。绑定来源使用图片内容卡；明确解除来源后仍可保留固定文件。"""
    model_config = ConfigDict(extra='forbid')
    file_id: str = Field(min_length=1, max_length=36)
    source: OutputIdentity | None = None
    result_set_id: str | None = None


class NamedImagePayload(BaseModel):
    """图片出口自含默认名称映射，无需接收端读取祖先。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['named_image'] = 'named_image'
    name: str = ''
    file_id: str
    objects: list[NamedImageObject] = Field(default_factory=list)
    angle: str


class CanvasSourceMapping(BaseModel):
    """本地代号对应的直接来源和实际媒体序号。"""
    model_config = ConfigDict(extra='forbid')
    token: str
    source: OutputIdentity
    media_position: int | None


class NamedImageMapping(NamedImageObject):
    """编译预览中可核对的对象到实际提交图片映射。"""
    media_position: int = Field(ge=1)
    angle: str
    input_port: str | None = None
    subject_name: str | None = None
    purpose_position: int | None = Field(default=None, ge=1)

    @model_serializer(mode='wrap')
    def serialize_mapping(self, handler):
        """图片旧映射不增加空字段，视频映射保留明确用途及用户分组。"""
        value = handler(self)
        for field in ('input_port', 'subject_name', 'purpose_position'):
            if getattr(self, field) is None:
                value.pop(field, None)
        return value


CanvasStoryboardMode = Literal['complete', 'faithful']


class DesignField(BaseModel):
    """字段来源显式区分用户设定与提取；unknown 保持历史语义及快照格式。"""
    model_config = ConfigDict(extra='forbid')
    text: str = ''
    state: Literal['empty', 'not_applicable', 'absent', 'undecided', 'proposal', 'fact'] = 'empty'
    purpose: Literal['background', 'design', 'constraint'] = 'design'
    source_locator: str = ''
    authorship: Literal['unknown', 'user', 'model'] = Field(default='unknown', exclude_if=lambda value: value == 'unknown',
        description='user 为用户明确设定，model 为模型提取，unknown 保留未标记历史数据。')
    metadata_fields: list[Literal['state', 'purpose', 'source_locator']] | None = Field(default=None, exclude_if=lambda value: value is None,
        description='模型实际返回的元信息项；保存后保持缺项，不将契约默认值视为提取结果。')

    extraction_context: Literal['storyboard'] | None = Field(default=None, exclude_if=lambda value: value is None)
    extraction_reason: str | None = Field(default=None, exclude_if=lambda value: value is None)

    @model_validator(mode='after')
    def normalize_user_setting(self):
        """用户设定按实际内容生效，不继承提取的停用状态或原文定位。"""
        if self.extraction_context:
            return self
        if self.authorship == 'model' and self.metadata_fields is None:
            self.metadata_fields = [key for key in ('state', 'purpose', 'source_locator') if key in self.model_fields_set]
        elif self.authorship == 'user':
            self.metadata_fields = None
            document = getattr(self, 'document', None)
            populated = any(part.kind == 'reference' or part.text.strip() for part in document.segments) if document is not None else bool(self.text.strip())
            self.state = 'fact' if populated or getattr(self, 'size', None) else 'empty'
            self.purpose = 'design'
            self.source_locator = ''
        return self


class DesignFieldText(BaseModel):
    """Literal field text, never parsed again after reference expansion."""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1)
    kind: Literal['text'] = Field(json_schema_extra={'enum': ['text']})
    text: str = ''
    literal: bool = Field(default=False, exclude_if=lambda value: not value, description='Preserved authored text is not implicitly converted to source references.')


class DesignFieldReference(BaseModel):
    """A field owns its stable source, independently of model adoption bindings."""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1)
    kind: Literal['reference'] = Field(json_schema_extra={'enum': ['reference']})
    source: OutputIdentity


class DesignFieldDocument(BaseModel):
    """Editor-independent field segments with unique diagnostic identities."""
    model_config = ConfigDict(extra='forbid')
    segments: list[DesignFieldText | DesignFieldReference] = Field(default_factory=list)

    @model_validator(mode='after')
    def validate_identities(self):
        """Repeated fragment identities cannot locate a reference unambiguously."""
        if len({segment.id for segment in self.segments}) != len(self.segments):
            raise ValueError('设计参数片段身份必须唯一')
        return self


class ReferenceDesignField(DesignField):
    """Design parameters with explicit, field-owned source references."""
    document: DesignFieldDocument | None = Field(default=None, exclude_if=lambda value: value is None)


class DesignMediaReference(BaseModel):
    """Actual active field media, with stable provenance and resolved availability."""
    model_config = ConfigDict(extra='forbid')
    source: OutputIdentity
    field_id: str
    modality: Literal['image', 'video', 'audio']
    token: str
    file_id: str | None = None
    result_set_id: str | None = None
    available: bool
    basis_current: bool = True
    payload: MediaOutputPayload | NamedImagePayload | None = None


class DesignMediaOrigin(BaseModel):
    """One actual media source can be required by several adopted design fields."""
    model_config = ConfigDict(extra='forbid')
    source: OutputIdentity
    field_id: str


class DesignReferenceIssue(BaseModel):
    """An active field problem follows adopted design output to model diagnostics."""
    model_config = ConfigDict(extra='forbid')
    source: OutputIdentity | None = None
    field_id: str
    reference_id: str
    code: str
    message: str


class DesignScope(BaseModel):
    """创作者声明的范围与制作阶段，不自动推断镜头适用性。"""
    model_config = ConfigDict(extra='forbid')
    description: str = ''
    phase: str | None = None
    condition: str = ''


def move_shot_scope(card: dict) -> dict:
    """将旧镜头范围转成可编辑的可见结果，保留引用位置及来源。"""
    if 'scope' not in card:
        return card
    updated = card.copy()
    scope = DesignScope.model_validate(updated.pop('scope'))
    lines = [f'{label}：{value.strip()}' for label, value in (
        ('适用范围', scope.description), ('制作阶段', scope.phase), ('适用条件', scope.condition)
    ) if value and value.strip()]
    if not lines:
        return updated
    field = ReferenceDesignField.model_validate(card.get('visible_result', {})).model_copy(deep=True)
    suffix = '\n'.join(lines)
    if field.document is not None:
        segments = field.document.segments
        existing = {part.id for part in segments}
        key = 'shot-scope'
        while key in existing:
            key += '-1'
        segments.append(DesignFieldText(kind='text', id=key, text=('\n' if segments else '') + suffix, literal=True))
    field.text = '\n'.join(filter(None, (field.text, suffix)))
    if field.state in ('empty', 'not_applicable', 'absent'):
        field.state = 'fact'
    updated['visible_result'] = field.model_dump(mode='json')
    return updated


class CriterionReferencePayload(BaseModel):
    """验收依据只提供稳定要求身份与名称，不包含标准正文或示例。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['criterion_reference'] = Field(default='criterion_reference', json_schema_extra={'enum': ['criterion_reference']})
    criterion_id: str
    name: str


class ShotDesignFields(BaseModel):
    """本卡强类型完整叙事字段，保留显式状态。"""
    model_config = ConfigDict(extra='forbid')
    narrative_role: ReferenceDesignField
    visible_result: ReferenceDesignField
    sound: ReferenceDesignField = Field(default_factory=ReferenceDesignField, exclude_if=lambda value: value == ReferenceDesignField())
    estimated_duration: ReferenceDesignField


class NarrativeReferencePayload(BaseModel):
    """稳定镜头身份；不携带关联正文或媒体。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['narrative_reference'] = Field(default='narrative_reference', json_schema_extra={'enum': ['narrative_reference']})
    category: Literal['shot']
    reference_id: str
    name: str


class NarrativeDesignRelation(BaseModel):
    """直接采用的用途与必要身份，保留多个不同用途。"""
    model_config = ConfigDict(extra='forbid')
    input_port: Literal['participant']
    reference: ObjectReferencePayload


class DesignTextPayload(BaseModel):
    """本卡完整设计及直接采用的必要对象，不包含祖先正文或示例媒体。"""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['design'] = Field(default='design', json_schema_extra={'enum': ['design']})
    design_type: Literal['direction.shot']
    material_references: list[DesignMediaReference] = Field(default_factory=list, exclude_if=lambda value: not value)
    reference_issues: list[DesignReferenceIssue] = Field(default_factory=list, exclude_if=lambda value: not value)
    adoption: Literal['whole_card'] = Field(default='whole_card', json_schema_extra={'enum': ['whole_card']})
    text: str
    fields: ShotDesignFields
    scope: DesignScope
    objects: list[ObjectReferencePayload] = Field(default_factory=list)
    narrative_relations: list[NarrativeDesignRelation] = Field(default_factory=list, exclude_if=lambda value: not value)
    source_locator: str = ''
