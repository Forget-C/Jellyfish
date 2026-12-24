"""角色定妆照公开读取结构。"""
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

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


class LookUploadChoice(BaseModel):
    """仅接收该角色下的上传回执，保留原列表位置。"""

    model_config = ConfigDict(extra="forbid")
    upload_id: UUID
    view_angle: str = Field(pattern="^(FRONT|LEFT|TOP|BACK)$")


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
