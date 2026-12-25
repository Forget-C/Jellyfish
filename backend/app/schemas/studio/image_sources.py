"""Contracts for creating assets from explicitly supplied image sources."""
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class UploadedAssetImage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_id: str = Field(min_length=1)
    view_angle: str = Field(pattern="^(FRONT|LEFT|TOP|BACK|UNKNOWN)$")


class ImageSourceRequest(BaseModel):
    """客户端身份用于重试；来源和权限只能由服务端决定。"""
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=255)
    project_id: str | None = Field(None, min_length=1, max_length=64)
    source_id: str | None = Field(None, min_length=1, max_length=64)
    supplementary_info: str | None = Field(None, max_length=8000)
    primary_file_id: str | None = Field(None, min_length=1)
    images: list[UploadedAssetImage] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def trim_name(cls, value):
        if not value.strip():
            raise ValueError("名称不能为空")
        return value.strip()

    @model_validator(mode="after")
    def require_one_source(self):
        if bool(self.source_id) == bool(self.images):
            raise ValueError("请选择来源或至少上传一张图片")
        return self


class CandidatePhoto(UploadedAssetImage):
    """原件须匹配选中任务的指定输出。"""
    # 档案照局改可沿用既有成员的右侧、四分之三侧面或细节视角。
    view_angle: str = Field(pattern="^(FRONT|LEFT|TOP|BACK|UNKNOWN|RIGHT|THREE_QUARTER|DETAIL)$")
    task_id: str = Field(min_length=1, max_length=64)
    ordinal: int = Field(ge=0, strict=True)


class CandidateAdoption(BaseModel):
    """一次补入同一演员的完整确认范围。"""
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    project_id: str | None = Field(..., min_length=1, max_length=64)
    images: list[CandidatePhoto] = Field(min_length=1)

    @field_validator("images")
    @classmethod
    def unique_photos(cls, images):
        if len({image.file_id for image in images}) != len(images):
            raise ValueError("请勿重复选择同一张照片")
        return images
