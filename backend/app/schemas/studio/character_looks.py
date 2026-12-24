"""角色定妆照公开读取结构。"""
from pydantic import BaseModel, ConfigDict

from app.models.types import AssetViewAngle


class LookImageRead(BaseModel):
    """实际图片及其当前选择。"""

    model_config = ConfigDict(from_attributes=True)
    id: str
    look_id: str
    file_id: str
    source: str
    view_angle: AssetViewAngle
    is_primary: bool
    is_view_default: bool


class CharacterLookRead(BaseModel):
    """只返回有可用图片的套别。"""

    id: str
    character_id: str
    name: str
    images: list[LookImageRead]
