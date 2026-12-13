"""验收卡的公开输入投影及独立报告契约。"""
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.core.contracts.generation_canvas import OutputIdentity
from app.schemas.generation_canvas import AcceptanceRequirement, CanvasCompiledInput, CanvasModelCapability


class CanvasCheckBasis(BaseModel):
    """绑定当前模型目标的公开编译结果，排除供应商执行配置。"""
    target_card_id: str
    revision: int
    basis_hash: str
    model_id: str | None
    parameters: dict[str, str | int | float | bool | None]
    capability: CanvasModelCapability | None = None
    input: CanvasCompiledInput
    observed_model_inputs: list[str] = Field(default_factory=list)


class CanvasCheckItem(BaseModel):
    """按采用来源及字段定位的稳定检查项目。"""
    id: str
    category: str
    label: str
    source: OutputIdentity
    field_id: str
    requirement: str
    standard: AcceptanceRequirement | None = Field(default=None, exclude_if=lambda value: value is None)
    enabled: bool
    availability: Literal['ready', 'unavailable'] = 'ready'
    estimated_calls: int = 0
    reason: str | None = None
    scope_note: str | None = None
    scope_editable: bool = False
    input_stamp: str | None = Field(default=None, description='本项实际核对的依据标记，用于与当前项目比较。')


class CanvasCheckCategory(BaseModel):
    """类别选择与当前依据适用性独立表达。"""
    id: str
    label: str
    enabled: bool
    availability: Literal['ready', 'unavailable', 'not_applicable']
    reason: str | None = None


class CanvasCheckOmission(BaseModel):
    """整卡检查只记录未纳入执行的理由，不将跳过项标作通过。"""
    item_id: str
    label: str
    source_card_id: str
    status: Literal['disabled', 'unavailable']
    reason: str


class CanvasCheckPreview(BaseModel):
    """连接后列项，用户显式发起执行。"""
    check_model_id: str | None = None
    estimated_calls: int = 0
    basis: CanvasCheckBasis | None = None
    items: list[CanvasCheckItem] = Field(default_factory=list)
    categories: list[CanvasCheckCategory] = Field(default_factory=list)
    reason: str | None = None


class _CheckRequest(BaseModel):
    """检查当前显示的依据；单项执行必须明确指定其身份。"""
    model_config = ConfigDict(extra='forbid')
    request_id: str = Field(min_length=1, max_length=64)
    expected_revision: int = Field(ge=0)
    basis_hash: str = Field(pattern=r'^[a-f0-9]{64}$')
    check_model_id: str | None = Field(default=None, min_length=1, max_length=64)
    expected_calls: int | None = Field(default=None, ge=0)
    item_id: str | None = Field(default=None, min_length=1, max_length=256)


class CanvasCheckRequest(_CheckRequest):
    """生成前检查指定当前直连目标，仅单目标时可省略。"""
    target_card_id: str | None = Field(default=None, min_length=1, max_length=64)


class CanvasCheckTextEvidence(BaseModel):
    """Exact excerpt and location in a frozen check input."""
    source: OutputIdentity
    field_id: str
    excerpt: str


class CanvasCheckMediaInterval(BaseModel):
    """Time bounds in the retained product's millisecond timeline."""
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)


class CanvasCheckVideoRange(CanvasCheckMediaInterval):
    """Original range submitted as video and requested provider sampling rate."""
    sampling_fps: int = Field(gt=0)


class CanvasCheckVideoMoment(BaseModel):
    """A model-estimated visible point in the retained source timeline."""
    model_config = ConfigDict(extra='forbid')
    phase: Literal['before', 'during', 'after']
    at_ms: int = Field(strict=True)
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class CanvasCheckMediaObservation(BaseModel):
    """Public identity and visible evidence for media supplied to a check model."""
    modality: Literal['image', 'video']
    file_id: str
    description: str | None = None
    frame_at_ms: int | None = Field(default=None, ge=0, exclude_if=lambda value: value is None)
    video_range: CanvasCheckVideoRange | None = Field(default=None, exclude_if=lambda value: value is None)
    evidence_range: CanvasCheckMediaInterval | None = Field(default=None, exclude_if=lambda value: value is None)
    moments: list[CanvasCheckVideoMoment] = Field(default_factory=list, exclude_if=lambda value: not value)


CanvasQualityCategory = Literal['artifacts', 'continuity', 'motion', 'consistency']


class CanvasPostCheckRequest(_CheckRequest):
    """Require acknowledgement of the call estimate for the selected product."""
    expected_calls: int = Field(ge=0)
    quality: CanvasQualityCategory | None = None


class CanvasCheckResult(BaseModel):
    """结论只覆盖这一项的已观测依据。"""
    item_id: str
    outcome: Literal['conforming', 'nonconforming', 'risk', 'indeterminate']
    message: str
    boundary: str
    suggestion: str | None = Field(default=None, exclude_if=lambda value: value is None)
    submitted_excerpt: str | None = None
    text_evidence: list[CanvasCheckTextEvidence] = Field(default_factory=list)
    observed_media: list[CanvasCheckMediaObservation] = Field(default_factory=list)


class CanvasCheckRecheck(BaseModel):
    """Original finding and the lead used exclusively in this recheck."""
    report_id: str
    clarification: str
    original_result: CanvasCheckResult


class CanvasCheckExecution(BaseModel):
    """任务状态独立于观察结论；失败不会填入业务结果。"""
    item_id: str
    status: Literal['queued', 'running', 'succeeded', 'failed', 'cancelled']
    cancel_requested: bool = False
    reason: str | None = None


class CanvasCheckProduct(BaseModel):
    """历史产物身份由具体运行、节点和产物位置固定。"""
    run_id: str
    node_id: str
    position: int
    source: OutputIdentity
    generation_status: Literal['succeeded', 'failed', 'cancelled']
    result_set_id: str | None = None
    revision: int
    text: str | None = None
    modality: Literal['text', 'image', 'video'] = 'text'
    file_id: str | None = None


class CanvasJointContent(BaseModel):
    """独立视频的实际身份与文件，不附加生成运行信息。"""
    source: OutputIdentity
    file_id: str
    revision: int
    modality: Literal['video'] = 'video'


class CanvasJointContentRef(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True)
    card_id: str = Field(min_length=1, max_length=64)
    file_id: str = Field(min_length=1, max_length=128)


class CanvasJointChoices(BaseModel):
    """可用的当前视频和镜头已明确标记的连续片段顺序。"""
    products: list[CanvasCheckProduct | CanvasJointContent]
    segment_order: list[str]


class CanvasJointProduct(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True)
    run_id: str = Field(min_length=1, max_length=64)
    node_id: str = Field(min_length=1, max_length=64)
    position: int = Field(ge=0, strict=True)


class CanvasJointRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    products: list[CanvasJointProduct | CanvasJointContentRef] = Field(min_length=2)
    check_model_id: str | None = Field(default=None, min_length=1, max_length=64)


class CanvasJointRun(CanvasJointRequest):
    request_id: str = Field(min_length=1, max_length=64)
    basis_hash: str = Field(pattern=r'^[0-9a-f]{64}$')
    expected_calls: int = Field(ge=1, strict=True)


class CanvasJointPreview(BaseModel):
    basis_hash: str
    products: list[CanvasCheckProduct | CanvasJointContent]
    check_model_id: str | None
    check_model_name: str | None
    method: Literal['sequence', 'frames', 'text', 'image']
    scope: str
    estimated_calls: int
    reason: str | None = None


class CanvasCheckContent(BaseModel):
    """直连内容卡在本次验收时的正文或固定文件，独立于生成运行。"""
    card_id: str
    modality: Literal['text', 'image', 'video'] = 'text'
    text: str | None = None
    file_id: str | None = None


class CanvasContentCheckPreview(BaseModel):
    """按验收卡的要求和选模配置核对保存的正文。"""
    revision: int
    content: CanvasCheckContent
    observation_method: Literal['text', 'image', 'video_frame', 'video_sequence', 'video_mixed'] = 'text'
    basis: CanvasCheckBasis
    items: list[CanvasCheckItem]
    check_model_id: str | None = None
    estimated_calls: int
    reason: str | None = None


class CanvasPostCheckPreview(BaseModel):
    """分别显示当前验收卡修订及历史生成依据，执行由用户明确触发。"""
    revision: int
    product: CanvasCheckProduct
    basis: CanvasCheckBasis
    items: list[CanvasCheckItem]
    check_model_id: str | None = None
    estimated_calls: int
    observation_method: Literal['text', 'image', 'video_frame', 'video_sequence', 'video_mixed'] = 'text'
    reason: str | None = None


class CanvasCheckConfiguration(BaseModel):
    """Public selection saved with the report, excluding provider credentials."""
    categories: list[str]
    disabled_items: list[str]
    scope_notes: dict[str, str]
    auto_post_check: bool | None = None


class CanvasRepairReview(CanvasJointProduct):
    request_id: str = Field(min_length=1, max_length=64)
    check_model_id: str = Field(min_length=1, max_length=64)
    expected_calls: int = Field(ge=1, le=1, strict=True)
    confirmed_basis: str | None = Field(None, min_length=64, max_length=64)
    joint_side: Literal['left', 'right'] | None = None


class CanvasCheckIssue(BaseModel):
    report_id: str = Field(min_length=1, max_length=64)
    item_id: str = Field(min_length=1, max_length=256)


class CanvasCheckRepair(BaseModel):
    id: str
    item_id: str
    turn_id: str
    group_id: str
    target_id: str
    suggestion: str
    changes: list[str]
    state: Literal['pending', 'applied', 'rejected', 'conflict', 'failed', 'no_change', 'superseded'] = 'pending'
    applied_revision: int | None = None
    review_ids: list[str] = Field(default_factory=list)


class CanvasCheckMaterial(BaseModel):
    """本次问题中代号、稳定来源和实际版本的对应关系。"""
    token: str
    source: OutputIdentity
    modality: Literal['text', 'image', 'video']
    result_set_id: str | None = None
    file_id: str | None = None
    text: str | None = None
    duration_ms: int | None = None


class CanvasCheckReportRead(BaseModel):
    """固定本轮目标、依据、所选项目与结果；重查形成新身份。"""
    id: str
    check_card_id: str
    created_at: datetime
    scope: Literal['all', 'item']
    basis: CanvasCheckBasis
    items: list[CanvasCheckItem]
    results: list[CanvasCheckResult]
    omitted: list[CanvasCheckOmission] = Field(default_factory=list)
    check_model_id: str | None = None
    configuration: CanvasCheckConfiguration | None = None
    executions: list[CanvasCheckExecution] = Field(default_factory=list)
    enabled_item_ids: list[str] | None = Field(default=None, description='执行时启用的项目；可与本轮实际执行范围不同。')
    product: CanvasCheckProduct | None = None
    materials: list[CanvasCheckMaterial] = Field(default_factory=list, exclude_if=lambda value: not value)
    content: CanvasCheckContent | None = Field(default=None, exclude_if=lambda value: value is None)
    repair_id: str | None = Field(None, exclude_if=lambda value: value is None)
    repairs: list[CanvasCheckRepair] = Field(default_factory=list, exclude_if=lambda value: not value)
    joint_products: list[CanvasCheckProduct | CanvasJointContent] = Field(default_factory=list, exclude_if=lambda value: not value)
    recheck: CanvasCheckRecheck | None = None
    automatic: bool = False


class CanvasBatchEntry(BaseModel):
    """一份可核对的材料。没有实际产物时仅返回目标和原因。"""
    key: str
    target_card_id: str
    current: bool
    revision: int
    basis: CanvasCheckBasis | None = None
    product: CanvasCheckProduct | None = None
    materials: list[CanvasCheckMaterial] = Field(default_factory=list, exclude_if=lambda value: not value)
    content: CanvasCheckContent | None = None
    check_model_id: str | None = None
    items: list[CanvasCheckItem] = Field(default_factory=list)
    estimated_calls: int = 0
    observation_method: str | None = None
    reason: str | None = None


class CanvasBatchRun(BaseModel):
    """核对指定顺序的材料摘要，拒绝重复选择。"""
    model_config = ConfigDict(extra='forbid')
    request_id: str = Field(min_length=1, max_length=64)
    stage: Literal['pre', 'post']
    quality: CanvasQualityCategory | None = Field(default=None, exclude_if=lambda value: value is None)
    check_model_id: str | None = Field(default=None, min_length=1, max_length=64)
    keys: list[Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{64}$')]] = Field(min_length=1)
    version_keys: list[Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{64}$')]] = Field(default_factory=list, exclude_if=lambda value: not value)
    item_ids: dict[str, str] = Field(default_factory=dict, exclude_if=lambda value: not value)
    expected_calls: int = Field(ge=0, strict=True)
