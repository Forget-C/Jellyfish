"""演员图片（ActorImage）schemas。"""

from __future__ import annotations

from uuid import UUID
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.contracts.asset_prompts import validate_display_overrides

from app.models.studio import AssetQualityLevel, AssetViewAngle


ActorViewAngle = AssetViewAngle | Literal["UNKNOWN"]


class ActorImageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    actor_id: str
    quality_level: AssetQualityLevel = AssetQualityLevel.low
    view_angle: ActorViewAngle = AssetViewAngle.front
    is_view_default: bool = False
    is_primary: bool = False
    file_id: str | None = None
    width: int | None = None
    height: int | None = None
    format: str = "png"
    prompt_overrides: dict[str, str] = Field(default_factory=dict, description="此图片的展示提示词变量覆盖")


class ActorImageCreate(BaseModel):
    """创建演员图片槽位，并允许预设该视图的展示变量覆盖。"""

    request_id: UUID | None = Field(None, description="同一次提交重试时沿用，改动内容请重新分配")
    quality_level: AssetQualityLevel = AssetQualityLevel.low
    view_angle: ActorViewAngle = AssetViewAngle.front
    is_view_default: bool = False
    is_primary: bool = False
    file_id: str | None = None
    width: int | None = None
    height: int | None = None
    format: str = "png"
    prompt_overrides: dict[str, str] = Field(default_factory=dict)


    @field_validator("prompt_overrides")
    @classmethod
    def _validate_overrides(cls, value):
        """图片级设置仅允许调整展示方式。"""
        return validate_display_overrides(value)


class ActorImageUpdate(BaseModel):
    """局部更新演员图片槽位；覆盖仅作用于当前图片。"""

    is_view_default: bool = False
    is_primary: bool = False
    quality_level: AssetQualityLevel | None = None
    view_angle: ActorViewAngle | None = None
    file_id: str | None = None
    width: int | None = None
    height: int | None = None
    format: str | None = None
    prompt_overrides: dict[str, str] | None = None


    @field_validator("prompt_overrides")
    @classmethod
    def _validate_overrides(cls, value):
        """图片级设置仅允许调整展示方式。"""
        return validate_display_overrides(value)


class ActorImageChoice(BaseModel):
    """设主图或视角默认图前，核对目标成员和本次涉及的旧选择。"""

    model_config = ConfigDict(extra="forbid")
    file_id: str
    view_angle: ActorViewAngle
    primary: int | None = Field(default=None, strict=True)
    view_default: int | None = Field(default=None, strict=True)


class AngleSelection(BaseModel):
    """用户操作时看到的原件和两个视角的默认成员。"""

    model_config = ConfigDict(extra="forbid")
    file_id: str
    view_angle: ActorViewAngle
    source_default: int | None = Field(strict=True)
    target_default: int | None = Field(strict=True)


class ActorAngleCorrection(BaseModel):
    """校正只接受当前开放的明确视角，历史值仍可作为来源。"""

    model_config = ConfigDict(extra="forbid")
    view_angle: Literal["FRONT", "LEFT", "TOP", "BACK"]
    expected: AngleSelection


class ActorPhotoRemoval(BaseModel):
    """仅返回本次解除会改变的选择和可披露的阻止原因。"""

    review: str
    file_id: str
    view_angle: str
    last: bool
    primary: bool
    view_default: bool
    next_primary: int | None
    next_default: int | None
    blockers: list[str]
