"""首个画布消费者使用的轻量类型契约，不包含布局或运行状态。"""
from app.core.contracts.directing.common import Role, Text
from app.core.contracts.directing.scene_objects import ProductionMapping
from app.core.contracts.generation_canvas import CanvasStoryboardMode, StoryboardBoundaryState, ReferenceDesignField, move_shot_scope
from datetime import datetime
from typing import Annotated, Any, ClassVar, Literal
from pydantic import AfterValidator, PrivateAttr, BaseModel, ConfigDict, Field, field_serializer, field_validator, model_validator
from app.core.contracts.directing.storyboard_prompt import GeneratedVideoPrompt
from app.core.contracts.directing.storyboard_interaction import SceneContinuity
from app.schemas.common import ApiResponse
from app.schemas.studio.production_objects import FixedLookPhoto
from app.schemas.studio.shooting_plans import AlternativeBridge, FollowStillBridge, OutputBridge, PendingBridge
from app.schemas.studio.shooting_plans import ContinuityNote, PlanCarry, PlanRequirements, PlanShot, ShotDesign, ShotTiming, StillPosition, VideoPosition
from app.schemas.structured_script import ScriptHeader
from app.schemas.studio.production_position import ShotProductionPosition
from app.schemas.source_explanations import SourceIdentity, SourceClassification
from app.core.contracts.media import VideoMediaInput
from app.core.contracts.model_capabilities import (
    EffectiveModelCapabilities, ImageOperationMode, VideoModeDeclaration, VideoModeDefaultOutput, VideoOperationMode,
)
from app.core.contracts.video_generation import AudioCapability
from app.models.llm import ModelCategoryKey
from app.core.contracts.generation_canvas import DesignFieldDocument, DesignMediaUse, DesignMediaOrigin, BasisTextOutputPayload, OutputIdentity, InputBinding, TextOutputPayload, MediaOutputPayload, ObjectReferencePayload, DescriptionTextPayload, ReferenceImageBinding, NamedImagePayload, CanvasSourceMapping, NamedImageMapping, DesignScope, CriterionReferencePayload, DesignTextPayload, NarrativeReferencePayload


class CardDefinition(BaseModel):
    """卡片的稳定身份与类型版本；具体类型声明自己的端口及内容。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')
    type_version: Literal[1] = 1
    input_ports: ClassVar[tuple[str, ...]] = ()
    output_ports: ClassVar[tuple[str, ...]] = ()


class CanvasContentOrigin(BaseModel):
    """独立内容固定的历史来源；未完成标记不能因后续编辑或运行而消失。"""
    model_config = ConfigDict(extra='forbid')
    canvas_id: str
    run_id: str
    node_id: str
    position: int = Field(ge=0)
    incomplete: bool


class TextContentCard(CardDefinition):
    """一张卡一份文本，空字符串可以保存但没有可用输出。"""
    type: Literal['content.text'] = 'content.text'
    text: str = ''
    origin: CanvasContentOrigin | None = Field(default=None, exclude_if=lambda value: value is None)
    output_ports: ClassVar[tuple[str, ...]] = ('text', 'check_basis')


class CreativeBasisCard(CardDefinition):
    """独立创作依据保留来源定位，不绑定章节或持续输入。"""
    type: Literal['content.basis'] = 'content.basis'
    text: str = ''
    source_locator: str = ''
    selection_start: int | None = Field(default=None, ge=0)
    selection_end: int | None = Field(default=None, ge=0)
    output_ports: ClassVar[tuple[str, ...]] = ('text',)


class ObjectDescriptionCard(CardDefinition):
    """画布内独立描述对象；未完成名称或身份可以保存但不发布引用。"""
    object_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')
    name: str = Field(default='', max_length=255)
    category: Literal['character', 'prop', 'costume', 'place'] = 'character'
    text: str = ''
    source_locator: str = ''
    output_ports: ClassVar[tuple[str, ...]] = ('text', 'object')


class CharacterDescriptionCard(ObjectDescriptionCard):
    """人物描述的类别由卡片类型固定。"""
    type: Literal['content.character'] = 'content.character'
    category: Literal['character'] = 'character'


class PropDescriptionCard(ObjectDescriptionCard):
    """道具描述与人物、服装独立命名。"""
    type: Literal['content.prop'] = 'content.prop'
    category: Literal['prop'] = 'prop'


class CostumeDescriptionCard(ObjectDescriptionCard):
    """服装描述的类别由卡片类型固定。"""
    type: Literal['content.costume'] = 'content.costume'
    category: Literal['costume'] = 'costume'


class PlaceDescriptionCard(ObjectDescriptionCard):
    """场所描述不创建旧场次的 Scene 资产。"""
    type: Literal['content.place'] = 'content.place'
    category: Literal['place'] = 'place'




class PromptText(BaseModel):
    """普通正文保留字面内容，不因候选重排而改写。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1)
    kind: Literal['text'] = Field(json_schema_extra={'enum': ['text']})
    text: str = ''


class PromptReference(BaseModel):
    """引用按稳定片段身份定位，显示代号由接收端计算。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1)
    kind: Literal['reference'] = Field(json_schema_extra={'enum': ['reference']})
    binding_id: str = Field(min_length=1)
    source: OutputIdentity | None = Field(default=None, exclude=True)


class MissingPromptRequirement(BaseModel):
    """升级时无法解析的旧要求，只保留原位置与身份，修复前阻止生成。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1)
    kind: Literal['missing_requirement'] = Field(json_schema_extra={'enum': ['missing_requirement']})
    card_id: str = Field(min_length=1, max_length=64)
    requirement_id: str = Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')


class PromptInstruction(BaseModel):
    """本地显式系统指令；视频用途的具体映射由视频编译器消费。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1)
    kind: Literal['instruction'] = Field(json_schema_extra={'enum': ['instruction']})
    command: str
    parameters: dict[str, Any] = Field(default_factory=dict)
    references: list[PromptReference] = Field(default_factory=list)


class PromptDocument(BaseModel):
    """编辑器无关的原文、稳定引用与指令；不存正文偏移。"""
    model_config = ConfigDict(extra='forbid')
    segments: list[PromptText | PromptReference | PromptInstruction | MissingPromptRequirement] = Field(default_factory=list)

    @model_validator(mode='after')
    def validate_segment_identities(self):
        """片段和指令内引用共享定位命名空间，避免诊断指向多处。"""
        identities = []
        for segment in self.segments:
            identities.append(segment.id)
            if isinstance(segment, PromptInstruction):
                identities.extend(reference.id for reference in segment.references)
        if len(identities) != len(set(identities)):
            raise ValueError('提示词片段身份必须唯一')
        return self


class CanvasDetachedResult(BaseModel):
    """固定过的结果批次与独立内容身份；同位置的新批次仍可展示。"""
    model_config = ConfigDict(extra='forbid')
    position: Annotated[int, Field(ge=0, strict=True)]
    result_set_id: str = Field(min_length=1, max_length=64)
    content_card_id: str = Field(min_length=1, max_length=64)


class AcceptanceRequirement(BaseModel):
    """条目身份由所属卡和 id 共同确定，独立于排列和内容。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')
    content: str = Field(max_length=16000)
    document: DesignFieldDocument | None = Field(default=None, exclude_if=lambda value: value is None)
    importance: Literal['required', 'advisory'] = 'required'
    scope: str = Field(default='', max_length=1000)
    stage: Literal['pre', 'post', 'both'] = 'both'
    source: str = Field(default='', max_length=1000)
    enabled: bool = True


def _unique_requirements(items: list[AcceptanceRequirement]):
    if len({item.id for item in items}) != len(items):
        raise ValueError('同卡验收要求身份必须唯一')
    return items


AcceptanceRequirements = Annotated[list[AcceptanceRequirement], AfterValidator(_unique_requirements)]


class PromptBasis(BaseModel):
    """单份提示词实际采用的创作依据，不是生成绑定。"""
    model_config = ConfigDict(extra='forbid')
    card_id: str = Field(min_length=1, max_length=64)
    fingerprint: str = Field(pattern=r'^[0-9a-f]{64}$')


class ModelCard(CardDefinition):
    """模型切换只替换模型身份；未完成配置也可持久保存。"""
    prompt_basis: list[PromptBasis] = Field(default_factory=list, exclude_if=lambda value: not value)
    model_id: str | None = None
    show_result_cards: bool = Field(default=False, exclude_if=lambda value: not value, description='在画布展开正式结果，仅控制显示')
    detached_results: list[CanvasDetachedResult] = Field(default_factory=list, exclude_if=lambda value: not value)
    prompt: PromptDocument = Field(default_factory=PromptDocument)
    input_bindings: list[InputBinding] = Field(default_factory=list)

    @model_validator(mode='after')
    def resolve_prompt_bindings(self):
        """验证稳定绑定，并为编译器取得同一份来源。"""
        positions = [result.position for result in self.detached_results]
        if len(positions) != len(set(positions)):
            raise ValueError('同一输出位置只能保留最后一次固定记录')
        if any(binding.input_port == 'acceptance_basis' for binding in self.input_bindings):
            raise ValueError('生成卡验收关联只使用验收连线，不能作为模型输入绑定')
        bindings = {binding.id: binding for binding in self.input_bindings}
        if len(bindings) != len(self.input_bindings):
            raise ValueError('输入绑定身份必须唯一')
        # after 校验器收到的是 PromptDocument；Pylint 误将默认工厂推断为 FieldInfo。
        for segment in self.prompt.segments:  # pylint: disable=no-member
            refs = [segment] if isinstance(segment, PromptReference) else segment.references if isinstance(segment, PromptInstruction) else []
            for ref in refs:
                binding = bindings.get(ref.binding_id)
                if binding is None:
                    raise ValueError('引用的输入绑定不存在')
                if ref.source is not None and ref.source != binding.source:
                    raise ValueError('引用来源与输入绑定不一致')
                ref.source = binding.source
        return self


    @property
    def model_modality(self) -> str:
        """Video generation and editing share the video model category."""
        return self.type.removeprefix('model.')


class TextModelConfig(BaseModel):
    """文本请求使用模型管理中的有效参数；当前 DTO 没有逐卡覆盖参数。"""
    model_config = ConfigDict(extra='forbid')


class ImageModelConfig(BaseModel):
    """与 ImageGenerationOperationInput 对齐，范围问题留给运行诊断。"""
    model_config = ConfigDict(extra='forbid')
    target_ratio: str | None = None
    resolution_profile: str | None = None
    count: int = 1


class VideoModelConfig(BaseModel):
    """视频输出参数按实际参考模式校验，空音轨设置沿用供应商默认值。"""
    model_config = ConfigDict(extra='forbid')
    ratio: str | None = None
    seconds: int | None = None
    resolution: str | None = Field(default=None, exclude_if=lambda value: value is None)
    audio: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    seed: int | None = None


class TextModelCard(ModelCard):
    """纯文本模型，不虚报多模态理解能力。"""
    type: Literal['model.text'] = 'model.text'
    config: TextModelConfig = Field(default_factory=TextModelConfig)
    input_ports: ClassVar[tuple[str, ...]] = ('text', 'reference_video')
    output_ports: ClassVar[tuple[str, ...]] = ('text', 'check_basis')


class ImageModelCard(ModelCard):
    """图片处理卡，参考图片必须被接收端明确使用。"""
    type: Literal['model.image'] = 'model.image'
    config: ImageModelConfig = Field(default_factory=ImageModelConfig)
    input_ports: ClassVar[tuple[str, ...]] = ('text', 'image', 'reference_video')
    output_ports: ClassVar[tuple[str, ...]] = ('image', 'check_basis')


class VideoModelCard(ModelCard):
    """视频处理卡；目标端口固定帧与主体用途。"""
    type: Literal['model.video'] = 'model.video'
    video_intent: Literal['generate', 'edit'] = Field(default='generate', exclude_if=lambda intent: intent == 'generate')
    excluded_subject_card_ids: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    generated_prompt: GeneratedVideoPrompt | None = Field(default=None, exclude_if=lambda value: value is None)
    config: VideoModelConfig = Field(default_factory=VideoModelConfig)
    design_media_uses: list[DesignMediaUse] = Field(default_factory=list)
    input_ports: ClassVar[tuple[str, ...]] = ('text', 'first_frame', 'last_frame', 'key_frame', 'reference_image', 'reference_video', 'base_video', 'subject_image', 'subject_video')
    output_ports: ClassVar[tuple[str, ...]] = ('video', 'check_basis')

    @model_validator(mode='after')
    def validate_video_uses(self):
        """用途身份唯一，视频执行意图随原片采用关系确定。"""
        ids = [use.id for use in self.design_media_uses]
        if len(ids) != len(set(ids)):
            raise ValueError('设计素材用途 id 不得重复')
        self.video_intent = 'edit' if any(binding.input_port == 'base_video' for binding in self.input_bindings) else 'generate'
        return self


class CanvasResultScope(BaseModel):
    """模型候选范围。only 指定位置，except 保留新增位置的候选资格。"""
    model_config = ConfigDict(extra='forbid')
    mode: Literal['only', 'except']
    positions: Annotated[list[Annotated[int, Field(ge=0, strict=True)]], Field(min_length=1)]

    @model_validator(mode='after')
    def normalize_positions(self):
        """位置范围是集合，顺序由接收端连接顺序决定。"""
        if len(self.positions) != len(set(self.positions)):
            raise ValueError('输出位置不能重复')
        self.positions.sort()
        return self


class CanvasResultOrderAnchor(BaseModel):
    """固定内容沿用原模型用途边中这一项的位置。"""
    model_config = ConfigDict(extra='forbid')
    edge_id: str = Field(min_length=1, max_length=64)
    position: Annotated[int, Field(ge=0, strict=True)]


class GenerationCanvasEdge(BaseModel):
    """候选连接只描述来源和用途，不代表实际使用。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1, max_length=64)
    source_card: str
    source_port: str
    target_card: str
    target_port: str
    result_scope: Annotated[CanvasResultScope | None, Field(exclude_if=lambda value: value is None)] = None

    order_anchor: Annotated[CanvasResultOrderAnchor | None, Field(exclude_if=lambda value: value is None)] = None

    def includes_position(self, position: int) -> bool:
        """无范围的既有连线接收该端口全部当前及未来结果。"""
        scope = self.result_scope
        return scope is None or (position in scope.positions) == (scope.mode == 'only')


class GenerationCanvasGroup(BaseModel):
    """编组与只读堆叠组织独立成员，不提供聚合输出。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=255)
    card_ids: list[str] = Field(default_factory=list)
    kind: Literal['group', 'stack'] = 'group'
    collapsed: bool = False


class CanvasImageModeCapability(BaseModel):
    """画布图片操作允许的画幅、档位及其实际提交尺寸。"""
    supported: bool
    resolution_profiles: dict[str, dict[str, str]]
    default_resolution_profile: str
    max_count: int
    max_reference_images: int | None = None


class CanvasModelCapability(BaseModel):
    """当前适配器真正接入的模态、用途、组合、数量及参数范围。"""
    model_id: str
    modality: Literal['text', 'image', 'video']
    input_ports: list[str]
    max_prompt_chars: int | None = Field(None, gt=0, strict=True, exclude_if=lambda value: value is None, description="模型声明的展开后正文字符上限，未声明时不推算")
    native_audio_output: AudioCapability = Field(default_factory=AudioCapability)
    audio_switch: AudioCapability = Field(default_factory=AudioCapability)
    audio_reference_input: AudioCapability = Field(default_factory=AudioCapability)
    ratios: list[str] = Field(default_factory=list)
    resolution_profiles: dict[str, dict[str, str]] = Field(default_factory=dict)
    image_modes: dict[ImageOperationMode, CanvasImageModeCapability] = Field(default_factory=dict)
    min_count: int = 1
    max_count: int = 10
    reference_max_count: int | None = None
    max_reference_images: int | None = None
    supports_duplicate_reference_images: bool = True
    min_seconds: int | None = None
    max_seconds: int | None = None
    video_modes: dict[VideoOperationMode, VideoModeDeclaration] = Field(default_factory=dict)
    video_default_outputs: dict[VideoOperationMode, VideoModeDefaultOutput] = Field(default_factory=dict)
    supports_seed: bool = False
    supports_subject_reference_with_frame_reference: bool = False
    advisory_subject_image_limit: int | None = None
    can_enable_subject_images: bool = False
    requires_first_frame_for_last_frame: bool = False
    _kling_3_ordinary_image_ids: bool = PrivateAttr(default=False)
    _kling_4_references: bool = PrivateAttr(default=False)
    _vidu_q3_references: bool = PrivateAttr(default=False)
    _declared_video_modes: dict[VideoOperationMode, VideoModeDeclaration] | None = PrivateAttr(default=None)
    max_subjects: int | None = None
    max_images_per_subject: int | None = None
    max_videos_per_subject: int | None = None
    max_media_per_subject: int | None = None
    max_total_subject_videos: int | None = None
    text_capabilities: EffectiveModelCapabilities | None = None


CanvasModelPurpose = ImageOperationMode | VideoOperationMode
CanvasModelUnavailableReason = Literal['model_not_found', 'provider_disabled', 'provider_unavailable', 'operation_unavailable']


class CanvasModelOption(BaseModel):
    """Model summary with selection availability for the requested purpose."""
    id: str
    name: str
    disabled: bool = Field(default=False, exclude_if=lambda value: not value)


class CanvasModelOptionPage(BaseModel):
    """A filtered page with a continuation only when another match exists."""
    items: list[CanvasModelOption]
    next_cursor: str | None = None


class CanvasModelOptionDetail(BaseModel):
    """Current capability or a reason the pinned or default model cannot be used."""
    id: str
    name: str | None = None
    category: ModelCategoryKey | None = None
    unavailable_reason: CanvasModelUnavailableReason | None = None
    capability: CanvasModelCapability | None = None


class FirstFrameCard(CardDefinition):
    """从一个视频来源持续提取最先展示的画面。"""
    type: Literal['processor.first_frame'] = 'processor.first_frame'
    input_ports: ClassVar[tuple[str, ...]] = ('video',)
    output_ports: ClassVar[tuple[str, ...]] = ('image',)


class PickFrameCard(CardDefinition):
    """用户确认画面后，在固定图片位置发布该帧。"""
    type: Literal['processor.pick_frame'] = 'processor.pick_frame'
    input_ports: ClassVar[tuple[str, ...]] = ('video',)
    output_ports: ClassVar[tuple[str, ...]] = ('image',)


class AudioTrackCard(CardDefinition):
    """从一个视频来源持续提取第一条音轨。"""
    type: Literal['processor.audio_track'] = 'processor.audio_track'
    input_ports: ClassVar[tuple[str, ...]] = ('video',)
    output_ports: ClassVar[tuple[str, ...]] = ('audio',)


class LastFrameCard(CardDefinition):
    """从一个视频来源持续提取最后展示的画面。"""
    type: Literal['processor.last_frame'] = 'processor.last_frame'
    input_ports: ClassVar[tuple[str, ...]] = ('video',)
    output_ports: ClassVar[tuple[str, ...]] = ('image',)


class MediaContentCard(CardDefinition):
    """媒体内容固定引用一份项目文件；上传期间已有文件仍受保护但不发布输出。"""
    file_id: str | None = Field(default=None, min_length=1, max_length=36)
    uploading: bool = False
    origin: CanvasContentOrigin | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasVideoFrameResult(BaseModel):
    """用于定位某个已完成视频结果，不使用可能变化的当前输出。"""
    model_config = ConfigDict(extra='forbid')
    run_id: str = Field(min_length=1, max_length=64)
    node_id: str = Field(min_length=1, max_length=64)
    position: int = Field(ge=0)


class CanvasVideoFrameSource(BaseModel):
    """选帧来源绑定具体文件及视频时间，可来自素材卡或固定生成结果。"""
    model_config = ConfigDict(extra='forbid')
    source_card_id: str = Field(min_length=1, max_length=64)
    source_file_id: str = Field(min_length=1, max_length=36)
    result: CanvasVideoFrameResult | None = None


class CanvasVideoFrameRequest(CanvasVideoFrameSource):
    """准备选帧素材的可重试请求，不直接保存画布文档。"""
    request_id: str = Field(min_length=1, max_length=64)
    at_ms: int | None = Field(default=None, ge=0, lt=86_400_000, strict=True)
    boundary: Literal['end'] | None = None

    @model_validator(mode='after')
    def require_frame_position(self):
        if (self.at_ms is None) == (self.boundary is None):
            raise ValueError('请只指定选帧时刻或实际末帧')
        return self


class CanvasVideoFrameOrigin(CanvasVideoFrameSource):
    """图片来源与提取时的视频结果集合身份；原视频不构成图片的运行依赖。"""
    at_ms: int = Field(ge=0, lt=86_400_000, strict=True)
    result_set_id: str | None = None
    boundary: Literal['end'] | None = Field(default=None, exclude_if=lambda value: value is None)


class ImageContentCard(MediaContentCard):
    """图片内容卡只有一个图片输出位置。"""
    type: Literal['content.image'] = 'content.image'
    frame_origin: CanvasVideoFrameOrigin | None = Field(default=None, exclude_if=lambda value: value is None)
    output_ports: ClassVar[tuple[str, ...]] = ('image', 'check_basis')


class VideoContentCard(MediaContentCard):
    """视频内容保留完整文件及自带音轨。"""
    type: Literal['content.video'] = 'content.video'
    output_ports: ClassVar[tuple[str, ...]] = ('video', 'check_basis')


class AudioContentCard(MediaContentCard):
    """音频内容卡只导入和播放，不提供音频生成。"""
    type: Literal['content.audio'] = 'content.audio'
    output_ports: ClassVar[tuple[str, ...]] = ('audio',)




class SceneObjectSource(BaseModel):
    """场次提取对象身份；资源选用与实际用图不复制到画布。"""
    model_config = ConfigDict(extra='forbid')
    sequence_id: str = Field(min_length=1, max_length=64)
    object_id: str = Field(min_length=1, max_length=64)


class NamedImageReferenceCard(CardDefinition):
    """单张图片、单个映射名称；允许未完成草稿，名称有效后才发布输出。"""
    type_version: Literal[2] = 2
    type: Literal['reference.character', 'reference.place', 'reference.prop', 'reference.costume']
    name: str = Field(default='', max_length=255)
    angle: str = '正面'
    object_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')
    name_binding: OutputIdentity | None = None
    image_binding: ReferenceImageBinding | None = None
    scene_object_source: SceneObjectSource | None = Field(default=None, description="角色动态来源仅可在原卡沿用，新增角色图片请从图片内容卡固定选用。")
    input_ports: ClassVar[tuple[str, ...]] = ('name', 'image_source')
    output_ports: ClassVar[tuple[str, ...]] = ('image', 'object')



class DesignCard(CardDefinition):
    """镜头设计的来源和采用信息。"""
    name: str = ''
    source_locator: str = ''


class ShotExternalSource(BaseModel):
    """外部成果固定到独立内容卡上的具体文件，不随内容替换漂移。"""
    model_config = ConfigDict(extra='forbid')
    card_id: str = Field(min_length=1, max_length=64)
    file_id: str = Field(min_length=1, max_length=36)


class AppliedVideoConfig(BaseModel, extra='forbid'):
    """上次自动应用的值，仅供编辑比较，不能作为执行授权。"""
    model_id: Text
    config: VideoModelConfig
    first_frame: ShotExternalSource | None = Field(default=None, exclude_if=lambda value: value is None)


class ShotProduction(BaseModel):
    """制作归属不构成素材输入，只有 segment 的相对顺序表示连续制作。"""
    model_config = ConfigDict(extra='forbid')
    model_card_id: str = Field(min_length=1, max_length=64)
    kept_video: str | None = Field(default=None, min_length=1, max_length=8192,
                                   exclude_if=lambda value: value is None)
    applied_video: AppliedVideoConfig | None = Field(default=None, exclude_if=lambda value: value is None)
    role: Literal['image', 'start_frame', 'end_frame', 'segment', 'alternative', 'text']
    position_id: str | None = Field(default=None, exclude_if=lambda value: value is None)


class ShotVideoPlan(BaseModel, extra='forbid'):
    """规划时选用的参数与能力快照，仅用于展示和复核，执行仍以当前预检为准。"""
    model_id: Text
    mode: VideoOperationMode
    config: VideoModelConfig
    capability: CanvasModelCapability
    first_frame: ShotExternalSource | None = Field(default=None, exclude_if=lambda value: value is None)

    @model_validator(mode='after')
    def matching_video(self):
        if self.capability.modality != 'video' or self.model_id != self.capability.model_id:
            raise ValueError('规划模型与视频能力依据不一致')
        return self


class ShotSelection(ShotExternalSource):
    """选片固定完整文件，生成成果还必须指定原运行和零基结果位置。"""
    modality: Literal['image', 'video']
    run_id: str | None = Field(default=None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    position: int | None = Field(default=None, strict=True, ge=0, exclude_if=lambda value: value is None)

    @model_validator(mode='after')
    def complete_source(self):
        if (self.run_id is None) != (self.position is None):
            raise ValueError('生成选片须同时提供运行和结果位置')
        return self


class CanvasProductionPosition(ShotProductionPosition):
    """画布在共同的制作位置上记录实际用片、来源和重建决定。"""
    use_seconds: float | None = Field(
        default=None, strict=True, gt=0, allow_inf_nan=False, exclude_if=lambda value: value is None,
        description='预计使用秒数，不含生成余量，不作为成片实长或裁剪指令。',
    )
    selection: ShotSelection | None = Field(default=None, exclude_if=lambda value: value is None)
    external_sources: list[ShotExternalSource] = Field(default_factory=list, exclude_if=lambda value: not value)
    manual_rebuild: bool = Field(
        default=False, strict=True, exclude_if=lambda value: not value,
        description="主动解除最后来源后，仅在用户明确选择重建时补卡。",
    )
    video_plan: ShotVideoPlan | None = Field(default=None, exclude_if=lambda value: value is None)

    @model_validator(mode='after')
    def video_position(self):
        if (self.video_plan or self.use_seconds is not None) and self.purpose not in ('video', 'segment'):
            raise ValueError('只有视频制作位置可记录视频规划')
        return self


class ShotAlternative(BaseModel, extra='forbid'):
    """整镜必须显式指定，避免失效片段意外扩大替代范围。"""
    alternative_id: str = Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')
    is_official: bool = Field(default=False, strict=True, exclude_if=lambda value: not value)
    replaces: Literal['whole'] | Annotated[list[str], Field(min_length=1)]
    production_positions: list[CanvasProductionPosition] = Field(default_factory=list)


def validate_alternatives(positions: list[CanvasProductionPosition], alternatives: list[ShotAlternative]):
    """仅允许连续原片段。相同范围可有多种拍法，不同范围须互斥。"""
    segments = [p.position_id for p in positions if p.purpose == 'segment']
    if len({a.alternative_id for a in alternatives}) != len(alternatives):
        raise ValueError('同一镜头的备选拍法身份不能重复')
    official = set()
    occupied = {}
    for alternative in alternatives:
        scope = alternative.replaces
        if alternative.is_official:
            key = scope if scope == 'whole' else tuple(scope)
            if key in official or not alternative.production_positions:
                raise ValueError('同一范围只能指定一种有制作位置的正式拍法')
            official.add(key)
        if scope == 'whole':
            if any(a.replaces != 'whole' for a in alternatives):
                raise ValueError('整镜与局部替代范围重叠，请先整理拍法')
            continue
        if scope[0] not in segments:
            raise ValueError('替代片段不存在')
        start = segments.index(scope[0])
        if segments[start:start + len(scope)] != scope:
            raise ValueError('请选择顺序连续的原片段')
        for key in scope:
            if occupied.setdefault(key, scope) != scope:
                raise ValueError('替代范围重叠，请先整理拍法')


class ShotParticipantReference(BaseModel, extra='forbid'):
    """固定本画布图片的使用意图，不能借此为画布增加未授权文件。"""
    card_id: Text
    file_id: Text
    purpose: Text


class ShotParticipant(BaseModel, extra='forbid'):
    """同一对象可有多位具体参与者，未指定的本镜安排保留为空。"""
    participant_id: Text
    binding_id: Text | None = Field(default=None, exclude_if=lambda value: value is None)
    identity: str = ''
    look: str = ''
    position: str = ''
    costume: str = ''
    prop: str = ''
    action: str = ''
    visible: str = ''
    audible: str = ''
    references: list[ShotParticipantReference] = Field(default_factory=list, exclude_if=lambda value: not value)


class ShotContinuityNote(BaseModel):
    """本镜按原件确认的手记和处理意向，不授权助手观察或触发实际重做。"""
    model_config = ConfigDict(extra='forbid')
    observation: Annotated[Text, Field(max_length=2000)]
    decision: Literal['暂缓', '接受差异', '本镜例外', '核对共同要求', '另行重做']


class ShotDesignCard(DesignCard):
    """shot 的专用字段及可选直接关系。"""
    type: Literal['direction.shot'] = Field(default='direction.shot', json_schema_extra={'enum': ['direction.shot']})
    shot_id: str | None = Field(default=None, min_length=1, max_length=64)
    design_requirements: dict[Role, Text] = Field(default_factory=dict, exclude_if=lambda value: not value)
    design_exceptions: dict[Role, Text] = Field(default_factory=dict, exclude_if=lambda value: not value)
    participants: list[ShotParticipant] = Field(default_factory=list, exclude_if=lambda value: not value)
    production_positions: list[CanvasProductionPosition] = Field(default_factory=list, exclude_if=lambda value: not value)
    alternatives: list[ShotAlternative] = Field(default_factory=list, exclude_if=lambda value: not value)
    productions: list[ShotProduction] = Field(default_factory=list, exclude_if=lambda value: not value)
    narrative_role: ReferenceDesignField = Field(default_factory=ReferenceDesignField)
    visible_result: ReferenceDesignField = Field(default_factory=ReferenceDesignField)
    sound: ReferenceDesignField = Field(default_factory=ReferenceDesignField, exclude_if=lambda value: value == ReferenceDesignField())
    estimated_duration: ReferenceDesignField = Field(default_factory=ReferenceDesignField)
    input_bindings: list[InputBinding] = Field(default_factory=list)
    input_ports: ClassVar[tuple[str, ...]] = ('participant', 'text', 'image', 'video')
    output_ports: ClassVar[tuple[str, ...]] = ('text', 'shot')

    @model_validator(mode='before')
    @classmethod
    def import_legacy_scope(cls, value):
        """旧文档及在途草稿读取时执行与升级相同的范围转换。"""
        return move_shot_scope(value) if isinstance(value, dict) else value

    @model_validator(mode='after')
    def ensure_shot_identity(self):
        """独立建镜头时复用稳定卡片身份，预演、保存与重试结果一致。"""
        bindings = {item.id for item in self.input_bindings if item.input_port == 'participant'}
        if len({item.participant_id for item in self.participants}) != len(self.participants):
            raise ValueError('同一镜头的参与者身份不能重复')
        if any(item.binding_id and item.binding_id not in bindings for item in self.participants):
            raise ValueError('参与对象关联已变化，请核对参与者')
        validate_alternatives(self.production_positions, self.alternatives)
        arranged = [*self.production_positions, *(p for alt in self.alternatives for p in alt.production_positions)]
        positions = {item.position_id: item.purpose for item in arranged}
        if len(positions) != len(arranged):
            raise ValueError('同一镜头的制作位置身份不能重复')
        roles = {'key_frame': 'image', 'image': 'image', 'start_frame': 'start_frame', 'end_frame': 'end_frame',
                 'video': 'segment', 'segment': 'segment'}
        for item in self.productions:
            if item.position_id is not None and roles.get(positions.get(item.position_id, '')) != item.role:
                raise ValueError('制作位置不存在或与生成卡用途不符')
        if self.shot_id is None:
            self.shot_id = self.id
        return self


class LegacyCriterion(BaseModel):
    """升级前整卡身份、来源与限制仅供回看，不参与验收。"""
    model_config = ConfigDict(extra='forbid')
    criterion_id: str | None = None
    source_locator: str = ''
    scope: DesignScope = Field(default_factory=DesignScope)


class CheckCard(CardDefinition):
    """通过专用连线观察多张直连的生成卡和内容卡，报告不属于编辑文档。"""
    type: Literal['review.check'] = 'review.check'
    name: str = ''
    acceptance_requirements: AcceptanceRequirements = Field(default_factory=list, exclude_if=lambda value: not value)
    legacy_criterion: LegacyCriterion | None = Field(default=None, exclude_if=lambda value: value is None)
    # Read pre-category documents with their original selection; new cards are initialized on save.
    enabled_categories: list[str] = Field(default_factory=list, max_length=64)
    post_check_categories: list[str] = Field(default_factory=lambda: ['R01', 'R02', 'R03', 'R04', 'R05', 'R06'], max_length=64)
    check_model_id: str | None = Field(default=None, min_length=1, max_length=255, exclude_if=lambda value: value is None)
    disabled_items: list[str] = Field(default_factory=list)
    scope_notes: dict[str, Annotated[str, Field(max_length=500)]] = Field(default_factory=dict)
    input_ports: ClassVar[tuple[str, ...]] = ('check_basis',)

    @model_validator(mode='after')
    def without_duration_checks(self):
        """旧客户端重存时不让已退役的时长项重新进入活动配置。"""
        if 'P06' in self.enabled_categories:
            self.enabled_categories = [value for value in self.enabled_categories if value != 'P06']
        if self.disabled_items:
            self.disabled_items = [value for value in self.disabled_items if not value.startswith('P06:')]
        if self.scope_notes:
            self.scope_notes = {key: value for key, value in self.scope_notes.items() if not key.startswith('P06:')}
        return self


class CanvasSourceIndex(BaseModel):
    """卡片或字段的来源定位，不参与实际模型输入绑定。"""
    model_config = ConfigDict(extra='forbid')
    card_id: str
    field_id: str | None = None
    source_field_id: str | None = None
    segment_id: str | None = None
    start: int | None = Field(default=None, ge=0, description='Python Unicode 字符偏移')
    end: int | None = Field(default=None, gt=0)
    excerpt: str | None = None
    source_version: str | None = None


class CanvasStoryboardApplicability(BaseModel):
    """工作台原始字段适用声明，普通保存不据此建立关系。"""
    model_config = ConfigDict(extra='forbid')
    fields: list[str]
    shot_ids: list[str]
    phase: Literal['all', 'image', 'video', 'sound', 'postproduction']
    condition_id: str | None = None
    occurrence_ids: list[str]


class CanvasStoryboardOrigin(BaseModel):
    """保留创建来源，人工修改不会把提取卡变为人工新增卡。"""
    model_config = ConfigDict(extra='forbid')
    semantic_key: str
    sources: list[CanvasSourceIndex] = Field(default_factory=list)
    manual_scene_ids: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    manually_edited: bool = False
    applicability: CanvasStoryboardApplicability | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasStoryboardObject(BaseModel):
    """制作对象同一形象的共享卡。story_id 表示方案分组，各场原文身份与制作决定单独保留。"""
    model_config = ConfigDict(extra='forbid')
    object_id: str
    description_card_id: str
    reference_card_id: str
    origin: Literal['prepared', 'missed'] = 'prepared'
    story_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    story_name: str | None = Field(default=None, exclude_if=lambda value: value is None)
    appearance_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    appearance_name: str | None = Field(default=None, exclude_if=lambda value: value is None)
    scene_source_identities: dict[str, str] = Field(default_factory=dict, exclude_if=lambda value: not value)
    scene_production_mappings: dict[str, ProductionMapping] = Field(default_factory=dict, exclude_if=lambda value: not value)
    scene_names: dict[str, str] = Field(default_factory=dict, exclude_if=lambda value: not value)


class CanvasStoryboardReferenceUse(BaseModel):
    """一个生产卡的明确参考采用意图，空占位时保留绑定身份。"""
    model_config = ConfigDict(extra='forbid')
    object_id: str
    model_card_id: str
    binding_id: str
    active: bool


class CanvasStoryboardSegment(BaseModel):
    """同一故事镜头的独立生产卡和明确覆盖。"""
    model_config = ConfigDict(extra='forbid')
    id: str
    occurrence_id: str
    model_card_id: str
    basis_card_id: str
    object_ids: list[str]
    condition_ids: list[str]
    seconds: int | None = Field(default=None, gt=0, exclude_if=lambda value: value is None)
    mode: VideoOperationMode | None = Field(default=None, exclude_if=lambda value: value is None)
    resolution: str | None = Field(default=None, exclude_if=lambda value: value is None)
    start_state: StoryboardBoundaryState | None = Field(default=None, exclude_if=lambda value: value is None)
    end_state: StoryboardBoundaryState | None = Field(default=None, exclude_if=lambda value: value is None)
    cut_reason: str | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasStoryboardShot(BaseModel):
    """镜头的明确参与关系，与画布分组的显示职责分开。"""
    model_config = ConfigDict(extra='forbid')
    shot_id: str
    card_id: str
    group_id: str
    object_ids: list[str]
    model_card_ids: list[str]
    estimated_seconds: int | None = Field(default=None, gt=0, exclude_if=lambda value: value is None)
    segments: list[CanvasStoryboardSegment] = Field(default_factory=list, exclude_if=lambda value: not value)
    reference_uses: list[CanvasStoryboardReferenceUse] = Field(default_factory=list, exclude_if=lambda value: not value)
    reference_overrides: dict[str, str] = Field(default_factory=dict, exclude_if=lambda value: not value)


class CanvasContinuitySuspension(BaseModel):
    """确认改用首帧时暂停的原始采用和结构化正文，按原顺序位置保留。"""
    model_config = ConfigDict(extra='forbid')
    model_id: str
    input_bindings: dict[int, InputBinding] = Field(default_factory=dict)
    design_media_uses: dict[int, DesignMediaUse] = Field(default_factory=dict)
    prompt_segments: dict[int, PromptReference | PromptInstruction] = Field(default_factory=dict)
    prompt_order: list[str] = Field(default_factory=list)


class CanvasVisualContinuity(BaseModel):
    """工作台选帧采用的实际绑定；素材及视频结果身份保留在来源图片中。"""
    model_config = ConfigDict(extra='forbid')
    binding_id: str | None = Field(min_length=1, max_length=64)
    suspended: CanvasContinuitySuspension | None = Field(default=None, exclude_if=lambda value: value is None)
    restored: bool = Field(default=False, exclude_if=lambda value: not value)


class CanvasStoryboardScene(BaseModel):
    """场次卡及其在整章原文和分镜中的范围。"""

    model_config = ConfigDict(extra='forbid')
    scene_id: str
    card_id: str
    title: str
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    task_id: str | None
    shot_ids: list[str]
    design_requirements: dict[Role, Text] = Field(default_factory=dict, exclude_if=lambda value: not value)
    shooting_notes: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    source_explanations: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    grouping_sources: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    continuity: SceneContinuity | None = None


class DeliveredShot(CanvasStoryboardShot):
    """交付当时的镜头及制作卡对应，重新设计时不猜测原镜号。"""
    original: str | None
    description: str


class DeliveredScene(CanvasStoryboardScene):
    """实际交付的任务与原稿对应，独立于后续画布编辑。"""
    model_name: str | None
    shots: list[DeliveredShot]
    chapter_clues: list[dict]
    related_scenes: list[dict]


class CanvasDelivery(BaseModel):
    """方案采用的判断和逐场依据，不包含未决问题或模型内部分析。"""
    understanding: dict[str, list[dict]] | None
    scenes: list[DeliveredScene]


class ChapterCanvasBasis(BaseModel):
    """当前正式章节可供画布采用的有效内容。"""
    text: str
    source_explanations: list[dict]
    source_identities: list[SourceIdentity]
    source_classifications: list[SourceClassification]
    understanding: dict[str, list[dict]]


class DeliveredCasting(BaseModel, extra="forbid"):
    """按本条参与位置保留有效选角与所用成员，演员和图片形成依据分列。"""
    character_id: str
    character_name: str
    actor_id: str | None
    actor_name: str | None
    scope: Literal["plan", "scene", "action"]
    photo: FixedLookPhoto | None
    angle: str | None
    photo_actor_id: str | None
    omitted: bool


class DeliveredAppearance(BaseModel, extra="forbid"):
    """本镜实际使用的方案对象与画布描述卡对应。空形象编号表示默认形象。"""
    casting: DeliveredCasting | None = Field(None, exclude_if=lambda value: value is None)
    object_id: str
    look_id: str | None
    look_name: str
    card_id: str
    item_id: str | None
    participant_id: str | None
    name: str
    position: str
    state: str
    variation: str
    reference_file_id: str | None
    reference_note: str


class DeliveredSceneRange(ScriptHeader):
    """跨场一镜在剧本及计划拍摄中的位置。条目顺序仍由本镜决定。"""
    scene_number: int
    shooting_number: int
    item_ids: list[str]


class InitialContinuity(BaseModel):
    """首次调整声画安排时保留加入镜头的原始依据。"""
    shot: PlanShot
    timing: ShotTiming | None


class DeliveredSharedDesign(BaseModel, extra="forbid"):
    """原方案明确共用的范围和内容。生效位置由各镜引用指定。"""
    part: Literal["decisions", "spaces"]
    targets: list[str]
    content: dict


class DeliveredShotBasis(BaseModel, extra="forbid"):
    """按画布卡号固定交付时采用的分场、条目与本镜决定。"""
    scene: ScriptHeader
    scene_number: int
    cross_scenes: list[DeliveredSceneRange] = Field(default_factory=list, exclude_if=lambda rows: not rows)
    items: dict[str, str]
    shot: PlanShot
    initial_continuity: InitialContinuity | None = Field(None, exclude_if=lambda value: value is None)
    timing: ShotTiming | None = Field(None, exclude_if=lambda value: value is None)
    appearances: list[DeliveredAppearance] = Field(default_factory=list, exclude_if=lambda value: not value)
    requirements: PlanRequirements | None = None
    delivery_batch: int | None = Field(None, ge=1, exclude_if=lambda value: value is None,
                                       description="本镜首次加入画布时的交付批次，首交为 1")
    shared_refs: dict[str, int] = Field(default_factory=dict, exclude_if=lambda rows: not rows,
                                        description="来源键对应固定共同设计下标，引用时逐镜 content 留空")
    designs: list[ShotDesign]
    continuity: list[ContinuityNote]
    carry: list[PlanCarry]
    still_positions: list[StillPosition] = Field(default_factory=list, exclude_if=lambda rows: not rows)
    incoming_bridges: dict[str, PendingBridge | OutputBridge | AlternativeBridge | FollowStillBridge] = Field(
        default_factory=dict, exclude_if=lambda rows: not rows, description="按后段位置固定视觉承接条件，独立于实际首帧输入")
    video_positions: list[VideoPosition] = Field(default_factory=list, exclude_if=lambda rows: not rows)


class CanvasFixedSource(BaseModel):
    """服务端建立的固定原文身份，适用于从任一入口打开的同一画布。"""
    model_config = ConfigDict(extra='forbid')
    card_id: str
    chapter_id: str
    chapter_version: str
    whole_chapter: bool = Field(default=False, exclude_if=lambda value: not value)
    source_explanations: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    source_identities: list[SourceIdentity] = Field(default_factory=list, exclude_if=lambda value: not value)
    source_classifications: list[SourceClassification] = Field(default_factory=list, exclude_if=lambda value: not value)
    shooting_notes: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    direct_understanding: dict[str, list[dict]] | None = Field(default=None, exclude_if=lambda value: value is None)
    shared_designs: list[DeliveredSharedDesign] = Field(default_factory=list, exclude_if=lambda rows: not rows)
    shot_basis: dict[str, DeliveredShotBasis] = Field(default_factory=dict, exclude_if=lambda value: not value)
    shooting_plan_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    delivery: CanvasDelivery | None = Field(default=None, exclude_if=lambda value: value is None)

    @field_serializer("shot_basis")
    def serialize_shot_basis(self, value):
        """画布文档也用 Python 模式保存，镜头与决定的 UUID 统一写为字符串。"""
        return {key: basis.model_dump(mode="json") for key, basis in value.items()}


class CanvasStoryboard(BaseModel):
    """由工作台建立的分镜采用范围和溯源索引。"""
    model_config = ConfigDict(extra='forbid')
    task_id: str | None
    mode: CanvasStoryboardMode
    source_version: str
    origins: dict[str, CanvasStoryboardOrigin]
    objects: list[CanvasStoryboardObject]
    shots: list[CanvasStoryboardShot]
    source_notes: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    effective_notes: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    scenes: list[CanvasStoryboardScene] = Field(default_factory=list, exclude_if=lambda value: not value)
    continuity_check_task_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    visual_continuity: dict[str, CanvasVisualContinuity] = Field(default_factory=dict, exclude_if=lambda value: not value)


CanvasCard = (
    ShotDesignCard
    | NamedImageReferenceCard
    | TextContentCard
    | CreativeBasisCard
    | CharacterDescriptionCard
    | PropDescriptionCard
    | CostumeDescriptionCard
    | PlaceDescriptionCard
    | PickFrameCard
    | AudioTrackCard
    | FirstFrameCard
    | LastFrameCard
    | ImageContentCard
    | VideoContentCard
    | AudioContentCard
    | TextModelCard
    | ImageModelCard
    | VideoModelCard
    | CheckCard
)


class CanvasDocument(BaseModel):
    """完整编辑文档；位置、尺寸和视角由浏览器另存。"""
    model_config = ConfigDict(extra='forbid')
    id: str
    project_id: str | None = None
    name: str = Field(min_length=1, max_length=255)
    schema_version: Literal[2] = 2
    cover_file_id: str | None = Field(default=None, min_length=1, max_length=36)
    # 仅随画布记录文字，不参与文件授权、引用保护或选片判定。
    continuity_notes: dict[
        Annotated[str, Field(min_length=1, max_length=64)],
        dict[Annotated[str, Field(min_length=1, max_length=36)], ShotContinuityNote],
    ] = Field(default_factory=dict, exclude_if=lambda value: not value)
    material_notes: dict[Annotated[str, Field(min_length=1, max_length=36)], Annotated[str, Field(max_length=2000)]] = Field(
        default_factory=dict, exclude_if=lambda value: not value)
    display_titles: dict[str, str] = Field(default_factory=dict, exclude_if=lambda value: not value)
    cards: list[CanvasCard] = Field(default_factory=list)
    edges: list[GenerationCanvasEdge] = Field(default_factory=list)
    input_order: dict[str, dict[str, list[str]]] = Field(default_factory=dict)
    groups: list[GenerationCanvasGroup] = Field(default_factory=list)
    fixed_source: CanvasFixedSource | None = Field(default=None, exclude_if=lambda value: value is None)
    storyboard: CanvasStoryboard | None = Field(default=None, exclude_if=lambda value: value is None)
    design_requirements: dict[Role, Text] = Field(default_factory=dict, exclude_if=lambda value: not value)
    dynamic_requirements: dict[str, dict[Role, Text]] = Field(
        default_factory=dict, exclude_if=lambda value: not value,
        description="按方案镜头编号固定的动态文字局部值，仅用于显式共同要求引用")
    archived_sources: list[CanvasFixedSource] = Field(default_factory=list, exclude_if=lambda value: not value)



    @model_validator(mode='after')
    def validate_participant_images(self):
        """引用从属于文档内已固定的图片，换图和删除均需先核对使用关系。"""
        images = {}
        for card in self.cards:
            if isinstance(card, ImageContentCard) and not card.uploading:
                images[card.id] = card.file_id
            elif isinstance(card, NamedImageReferenceCard) and card.image_binding:
                images[card.id] = card.image_binding.file_id
        for shot in self.cards:
            if isinstance(shot, ShotDesignCard):
                for person in shot.participants:
                    if any(images.get(ref.card_id) != ref.file_id for ref in person.references):
                        raise ValueError('参与者参考图片已变化，请先核对镜头中的参考用途')
        return self

    @model_validator(mode='after')
    def retain_positioned_text(self):
        """外部正文按引用位置生效；遗留独立文字绑定不能在删除引用后重新追加。"""
        text_sources = {card.id for card in self.cards
                        if isinstance(card, (TextContentCard, CreativeBasisCard, ObjectDescriptionCard, TextModelCard))}
        for card in self.cards:
            if not isinstance(card, ModelCard) or not card.input_bindings:
                continue
            mentioned = {s.binding_id for s in card.prompt.segments if isinstance(s, PromptReference)}
            mentioned.update(ref.binding_id for s in card.prompt.segments if isinstance(s, PromptInstruction) for ref in s.references)
            card.input_bindings = [
                binding for binding in card.input_bindings
                if binding.input_port != 'text' or binding.source.card_id not in text_sources or binding.id in mentioned
            ]
        return self

    @model_validator(mode='after')
    def synchronize_reference_names(self):
        """关联名称由同类描述拥有；同步不复制正文，也不改写关联和本地对象身份。"""
        cards = {card.id: card for card in self.cards}
        for card in self.cards:
            if not isinstance(card, NamedImageReferenceCard) or not card.name_binding:
                continue
            source = cards.get(card.name_binding.card_id)
            if isinstance(source, ObjectDescriptionCard) and source.category == card.type.split('.')[1] and source.object_id == card.name_binding.object_id:
                card.name = source.name
        return self



class CanvasCreate(BaseModel):
    """创建不依赖项目、章节或场次的自由画布。"""
    name: str = Field(default='未命名画布', min_length=1, max_length=255)

    @field_validator('name')
    @classmethod
    def require_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError('画布名称不能为空白')
        return value


class CanvasSave(BaseModel):
    """请求正文保持原样用于幂等核实，服务层返回带定位的结构诊断。"""
    request_id: str = Field(min_length=1, max_length=64)
    expected_revision: int = Field(ge=0)
    document: Any


class CanvasSceneAssociation(BaseModel):
    """由服务端从真实场次归属读取，不使用固定原文卡推断。"""
    chapter_id: str
    sequence_id: str
    is_current: bool


class CanvasRead(BaseModel):
    """当前保存的内容和 CAS 修订。"""
    delivery_undo_revision: int | None = Field(default=None, exclude_if=lambda value: value is None)
    id: str
    project_id: str | None = None
    revision: int
    document: CanvasDocument
    source_changed: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    scene: CanvasSceneAssociation | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasSaved(BaseModel):
    """可持久重放的原保存回执。"""
    request_id: str
    canvas_id: str
    revision: int


class CanvasDiagnostic(BaseModel):
    """按稳定身份和字段路径定位的业务诊断。"""
    code: str
    severity: Literal['error', 'warning'] = 'error'
    message: str
    target: dict[str, Any]
    blocks: list[str]


class CanvasError(ApiResponse[CanvasDiagnostic]):
    """统一 HTTP 错误封套，data 保留稳定代号、定位及阻止动作。"""




class CanvasFrameConfirm(BaseModel):
    """以播放器打开时的来源和已有选择为基准，确认所见画面。"""
    request_id: str = Field(min_length=1, max_length=64)
    source_version: str = Field(min_length=1, max_length=64)
    expected_selection_id: str | None = Field(max_length=64)
    at_ms: int = Field(ge=0, le=86_400_000)


class CanvasFrameSelection(BaseModel):
    """当前可选视频与最近确认的图片是两个独立状态。"""
    source_file_id: str | None = None
    source_version: str | None = None
    selection_id: str | None = None
    at_ms: int | None = None
    source_changed: bool = False


class CanvasProcessingRetry(BaseModel):
    """只重试用户看到的失败尝试，换源后旧命令失效。"""
    failed_task_id: str = Field(min_length=1, max_length=64)


class CanvasResolvedOutput(BaseModel):
    """已发布的实际输出，运行层可注入模型当前输出而无需虚构未来结果。"""
    source: OutputIdentity
    modality: Literal['text', 'image', 'video', 'audio']
    payload: Annotated[BasisTextOutputPayload | TextOutputPayload | MediaOutputPayload | ObjectReferencePayload | DescriptionTextPayload | NamedImagePayload | DesignTextPayload | NarrativeReferencePayload | CriterionReferencePayload, Field(discriminator='kind')] | None = None
    text: str | None = None
    file_id: str | None = None
    token: str = ''
    audio_track_count: int | None = Field(default=None, ge=1, exclude_if=lambda value: value is None)
    frame_selection: CanvasFrameSelection | None = Field(default=None, exclude_if=lambda value: value is None)
    processing_status: Literal['awaiting_selection', 'waiting', 'processing', 'ready', 'failed'] | None = Field(default=None, exclude_if=lambda value: value is None)
    processing_task_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    processing_error: str | None = Field(default=None, exclude_if=lambda value: value is None)
    available: bool = True
    basis_current: bool = True
    result_set_id: str | None = None
    design_sources: list[DesignMediaOrigin] = Field(default_factory=list, exclude_if=lambda value: not value)


    @model_validator(mode='after')
    def normalize_payload(self):
        """强类型内容是权威；旧读取字段作为只读投影保持历史可读。"""
        if self.payload is None:
            if self.modality == 'text' and self.text is not None:
                self.payload = TextOutputPayload(text=self.text)
            elif self.modality in ('image', 'video', 'audio') and self.file_id:
                self.payload = MediaOutputPayload(kind=self.modality, file_id=self.file_id)
        if self.payload is not None:
            self.modality = 'text' if isinstance(self.payload, (BasisTextOutputPayload, ObjectReferencePayload, DescriptionTextPayload, DesignTextPayload, NarrativeReferencePayload, CriterionReferencePayload)) else 'image' if isinstance(self.payload, NamedImagePayload) else self.payload.kind
            self.text = getattr(self.payload, 'text', None)
            self.file_id = getattr(self.payload, 'file_id', None)
        return self


class CanvasCardOutputs(BaseModel):
    """已保存修订的本卡输出与直接候选；预览不改变采用。"""
    revision: int
    card_id: str
    outputs: list[CanvasResolvedOutput]
    candidates: list[CanvasResolvedOutput]


class PromptBasisStatus(PromptBasis):
    """本次复核看到的指纹，缺失来源仅提示，不阻止生成。"""
    changed: bool
    missing: bool


class CanvasCompiledInput(BaseModel):
    """单次展开与实际使用映射，媒体位置为实际提交子集内的序号。"""
    card_id: str
    revision: int | None = None
    text: str = ''
    used: list[CanvasResolvedOutput] = Field(default_factory=list)
    media: list[CanvasResolvedOutput] = Field(default_factory=list)
    video_media: VideoMediaInput | None = None
    prompt_basis_status: list[PromptBasisStatus] = Field(default_factory=list, exclude_if=lambda value: not value)
    automatic_subject_images: dict[str, str] = Field(default_factory=dict, exclude_if=lambda value: not value)
    mapping: list[CanvasSourceMapping | NamedImageMapping] = Field(default_factory=list)
    diagnostics: list[CanvasDiagnostic] = Field(default_factory=list)
    can_run: bool = True


class CanvasPrecheckRequest(BaseModel):
    """单卡、运行到目标或严格框选；框选 ID 中的内容卡与分组不执行。"""
    model_config = ConfigDict(extra='forbid')
    card_id: str
    kind: Literal['single', 'target', 'selection'] = 'single'
    card_ids: list[str] = Field(default_factory=list, max_length=1000)


class CanvasPrecheck(BaseModel):
    """可展示的固定输入；秘密供应商配置不进入协议。"""
    revision: int
    card_id: str
    execution_nodes: list[str]
    reused_results: list[str] = Field(default_factory=list)
    input: CanvasCompiledInput
    model: dict[str, Any] = Field(default_factory=dict)
    diagnostics: list[CanvasDiagnostic] = Field(default_factory=list)
    can_run: bool
    preview_token: str | None = None
    duplicate_charge_task_id: str | None = Field(default=None, exclude_if=lambda value: value is None)


class _CanvasRunRequest(BaseModel):
    """重放必须保留原始请求身份及预检凭据。"""
    model_config = ConfigDict(extra='forbid')
    request_id: str = Field(min_length=1, max_length=64)
    preview_token: str = Field(min_length=1, max_length=64)


class CanvasRunSubmit(_CanvasRunRequest):
    """重放必须保留原始请求身份及预检凭据。"""
    acknowledge_duplicate_charge_for_task_id: str | None = Field(
        default=None, min_length=1, max_length=64, exclude_if=lambda value: value is None)


class CanvasRunProduction(BaseModel):
    """受理时的制作归属。旧关系没有稳定位置时不推断位置。"""
    shot_card_id: str
    shot_id: str | None = None
    role: str
    position_id: str | None = None
    purpose: str | None = None
    alternative_id: str | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasRunAccepted(BaseModel):
    """与运行及 Task 原子持久化的受理回执。"""
    request_id: str
    canvas_id: str
    run_id: str
    task_ids: list[str]
    card_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    production: CanvasRunProduction | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasNodeRead(BaseModel):
    """运行正文属于累计未完成成果，正式输出由结果集单独标识。"""
    model_config = ConfigDict(from_attributes=True)
    id: str
    run_id: str
    card_id: str
    task_id: str | None
    status: str
    stage: str
    progress: int | None
    text: str
    basis: dict[str, Any]
    outputs: list[CanvasResolvedOutput]
    output_deletions: dict[str, Literal["pending", "deleted"]] = Field(
        default_factory=dict, exclude_if=lambda value: not value, description="按原件 ID 标明重开时已受理或已完成的删除")
    result_set_id: str | None
    current_output_updated: bool
    provider_receipt: dict[str, Any] | None = None
    error_code: str | None
    error_message: str | None


class CanvasRunRead(BaseModel):
    """生命周期结束不代表整次运行的成功等级。"""
    id: str
    canvas_id: str
    lifecycle: Literal['active', 'finished']
    accepted_at: datetime | None = None
    nodes: list[CanvasNodeRead]
    production: CanvasRunProduction | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasSnapshot(BaseModel):
    """一致切点及其之后的恢复游标。"""
    cursor: int
    runs: list[CanvasRunRead]
    current_outputs: dict[str, list[CanvasResolvedOutput]]
    production_inputs_current: dict[str, bool] = Field(default_factory=dict, exclude_if=lambda value: not value,
        description="按当前制作结果集标明有效生成输入是否仍与产出时一致，独立于素材可用性。")


class CanvasRuntimeEvent(BaseModel):
    """共用连接复用所有运行，按画布游标去重。"""
    version: Literal[1] = 1
    cursor: int
    type: Literal['snapshot', 'node.updated', 'text.delta', 'node.finished', 'run.finished', 'processor.updated']
    canvas_id: str
    run_id: str | None = None
    node_id: str | None = None
    payload: dict[str, Any]


class CanvasStreamConnection(BaseModel):
    """由 generated operation 提供流地址，通用 transport 负责 SSE。"""
    url: str


class CanvasSummary(BaseModel):
    """列表只返回展示摘要，不传输画布正文。"""
    id: str
    name: str
    revision: int
    cover_file_id: str | None = None
    updated_at: datetime


class ChapterCanvasSummary(CanvasSummary):
    """章节画布列表上的场次生成摘要。"""
    scene_summary: str | None = None
    scene_count: int | None = None
    storyboard_scene_count: int | None = Field(None, description="原文分镜流程中已交付镜头的场数")


class CanvasRename(CanvasCreate):
    """以已确认修订重命名，避免覆盖编辑器保存。"""
    name: str = Field(min_length=1, max_length=255)
    expected_revision: int = Field(ge=0)


class CanvasSelectionItem(_CanvasRunRequest):
    """逐项绑定用户已核对的卡与单卡预检。"""
    card_id: str = Field(min_length=1)


class CanvasSelectionResult(BaseModel):
    """只有已持久化的受理带运行回执。"""
    card_id: str
    status: Literal['accepted', 'busy', 'stale', 'blocked', 'unknown']
    receipt: CanvasRunAccepted | None = None
    message: str | None = None
