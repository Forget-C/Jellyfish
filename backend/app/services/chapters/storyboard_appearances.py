"""故事身份内的稳定形象关联。名称只用于显示，改名不改变生成依据。"""
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field

from app.core.contracts.directing.common import Contract, Identity, Text


class AppearanceChoice(Contract):
    """指定已有形象或新建具名形象。缺省沿用原关联，default 为身份内唯一的未命名形象。"""

    appearance_id: Identity | None = None
    appearance_name: Text | None = Field(default=None, max_length=64)


def choose_appearance(draft, story, choice: AppearanceChoice, current='default', source=None):
    """只在目标身份中复用 ID，禁止按同名自动合并。"""
    options = draft.appearances.setdefault(story, {})
    if source and source != story and not choice.appearance_id and not choice.appearance_name:
        name = draft.appearances.get(source, {}).get(current, {}).get('name')
        if name:
            if any(profile.get('name') == name for profile in options.values()):
                raise HTTPException(409, '请选择复用同名形象或独立保留')
            choice = AppearanceChoice(appearance_name=name)
        elif current != 'default':
            raise HTTPException(409, '请重新核对所属分组和形象')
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


def copy_appearance(draft, source, target, appearance):
    """拆分时形象 ID 只在新身份内复用，复制资料，避免共享可变描述。"""
    profile = draft.appearances.get(source, {}).get(appearance)
    if profile is not None:
        draft.appearances.setdefault(target, {}).setdefault(appearance, profile.copy())
    elif appearance != 'default':
        raise HTTPException(409, '请重新核对所属分组和形象')


def validate_appearances(objects):
    """同一场内按类型、故事身份与具体形象校验唯一性。"""
    if len({(obj.kind, obj.story_id or obj.id, obj.appearance_id) for obj in objects}) != len(objects):
        raise HTTPException(409, '本场已有同一身份的相同形象，请选择其他形象')


class SharedAppearanceEdit(Contract):
    """通过指定成员修改共享描述，不改变该成员的确认状态。"""

    member_id: Identity
    task_id: Identity | None
    story_id: Identity
    appearance_id: Identity
    description: str = Field(max_length=2000)


def set_description(draft, story, appearance, description):
    """按最终差异返回使用该形象的正式场次，不因候选自身的暂存撤下成果。"""
    options = draft.appearances.setdefault(story, {})
    if appearance != 'default' and appearance not in options:
        raise HTTPException(409, '请重新核对所属分组和形象')
    profile = options.setdefault(appearance, {})
    if profile.get('description', '') == description.strip():
        return set()
    profile['description'] = description.strip()
    return {scene for scene, context in draft.contexts.items()
            if any((obj.story_id or obj.id, obj.appearance_id) == (story, appearance) for obj in context.objects)}
