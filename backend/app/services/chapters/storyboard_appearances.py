"""故事身份内的稳定形象关联。名称只用于显示，改名不改变生成依据。"""
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field

from app.core.contracts.directing.common import Contract, Identity, Text


class AppearanceChoice(Contract):
    """指定已有形象或新建具名形象。缺省沿用原关联，default 为身份内唯一的未命名形象。"""

    appearance_id: Identity | None = None
    appearance_name: Text | None = Field(default=None, max_length=64)


def choose_appearance(draft, story, choice: AppearanceChoice, current='default'):
    """只在目标身份中复用 ID，禁止按同名自动合并。"""
    options = draft.appearances.setdefault(story, {})
    if choice.appearance_name:
        if choice.appearance_id:
            raise HTTPException(422, '请选择已有形象或填写新形象名称')
        key = uuid4().hex
        options[key] = {'name': choice.appearance_name.strip()}
        return key
    key = choice.appearance_id or current
    if key != 'default' and key not in options:
        raise HTTPException(409, '请重新核对所属分组和形象')
    return key


def validate_appearances(objects):
    """同一场内按类型、故事身份与具体形象校验唯一性。"""
    if len({(obj.kind, obj.story_id or obj.id, obj.appearance_id) for obj in objects}) != len(objects):
        raise HTTPException(409, '本场已有同一身份的相同形象，请选择其他形象')
