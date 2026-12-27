"""方案与独立画布共用的镜头表达，不含各自的来源与归属。"""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class PlayerImage(BaseModel, extra="forbid", str_strip_whitespace=True, json_schema_mode_override="validation"):
    """固定原件和用途，不以图片顺序或人物姓名定位。"""
    file_id: str = Field(min_length=1, max_length=64)
    object_id: str = Field(min_length=1)
    purpose: str = Field(min_length=1, max_length=500)
    source: Literal["shot", "scene"]
    input_order: int | None = Field(None, strict=True, ge=1, le=2147483647, exclude_if=lambda v: v is None)


class ShotPlayer(BaseModel, extra="forbid", str_strip_whitespace=True):
    """按参与者编号记录本镜调度，同一故事身份可同时出现多次。"""
    participant_id: str = Field(min_length=1)
    reference: PlayerImage | Literal["none", "review"] | None = Field(None, exclude_if=lambda v: v is None)
    alias: str = ""
    interval: str = ""
    position: str = ""
    gaze: str = ""
    holding: str = ""
    action: str = ""
    belief: str = Field("", exclude_if=lambda v: not v)


class ShotTransfer(BaseModel, extra="forbid", str_strip_whitespace=True):
    """只记录实际换手的瞬间，递出准备和观看不重复登记。"""
    prop: str = Field(min_length=1)
    giver: str = Field(min_length=1)
    receiver: str = Field(min_length=1)
    from_hand: str = Field(min_length=1)
    to_hand: str = Field(min_length=1)
    moment: str = Field(min_length=1)


class ShotStaging(BaseModel, extra="forbid", str_strip_whitespace=True, json_schema_mode_override="validation"):
    """仅为本镜的表演和承接安排，不改变剧本和剧情事实。"""
    players: list[ShotPlayer] = Field(default_factory=list, exclude_if=lambda v: not v)
    phase: str = ""
    continuity: str = ""
    transfer: Annotated[ShotTransfer | None, Field(exclude_if=lambda v: v is None)] = None
    ownership: str = Field("", exclude_if=lambda v: not v)
    audience: str = Field("", exclude_if=lambda v: not v)

    @model_validator(mode="after")
    def check_players(self):
        keys = {player.participant_id for player in self.players}
        if len(keys) != len(self.players):
            raise ValueError("同一参与者只能安排一次")
        orders = [p.reference.input_order for p in self.players
                  if isinstance(p.reference, PlayerImage) and p.reference.input_order is not None]
        if len(set(orders)) != len(orders):
            raise ValueError("同镜图片输入顺序不能重复")
        if transfer := self.transfer:
            if transfer.giver == transfer.receiver or not {transfer.giver, transfer.receiver} <= keys:
                raise ValueError("请选择本镜两位不同的参与者交接")
        return self


class ShotContent(BaseModel):
    """预计时长以秒计，纯声音或无声镜头可留空另一项。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, json_schema_mode_override="validation")
    intent: str = Field(min_length=1)
    picture: str = ""
    sound: str = ""
    technique: str = Field(min_length=1)
    staging: ShotStaging | None = Field(None, exclude_if=lambda v: v is None)
    duration: float = Field(gt=0, strict=True, allow_inf_nan=False)

    @model_validator(mode="after")
    def validate_expression(self):
        if not self.picture and not self.sound:
            raise ValueError("请填写画面或声音")
        return self
