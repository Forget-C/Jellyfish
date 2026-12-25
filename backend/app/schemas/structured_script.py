"""正式剧本的场次、创作内容及实际保存依据。"""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


_FIELDS = {
    'action': {'subject', 'objects', 'position'},
    'dialogue': {'speaker', 'addressee', 'delivery', 'performance'},
    'description': {'subject', 'scope'},
    'sound': {'source', 'space'},
    'screen_text': {'carrier'},
    'transition': {'position'},
    'note': {'category', 'scope', 'background'},
}


class ScriptItem(BaseModel):
    """保留用户输入的空白和换行，只拒绝全空内容。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'\S')
    kind: Literal['action', 'dialogue', 'description', 'sound', 'screen_text', 'transition', 'note']
    text: str = Field(pattern=r'\S')
    attributes: Annotated[dict[str, str], Field(default_factory=dict)]

    @model_validator(mode='after')
    def check_attributes(self):
        """局部时空跨类型适用，其余字段只由对应类型解释。"""
        if self.attributes.keys() - _FIELDS[self.kind] - {'location', 'time'}:
            raise ValueError('场内内容类型与字段不符')
        return self


class ScriptScene(BaseModel):
    """稳定场次标识独立于场序。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'\S')
    heading: str = ''
    source_number: str = ''
    title: str = ''
    location: str = ''
    interior_exterior: str = ''
    time_of_day: str = ''
    story_time: str = ''
    narrative_form: str = ''
    notes: str = ''
    requirements: str = ''
    items: list[ScriptItem] = Field(min_length=1)


class ScriptDraft(BaseModel):
    """手写稿提交时禁止空场和重复定位标识。"""
    model_config = ConfigDict(extra='forbid')
    notes: str = ''
    requirements: str = ''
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
