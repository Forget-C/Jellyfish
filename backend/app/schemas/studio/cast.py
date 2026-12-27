"""演员/角色及关联表 schemas。"""

from __future__ import annotations

from typing import Literal, Self
from uuid import UUID
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.studio_assets import needs_detail_confirmation
from app.schemas.studio.cast_images import ActorViewAngle
from app.schemas.studio.asset_fields import ActorFields
from app.schemas.studio.profile_images import ReviewedProfileImage

from app.core.contracts.asset_prompts import AssetPromptReference

from app.models.studio import ProjectStyle, ProjectVisualStyle


class ActorCopyFields(ActorFields):
    """只核对显式选择的档案项，风格来自演员本身。"""

    tags: list[str] | None = None
    visual_style: ProjectVisualStyle | None = None
    style: ProjectStyle | None = None


class ActorBase(BaseModel):
    id: str = Field(..., description="演员 ID")
    name: str = Field(..., description="名称")
    tags: list[str] = Field(default_factory=list, description="标签")
    prompt_template_id: str | None = Field(None, description="提示词模板 ID（可空）")
    view_count: int = Field(1, ge=1, description="计划为该演员生成的视角图片数量（不含分镜帧）")
    style: ProjectStyle = Field(ProjectStyle.real_people_city, description="题材/风格")
    visual_style: ProjectVisualStyle = Field(ProjectVisualStyle.live_action, description="画面表现形式（真人/动漫等）")


class ActorCreate(ActorFields, ActorBase):
    """创建演员的身份设定，不接收派生描述写入。"""

    adopt_reference: AssetPromptReference | None = None

    references: list[AssetPromptReference] = Field(default_factory=list)

    project_id: str | None = Field(None, description="所属项目；不传时创建共享资产")
    chapter_id: str | None = Field(None, description="可选：章节 ID")

    @field_validator("project_id", "chapter_id", mode="before")
    @classmethod
    def _blank_link_ids(cls, v: object) -> object:
        if v is None:
            return None
        if isinstance(v, str) and not v.strip():
            return None
        return v

    @model_validator(mode="after")
    def _link_scope(self) -> Self:
        if self.chapter_id and not self.project_id:
            raise ValueError("project_id is required when chapter_id is set")
        return self


class ActorDerive(ActorFields):
    """只接受新演员的独立资料和核对过的归属，不接受选角、参考或任务。"""

    id: str = Field(min_length=1, max_length=64)
    name: str
    project_id: str | None
    expected_actor_fields: ActorCopyFields | None = Field(None, description="衍生时沿用的来源字段原值，手改及清空项不参与核对")
    expected_profile_images: list[ReviewedProfileImage] = Field(default_factory=list, description="衍生时确认的同范围档案照及显示选择")
    tags: list[str] = Field(default_factory=list)
    style: ProjectStyle = ProjectStyle.real_people_city
    visual_style: ProjectVisualStyle = ProjectVisualStyle.live_action


class ActorUpdate(ActorFields):
    """局部更新演员设定，区分未传与显式清空。"""

    expected_references: list[AssetPromptReference] = Field(
        default_factory=list, description="更新长期参考时必须提供原列表，原先为空时传 []",
    )
    expected_settings: dict[str, str | list[str] | None] = Field(
        default_factory=dict, description="更新文字、标签或风格时逐字段提供对应原值，不含图片参考和详情开放标记",
    )
    references: list[AssetPromptReference] = Field(default_factory=list)

    details_editable: bool | None = None
    name: str | None = None
    tags: list[str] | None = None
    prompt_template_id: str | None = None
    view_count: int | None = Field(None, ge=1)
    style: ProjectStyle | None = None
    visual_style: ProjectVisualStyle | None = None


class SourceInfo(BaseModel):
    """对象来源只由创建工作流写入。"""
    origin: str = "created"
    source_kind: str | None = None
    source_id: str | None = None


class ActorRead(SourceInfo, ActorFields, ActorBase):
    """返回演员设定及后端派生的完整描述。"""

    style: ProjectStyle | None = None
    created_at: datetime | None = None
    visual_style: ProjectVisualStyle | None = None

    references: list[AssetPromptReference] = Field(default_factory=list)

    library_copy_id: str | None = None
    source_character_id: str | None = None
    details_editable: bool = False
    project_id: str | None = Field(None, description="所属项目；空值表示共享资产")
    description: str = Field("", description="只读完整描述")
    model_config = ConfigDict(from_attributes=True)

    thumbnail: str = Field("", description="缩略图下载地址")

    @model_validator(mode="after")
    def _effective_description(self) -> Self:
        """保留原始字段供首次核对，派生描述仅供已生效的演员资料复用。"""
        if needs_detail_confirmation(self.origin, self.details_editable):
            self.description = ""
        return self


class CharacterBase(BaseModel):

    references: list[AssetPromptReference] = Field(default_factory=list)
    id: str = Field(..., description="角色 ID")
    project_id: str = Field(..., description="所属项目 ID")
    name: str = Field(..., description="角色名称")
    description: str = Field("", description="角色描述")
    style: ProjectStyle = Field(ProjectStyle.real_people_city, description="题材/风格")
    visual_style: ProjectVisualStyle = Field(ProjectVisualStyle.live_action, description="画面表现形式（现实/动漫等）")


class CharacterCreate(CharacterBase):
    """创建项目角色及明确图片参考，拒绝未声明的字段。"""

    default_actor_id: str | None = Field(None, description="建档时明确指定的本项目演员 ID")

    adopt_reference: AssetPromptReference | None = None

    model_config = ConfigDict(extra="forbid")

    chapter_id: str | None = Field(None, description="可选：章节 ID")

    @field_validator("project_id", "chapter_id", mode="before")
    @classmethod
    def _blank_link_ids(cls, v: object) -> object:
        if v is None:
            return None
        if isinstance(v, str) and not v.strip():
            return None
        return v

    @model_validator(mode="after")
    def _link_scope(self) -> Self:
        if self.chapter_id and not self.project_id:
            raise ValueError("project_id is required when chapter_id is set")
        return self


class CharacterUpdate(BaseModel):
    """更新角色自身设定和明确参考，拒绝未知分类字段。"""

    expected_references: list[AssetPromptReference] = Field(
        default_factory=list, description="更新长期参考时必须提供原列表，原先为空时传 []",
    )
    expected_settings: dict[str, str | list[str] | None] = Field(
        default_factory=dict, description="更新文字、标签或风格时逐字段提供对应原值，不含图片参考和详情开放标记",
    )
    references: list[AssetPromptReference] = Field(default_factory=list)

    model_config = ConfigDict(extra="forbid")

    details_editable: bool | None = None
    name: str | None = None
    description: str | None = None
    style: ProjectStyle | None = None
    visual_style: ProjectVisualStyle | None = None


class RoleCover(BaseModel):
    """角色列表展示专用，不代表选用图片。"""

    actor_name: str | None = None
    look_count: int = 0
    url: str = ""
    look_name: str | None = None
    preferred: bool = False
    actual_actor_name: str | None = None
    different_actor: bool = False


class CharacterRead(SourceInfo, CharacterBase):
    role_cover: RoleCover | None = None
    default_actor_id: str | None = None
    details_editable: bool = False
    created_at: datetime | None = None
    style: ProjectStyle | None = None
    visual_style: ProjectVisualStyle | None = None

    library_copy_id: str | None = None
    model_config = ConfigDict(from_attributes=True)

    thumbnail: str = Field("", description="缩略图下载地址")


class RemovalLook(BaseModel):
    """定妆照与实际借图人。"""

    id: str
    name: str
    borrowers: list[str]


class CastRemoval(BaseModel):
    """删除项影响按实际归属列出。"""

    references: list[AssetPromptReference]
    performer_credits: list[str]
    roles: list[str]
    looks: list[RemovalLook]
    name: str
    image_count: int
    default_actor: str | None
    blockers: list[str]
    review: str


class ActorDisplayChoice(BaseModel):
    """核对目标已有成员或本次追加的来源成员和即将替换的显示位置。"""

    model_config = ConfigDict(extra="forbid")
    position: Literal["primary", "view_default"]
    appended: bool = Field(False, strict=True, description="选用本次追加的来源成员，确认后指向其新副本")
    previous_id: int | None = Field(gt=0, strict=True)
    id: int = Field(gt=0, strict=True)
    file_id: str = Field(min_length=1, max_length=64)
    view_angle: ActorViewAngle


class ActorLibraryReceipt(BaseModel):
    """仅首次追加成功返回来源成员到新增目标成员的编号映射，重放时映射为空。"""

    request_id: str
    target_id: str
    appended_ids: dict[str, int]


class ActorLibraryUpdate(BaseModel):
    """逐项核对双方已保存的演员资料。最终非空值与明确清空的字段分开提交。"""

    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    target_id: str = Field(min_length=1, max_length=64)
    expected_source: ActorCopyFields
    expected_target: ActorCopyFields
    values: ActorCopyFields
    clear: list[str] = Field(default_factory=list)
    display_choices: list[ActorDisplayChoice] = Field(default_factory=list)
    append_images: list[ReviewedProfileImage] = Field(default_factory=list)
    retained_images: list[ReviewedProfileImage] | None = None

    @model_validator(mode="after")
    def _reviewed_fields(self) -> Self:
        values = self.values.model_dump(exclude_unset=True)
        keys = set(self.clear) | values.keys()
        if bool(self.append_images) != (self.retained_images is not None):
            raise ValueError("追加时请核对目标现有档案照")
        if any(row.copy_primary is not None or row.copy_view_default is not None
               for row in self.append_images + (self.retained_images or [])):
            raise ValueError("追加不能指定默认图")
        dependencies = {(row.id, row.file_id, row.view_angle) for row in self.append_images}
        if any(row.appended and (row.id, row.file_id, row.view_angle) not in dependencies
               for row in self.display_choices):
            raise ValueError("请一起确认默认图所需的档案照")
        positions = [None if row.position == "primary" else row.view_angle for row in self.display_choices]
        if "UNKNOWN" in positions or len(set(positions)) != len(positions):
            raise ValueError("请为主图和每个明确视角分别选择一张档案照")
        if not (keys or self.append_images or self.display_choices) or len(keys) != len(self.clear) + len(values):
            raise ValueError("请选择变化，清空项不能重复或同时赋值")
        if keys != self.expected_source.model_fields_set or keys != self.expected_target.model_fields_set:
            raise ValueError("请逐项核对双方原值")
        for value in values.values():
            if not value or isinstance(value, str) and not value.strip():
                raise ValueError("请明确选择清空")
            if isinstance(value, list) and any(not tag.strip() for tag in value):
                raise ValueError("标签不能为空")
        return self
