"""角色定妆照公开读取结构。"""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.contracts.asset_prompts import AssetPromptOptions, AssetPromptReference, LookActorRead, SupplementSource
from app.models.types import AssetViewAngle


LookViewAngle = Literal["FRONT", "LEFT", "RIGHT", "TOP", "BACK", "THREE_QUARTER", "DETAIL", "UNKNOWN"]


class LookImageSelection(BaseModel):
    """核对用户看到的目标视角和对应范围内的原选择。"""

    model_config = ConfigDict(extra="forbid")
    expected_angle: LookViewAngle
    expected_image_id: str | None = Field(min_length=1, max_length=64)


class LookAngleCorrection(BaseModel):
    """仅核对涉及的原视角与两侧默认图，不要求整套版本一致。"""

    model_config = ConfigDict(extra="forbid")
    expected_angle: LookViewAngle
    view_angle: LookViewAngle
    previous_default_id: str | None
    destination_default_id: str | None


class LookActorChoice(BaseModel):
    """仅接受项目演员身份，名称及来源由服务端核实。"""

    model_config = ConfigDict(extra="forbid")
    actor_id: str = Field(min_length=1, max_length=64)


class LookImageRead(BaseModel):
    """实际图片及其当前选择。"""

    model_config = ConfigDict(from_attributes=True)
    id: str
    look_id: str
    file_id: str
    source: str
    view_angle: LookViewAngle
    is_primary: bool
    is_view_default: bool
    actual_actor: LookActorRead | None = None


class LookNotes(BaseModel):
    """各项可单独清空，文字不代表建立了资源引用。"""

    model_config = ConfigDict(str_strip_whitespace=True)
    references: list[AssetPromptReference] = Field(default_factory=list)
    description: str | None = Field(default=None, max_length=16000)
    hair_makeup: str | None = Field(default=None, max_length=16000)
    costume: str | None = Field(default=None, max_length=16000)
    props: str | None = Field(default=None, max_length=16000)
    requirements: str | None = Field(default=None, max_length=16000)


class LookEditValues(LookNotes):
    """只更新请求中出现的字段，套名不能清空。"""

    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, min_length=1, max_length=255)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("请输入套名")
        return value


class CharacterLookPatch(LookEditValues):
    """按字段核对修改前的值。"""

    expected: LookEditValues


class PrepareLook(BaseModel):
    """首次生成前保存独立套别。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID
    name: str = Field(min_length=1, max_length=255)


class ProfileLook(PrepareLook):
    """直接采用明确核对过的项目演员档案成员和原文件。"""

    explicit_actor: bool = Field(False, strict=True, exclude_if=lambda value: not value,
                                 description="已单独选择项目演员，未指定时要求仍为角色默认演员")
    actor_id: str = Field(min_length=1, max_length=64)
    profile_image_id: int = Field(gt=0, strict=True)
    file_id: str = Field(min_length=1, max_length=64)


class GenerateLook(AssetPromptOptions):
    """从已保存套别重新渲染并提交一个视角。"""

    request_id: UUID
    in_place_trial: bool = Field(False, strict=True, exclude_if=lambda value: not value,
                                 description="明确在原套试做新人，区分普通补图与换角重制")
    expected_render_id: str | None = Field(None, pattern="^[0-9a-f]{64}$", exclude_if=lambda value: value is None,
                                           description="已核对的定妆照预览，输入变化后须重新预览")
    supplement_sources: list[SupplementSource] = Field(default_factory=list, exclude_if=lambda items: not items)
    look_image_id: str | None = Field(None, min_length=1, max_length=64, description="局部修改所选的定妆照成员")
    actual_actor_id: str | None = Field(None, min_length=1, max_length=64, description="局改须与原图实际演员一致，未记录时留空")
    model_id: str = Field(min_length=1)
    view_angle: AssetViewAngle

    @model_validator(mode="after")
    def require_generation_angle(self):
        """编辑沿用原图视角，新增图片限于可生成的四种视角。"""
        if not self.look_image_id and self.view_angle not in {"FRONT", "LEFT", "TOP", "BACK"}:
            raise ValueError("请选择可生成的视角")
        return self


class LookGenerationRead(BaseModel):
    """仅任务私有读取者可见提交时的实际输入。"""

    actual_actor: LookActorRead | None = None
    look_image_id: str | None = Field(None, min_length=1, max_length=64, description="局部修改所选的定妆照成员")
    references: list[AssetPromptReference]
    supplement_sources: list[SupplementSource] = Field(default_factory=list)
    reference_names: dict[str, str] = Field(default_factory=dict)
    execution_prompt: str
    model_name: str
    file_id: str | None = None


class LookTaskBasis(LookGenerationRead):
    """仅从任务受理时的记录投影。历史未留存的资料不回查当前资源。"""

    character_id: str
    look_id: str
    character_name: str | None = None
    look_name: str | None = None
    action: Literal["create", "append", "edit", "remake", "trial"] | None = None
    view_angle: AssetViewAngle
    instructions: dict[str, str]
    count: int | None = None
    reference_file_ids: list[str]


class AdoptLookOutput(BaseModel):
    """改投仅接受用户明确核对的另一套和原任务图片。"""

    model_config = ConfigDict(extra="forbid")
    file_id: str
    target_look_id: str
    request_id: UUID


class LookTaskRead(BaseModel):
    """套别下可恢复的任务进度。"""

    task_id: str
    view_angle: AssetViewAngle
    status: str
    delivery_status: str | None = None
    archive_action: Literal["retrieve", "check_storage", "unavailable"] | None = None
    archive_source: str | None = None
    archive_successor: str | None = None
    submission_unknown: bool = False
    archived_file_id: str | None = None
    error: str | None = None
    generation: LookGenerationRead | None = None


class LookOrigin(BaseModel):
    """衍生时的来源，仅供追溯，不作为当前读写凭据。"""

    character_id: str
    character_name: str
    look_id: str
    look_name: str
    remake_actor_id: str | None = None
    source_images: dict[str, str]  # 新成员到原成员


class DeriveImage(BaseModel):
    """锁定原成员及其文件。"""

    model_config = ConfigDict(extra="forbid")
    image_id: str = Field(min_length=1, max_length=36)
    file_id: str = Field(min_length=1, max_length=64)
    actor_id: str | None = Field(default=None, min_length=1, max_length=64)


class PreferredLookChoice(BaseModel):
    """显式提交看到的原常用造型，传空取消。"""

    model_config = ConfigDict(extra="forbid")
    look_id: str | None
    expected_look_id: str | None


class LookRemoval(LookNotes):
    """仅核对确认时的角色、套别、说明、参考和成员，不接收任务详情作为删除依据。"""

    id: str
    character_id: str
    name: str
    preferred: bool = False
    images: list[LookImageRead]


class DeriveLook(LookNotes, PrepareLook):
    """按确认顺序衍生独立成员。提供原套快照时允许编辑新套说明。"""

    target_character_id: str | None = Field(default=None, min_length=1, max_length=64)
    images: list[DeriveImage]
    expected_source: LookRemoval | None = None
    remake_actor_id: str | None = Field(None, min_length=1, max_length=64)

    expected_default_actor_id: str | None = Field(
        None, min_length=1, max_length=64, description="场次按另选人选重制时核对项目默认，显式 null 表示未选角。省略时按项目默认重制。")

    @model_validator(mode="after")
    def check_remake(self):
        """重制只沿用设计，不把旧人成员复制到新套。"""
        if self.remake_actor_id:
            if self.images or not self.expected_source or self.target_character_id:
                raise ValueError("重制须核对原套，不能复制图片或更换角色")
            if any(ref.role not in {"costume", "prop"} for ref in self.references):
                raise ValueError("重制只可沿用服装和道具参考")
        elif "expected_default_actor_id" in self.model_fields_set:
            raise ValueError("仅换角重制可指定默认演员快照")
        elif not self.images:
            raise ValueError("请选择衍生图片")
        return self


class CharacterLookRead(LookRemoval):
    """管理视图可包含准备中的套别，此时 images 为空。"""

    derived_from: LookOrigin | None = None
    tasks: list[LookTaskRead] = Field(default_factory=list)


class LookUploadChoice(BaseModel):
    """上传使用暂存回执，项目文件使用本次选图标识并附原文件编号。"""

    model_config = ConfigDict(extra="forbid")
    upload_id: UUID
    file_id: str | None = Field(None, min_length=1, max_length=64)
    actual_actor_id: str | None = Field(None, min_length=1, max_length=64)
    view_angle: LookViewAngle


class LookUploadBatch(BaseModel):
    """逐张确认的有序图片。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    images: list[LookUploadChoice] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_uploads(self):
        """同一回执不能作为两个成员。"""
        if len({row.upload_id for row in self.images}) != len(self.images):
            raise ValueError("请移除重复上传项")
        return self


class ConfirmLookUploads(LookUploadBatch):
    """新建套别需要名称与幂等标识。"""

    name: str = Field(min_length=1, max_length=255)
    request_id: UUID


class BorrowLookImage(BaseModel):
    """选择时看到的完整来源，任何一级错配都拒绝保存。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    source_character_id: str = Field(min_length=1, max_length=64)
    look_id: str = Field(min_length=1, max_length=36)
    image_id: str = Field(min_length=1, max_length=36)
    file_id: str = Field(min_length=1, max_length=64)
    purpose: str = Field(min_length=1, max_length=255)


class ReplaceBorrowedLook(BorrowLookImage):
    """替换图片或用途时确认原借用仍与看到的一致。"""

    expected_purpose: str = Field(min_length=1, max_length=255)


class BorrowedLookRead(BorrowLookImage):
    """仅返回借用图片与来源标识，不复制原套资料。"""

    character_id: str
    source_name: str
    look_name: str
    borrowed_source_name: str | None = None
    borrowed_look_name: str | None = None
    view_angle: LookViewAngle


class CastingDifference(BaseModel):
    """仅在当前选角与成员记录的演员身份均明确且不同时返回。"""

    image_id: str
    actor_id: str
    actor_name: str
    retained: bool


class LookProfile(DeriveImage):
    """以一张已核对的造型图建立项目演员或补入已有演员档案。"""

    request_id: UUID
    name: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"\S")
    target_actor_id: str | None = Field(default=None, min_length=1, max_length=64)
    view_angle: LookViewAngle

    @model_validator(mode="after")
    def one_target(self):
        """新演员名称和已有演员必须二选一。"""
        if bool(self.name) == bool(self.target_actor_id):
            raise ValueError("请选择已有演员或填写新演员名称")
        return self


class LookRegenerationPreview(BaseModel):
    """按任务重建的新输入，核对后独立提交。"""

    basis: LookTaskBasis
    render_id: str


class ConfirmLookRegeneration(BaseModel):
    """仅确认服务端解析的依据，不允许覆盖原图或提示词。"""

    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    render_id: str = Field(pattern="^[0-9a-f]{64}$")
