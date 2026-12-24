"""明确选择一张图片补入角色档案。"""
from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.asset_prompts import AssetPromptReference
from app.models.types import AssetViewAngle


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
