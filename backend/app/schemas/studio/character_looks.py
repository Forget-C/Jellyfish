"""角色定妆照公开读取结构。"""
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.types import AssetViewAngle


class LookActorChoice(BaseModel):
    """仅接受项目演员身份，名称及来源由服务端核实。"""

    model_config = ConfigDict(extra="forbid")
    actor_id: str = Field(min_length=1, max_length=64)


class LookActorRead(BaseModel):
    """定妆图片采用演员时的项目档案快照。"""

    id: str
    name: str
    origin: str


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
    actual_actor: LookActorRead | None = None


class LookNotes(BaseModel):
    """各项可单独清空，文字不代表建立了资源引用。"""

    model_config = ConfigDict(str_strip_whitespace=True)
    description: str | None = Field(default=None, max_length=16000)
    hair_makeup: str | None = Field(default=None, max_length=16000)
    costume: str | None = Field(default=None, max_length=16000)
    props: str | None = Field(default=None, max_length=16000)
    requirements: str | None = Field(default=None, max_length=16000)


class CharacterLookPatch(LookNotes):
    """只更新请求中出现的字段，套名不能清空。"""

    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, min_length=1, max_length=255)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("请输入套名")
        return value


class CharacterLookRead(LookNotes):
    """只返回有可用图片的套别。"""

    id: str
    character_id: str
    name: str
    images: list[LookImageRead]
