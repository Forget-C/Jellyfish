"""方案与独立画布共用的镜头表达，不含各自的来源与归属。"""
from pydantic import BaseModel, ConfigDict, Field, model_validator


class ShotContent(BaseModel):
    """预计时长以秒计，纯声音或无声镜头可留空另一项。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    intent: str = Field(min_length=1)
    picture: str = ""
    sound: str = ""
    technique: str = Field(min_length=1)
    duration: float = Field(gt=0, strict=True, allow_inf_nan=False)

    @model_validator(mode="after")
    def validate_expression(self):
        if not self.picture and not self.sound:
            raise ValueError("请填写画面或声音")
        return self
