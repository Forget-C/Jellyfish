"""方案与独立画布共用的镜头制作位置。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ShotProductionPosition(BaseModel):
    """镜头内按稳定身份记录用途和动作范围，顺序只决定展示与衔接。"""
    model_config = ConfigDict(extra='forbid')
    position_id: str = Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')
    purpose: Literal['start_frame', 'end_frame', 'key_frame', 'image', 'video', 'segment',
                     'external', 'live_action', 'audio', 'black', 'post', 'note']
    start: str = ''
    end: str = ''
    handoff: str = ''
    intent: str = ''
