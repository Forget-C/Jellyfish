"""正式剧本的场次、创作内容及实际保存依据。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ScriptItem(BaseModel):
    """保留用户输入的空白和换行，只拒绝全空内容。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'\S')
    kind: Literal['action']
    text: str = Field(pattern=r'\S')


class ScriptScene(BaseModel):
    """稳定场次标识独立于场序。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'\S')
    heading: str = Field(pattern=r'\S')
    items: list[ScriptItem] = Field(min_length=1)


class ScriptDraft(BaseModel):
    """手写稿提交时禁止空场和重复定位标识。"""
    model_config = ConfigDict(extra='forbid')
    scenes: list[ScriptScene] = Field(min_length=1)

    @model_validator(mode='after')
    def distinct_ids(self):
        """同一剧本内场次与内容都须可唯一定位。"""
        ids = [row.id for scene in self.scenes for row in (scene, *scene.items)]
        if len(ids) != len(set(ids)):
            raise ValueError('剧本场次或内容编号重复')
        return self


class AdoptedScript(ScriptDraft):
    """来源与正式原文快照由服务端填入，后续改稿不覆盖。"""
    origin: Literal['manual']
    source_text: str
