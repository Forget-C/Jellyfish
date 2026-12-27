"""统一生成编排的外部请求、内部命令与冻结快照契约。"""

from __future__ import annotations

from enum import Enum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.contracts.asset_prompts import AssetPromptAudit, AssetPromptReference, SupplementSource
from app.core.contracts.media import ImageMediaInput, VideoMediaInput
from app.core.contracts.text_generation import TextChatInput


class GenerationModality(str, Enum):
    """生成结果的模态。"""

    text = "text"
    image = "image"
    video = "video"


class GenerationDelivery(str, Enum):
    """调用方接收生成结果的固定交付协议。"""

    inline = "inline"
    streaming = "streaming"
    async_polling = "async_polling"


class GenerationTargetKind(str, Enum):
    """受信任业务目标的封闭集合。"""

    canvas_node = "canvas_node"
    experiment_session = "experiment_session"
    actor_portrait = "actor_portrait"
    appearance_candidate = "appearance_candidate"
    library_appearance_candidate = "library_appearance_candidate"
    asset_image_slot = "asset_image_slot"
    directing_unit = "directing_unit"
    directing_image = "directing_image"


# 外貌试验与指定演员补图共享图片执行边界，交付与可见范围仍按具体目标核对。
APPEARANCE_IMAGE_TARGETS = frozenset({
    GenerationTargetKind.appearance_candidate, GenerationTargetKind.library_appearance_candidate,
    GenerationTargetKind.actor_portrait,
})
# 生成请求未知时需跟踪原调用，归档也按同一组目标查回。
TRACKED_IMAGE_TARGETS = APPEARANCE_IMAGE_TARGETS | {"character_look_image_slot"}


class GenerationOperation(str, Enum):
    """由路由 Binder 派生的生成 operation。"""

    text_chat = "text_chat"
    image_generation = "image_generation"
    video_generation = "video_generation"


class GenerationTarget(BaseModel):
    """仅内部命令使用的可信业务目标。"""

    model_config = ConfigDict(extra="forbid")

    kind: GenerationTargetKind
    entity_id: str = Field(min_length=1)
    slot_id: str | None = None
    look_angle: str | None = None
    asset_type: Literal["actor", "character", "scene", "prop", "costume"] | None = None

    @model_validator(mode="after")
    def require_asset_type(self) -> "GenerationTarget":
        """资产槽位必须保留路径类别，不能用不同表中可能重复的数字 ID 猜测。"""
        if self.kind == GenerationTargetKind.asset_image_slot and self.asset_type is None:
            raise ValueError("asset image target requires asset_type")
        return self


class ImageGenerationOperationInput(BaseModel):
    """图片 operation 的可执行参数，不承载媒体 URL 或业务目标。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["image_generation"] = "image_generation"
    target_ratio: str | None = None
    resolution_profile: str | None = None
    count: int = Field(default=1, ge=1, le=10)
    size: str | None = None
    seed: int | None = None
    watermark: bool | None = None
    save_as_candidate: bool = Field(False, description="资产图仅保存候选结果，不自动替换槽位")


class VideoGenerationOperationInput(BaseModel):
    """视频 operation 的可执行参数，不承载媒体 URL 或业务目标。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["video_generation"] = "video_generation"
    ratio: str | None
    seconds: int | None = Field(default=None, ge=1)
    resolution: str | None = Field(default=None, min_length=1, max_length=20)
    audio: bool | None = None
    seed: int | None = None


TypedOperationInput = Annotated[
    TextChatInput | ImageGenerationOperationInput | VideoGenerationOperationInput,
    Field(discriminator="kind"),
]


class GenerationSubmitRequest(BaseModel):
    """业务路由接收的请求；目标、模态、operation 与 delivery 由路径决定。"""

    model_config = ConfigDict(extra="forbid")

    model_id: str | None = None
    execution_prompt: str | None = None
    media: ImageMediaInput | VideoMediaInput | None = None
    render_id: str | None = None
    asset_prompt_audit: AssetPromptAudit | None = None
    asset_references: list[AssetPromptReference] | None = None
    operation_input: TypedOperationInput

    @model_validator(mode="after")
    def require_prompt_for_prompt_operations(self) -> "GenerationSubmitRequest":
        """单提示词 operation 必须显式冻结最终提示词，聊天保留结构化消息。"""
        if isinstance(self.operation_input, (ImageGenerationOperationInput, VideoGenerationOperationInput)):
            has_video_media = isinstance(self.operation_input, VideoGenerationOperationInput) and isinstance(self.media, VideoMediaInput) and bool(self.media.frames.first or self.media.frames.last or self.media.frames.keys or self.media.subjects or self.media.reference_images)
            if not (self.execution_prompt or '').strip() and not has_video_media:
                raise ValueError("execution_prompt is required for image and video generation")
        if self.asset_prompt_audit is not None:
            audit = self.asset_prompt_audit
            references = self.media.references if isinstance(self.media, ImageMediaInput) else []
            if self.execution_prompt != audit.execution_prompt or [ref.file_id for ref in references] != audit.reference_file_ids:
                raise ValueError("资产预览与提交的提示词或参考图不一致，请更新预览")
        return self


class CandidateEditSource(BaseModel, extra="forbid"):
    """局改只取原候选中明确指定的一张，不依据当前界面位置重新选择。"""

    task_id: str = Field(min_length=1, max_length=64)
    ordinal: int = Field(ge=0, strict=True)
    file_id: str = Field(min_length=1, max_length=64)


PortraitAngle = Literal["UNKNOWN", "FRONT", "LEFT", "TOP", "BACK", "RIGHT", "THREE_QUARTER", "DETAIL"]


class PortraitEditSource(BaseModel, extra="forbid"):
    """档案照局改固定提交前核对的成员、原件与视角。"""

    image_id: int = Field(gt=0, strict=True)
    file_id: str = Field(min_length=1, max_length=64)
    view_angle: PortraitAngle


class CandidateDirection(BaseModel):
    """只保留本次确认的分项文字，主动再生时不反解提示词。"""

    actor_features: str
    performance: str
    style: str
    portrait_template: str
    suggestion: str


class CandidateView(BaseModel):
    """一项明确请求的视角，按用户提交顺序定位，与供应商返回先后无关。"""

    creation_id: str
    direction: CandidateDirection | None = None
    edit_source: CandidateEditSource | PortraitEditSource | None = None
    submitted_ns: int
    batch_id: str
    position: int
    total: int
    angle: PortraitAngle


class CandidateActor(BaseModel):
    """提交时的参考演员及按图片顺序核实的成员，仅作历史依据。"""

    id: str
    name: str
    image_ids: list[int | None]


class GenerationCommand(BaseModel):
    """Binder 交给 Submitter 的完整内部命令。"""

    model_config = ConfigDict(extra="forbid")

    modality: GenerationModality
    operation: GenerationOperation
    delivery: GenerationDelivery
    target: GenerationTarget
    request: GenerationSubmitRequest
    source_character_id: str | None = None
    candidate_actor: CandidateActor | None = None
    candidate_appearance: str | None = None
    candidate_view: CandidateView | None = None
    candidate_purposes: list[str] = Field(default_factory=list)


class FrozenGenerationConfig(BaseModel):
    """服务端私有执行配置；媒体任务及画布运行固定使用，不进入公开 DTO。"""
    model_config = ConfigDict(extra="forbid")
    model_name: str = Field(min_length=1)
    model_params: dict = Field(default_factory=dict)
    capability_profile: dict | None = Field(default=None, exclude_if=lambda value: value is None)
    # Omission keeps the original canvas stream entry point and saved model parameters.
    text_response_mode: Literal["streaming", "non_streaming"] | None = Field(
        default=None, exclude_if=lambda value: value is None,
    )
    provider_id: str = Field(min_length=1)
    provider_key: str = Field(min_length=1)
    runtime_model_id: str = Field(min_length=1)
    base_url: str | None


class ResolvedGenerationSnapshot(BaseModel):
    """Entity Gate 生成的异步任务参数快照。

    媒体任务在受理时补齐服务端私有 execution_config，执行与轮询均使用它。
    画布沿用整次运行受理时已固定的配置；其他文本任务保持原执行语义。
    """

    model_config = ConfigDict(extra="forbid")

    model_id: str
    canonical_target: GenerationTarget
    execution_config: FrozenGenerationConfig | None = Field(default=None, repr=False)
    expected_version_id: int | None = Field(default=None, ge=1)
    # 仅从定妆照任务回执恢复，避免在任务输入中重复存储。
    supplement_sources: list[SupplementSource] = Field(default_factory=list, exclude=True)
    prompt_revision_id: str | None = None
    media: ImageMediaInput | VideoMediaInput | None = None
    operation_input: TypedOperationInput
    execution_prompt: str | None = None
    asset_prompt_audit: AssetPromptAudit | None = None
    asset_references: list[AssetPromptReference] | None = None
