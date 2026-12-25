"""明确选择一张图片补入角色档案。"""
from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.asset_prompts import AssetPromptReference
from app.models.types import AssetViewAngle
from app.schemas.studio.cast_images import ActorViewAngle


class ProfileLookSource(BaseModel):
    """核对来源套、成员和选择时的文件，防止使用已替换的图。"""

    model_config = ConfigDict(extra="forbid")
    look_id: str = Field(min_length=1, max_length=64)
    image_id: str = Field(min_length=1, max_length=64)
    file_id: str = Field(min_length=1, max_length=64)


class ProfileImageChoice(BaseModel):
    """档案视角由创作者单独确认。"""

    model_config = ConfigDict(extra="forbid")
    source: ProfileLookSource | AssetPromptReference
    view_angle: AssetViewAngle


class ReviewedProfileImage(BaseModel):
    """人物入库时，创作者实际核对过的档案成员和选择。"""

    model_config = ConfigDict(extra="forbid", from_attributes=True)
    id: int = Field(gt=0)
    file_id: str = Field(min_length=1, max_length=64)
    view_angle: ActorViewAngle
    is_primary: bool
    is_view_default: bool
    copy_primary: bool | None = Field(None, strict=True, description="本成员是否为演员副本主图")
    copy_view_default: bool | None = Field(None, strict=True, description="本成员是否为演员副本该视角默认图")
