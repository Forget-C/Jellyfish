"""暂存只绑定尚待核对的提取对象，不进入生成依据。"""
from fastapi import HTTPException
from pydantic import Field

from app.core.contracts.directing.common import Contract, Identity, Text
from app.services.chapters.storyboard_appearances import AppearanceChoice, choose_appearance, copy_appearance


def check_new_reference(kind, asset_id):
    """角色相册只供旧草稿核验，新增选择在画布固定到具体图片。"""
    if kind == 'character' and asset_id:
        raise HTTPException(409, '角色相册已停用，请清空参考，在画布选择固定图片')


class CandidateEdit(AppearanceChoice):
    """缺省字段沿用提取结果，明确清空参考时只使用文字。"""

    selected: bool | None = None
    name: Text | None = Field(default=None, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    story_id: Identity | None = None
    reference_changed: bool = False
    asset_id: Identity | None = None
    image_file_id: Identity | None = None

    def changed(self) -> bool:
        """仅调整勾选不属于待保护的修改。"""
        return self.name is not None or self.description is not None or self.story_id is not None or self.appearance_id is not None or self.reference_changed


class CandidateBatch(Contract):
    """批次变化后不将旧输入套到同名对象上。"""

    task_id: Identity
    items: dict[Identity, CandidateEdit] = Field(min_length=1, max_length=100)


class CandidateSave(Contract):
    """允许一次保存不同场次中明确修改的对象。"""

    revision: int = Field(ge=0)
    changes: dict[Identity, CandidateBatch] = Field(min_length=1)


def restore(draft, sources):
    """仅恢复有效来源及仍未处理的候选，失败或取消时沿用回退来源。"""
    edits = {}
    for key, batch in draft.candidate_edits.items():
        if batch.task_id != sources.get(key):
            continue
        context = draft.contexts.get(key)
        if context and context.partial_object_task == batch.task_id:
            remaining = context.pending_object_ids or []
            batch.items = {k: v for k, v in batch.items.items() if k in remaining}
        if context:
            # 旧草稿可能在核对新旧描述前暂存过其他身份，保留文字与参考，身份沿用正式成员。
            for obj in context.objects:
                if obj.id in batch.items:
                    batch.items[obj.id].story_id = None
        if batch.items:
            edits[key] = batch
    draft.candidate_edits = edits


def confirm_loss(draft, targets, confirmed):
    """在当前草稿修订内只核对本次将替换的有效批次。"""
    if any(scene in targets and scene not in confirmed and any(item.changed() for item in batch.items.values())
           for scene, batch in draft.candidate_edits.items()):
        raise HTTPException(409, '有未采用修改，请核对将清除的场次')


def apply_text(candidate, change):
    """仅在核对与确认采用时读取暂存文字，保留服务端定位的原文和类型。"""
    if change:
        if change.name is not None:
            candidate.name = change.name
        if change.description is not None:
            candidate.description = change.description


def story_ids(items):
    """同一草稿内可供关联和采用的同类身份，包含已核对但未采用的成员。"""
    return {(item.candidate.kind, item.story_id or item.candidate.id) for item in items}


def ambiguous_appearance(draft, story):
    """原文身份不能区分同一制作对象已确认的多种形象。"""
    return bool(story) and len({obj.appearance_id for context in draft.contexts.values()
                                for obj in context.objects if (obj.story_id or obj.id) == story}) > 1


def match_options(context, candidate):
    """多个同名称谓可能对应不同身份，也可能是同一身份的不同形象。"""
    matches = [obj for obj in context.objects if obj.kind == candidate.kind and obj.name == candidate.name]
    if len(matches) > 1:
        return [obj.id for obj in matches]
    return []


def match_existing(row, context, items, item, patch, target):
    """把本批提取结果关联到正式成员，保留原文和正式资料直至核对。"""
    stories = {items[key].story_id for key in item.match_ids}
    if not patch.story_id or patch.story_id not in stories:
        raise HTTPException(409, '请先匹配已有形象或新建形象')
    if len(stories) == 1 and patch.appearance_name and not patch.appearance_id:
        return False
    existing = next((items[key] for key in item.match_ids if items[key].story_id == patch.story_id
                     and items[key].appearance_id == patch.appearance_id), None)
    if not existing or patch.model_fields_set - {'story_id', 'appearance_id'}:
        raise HTTPException(409, '请重新核对所属分组和形象')
    # 其他场次的选项只指定形象，不能替换为对方的成员 ID 或复用图片。
    if existing.scene_id != item.scene_id:
        return False
    if not existing.adopted:
        raise HTTPException(409, '请重新核对所属分组和形象')
    if context.partial_object_task != item.task_id:
        context.matched_objects = {}
        context.partial_object_task = item.task_id
    if existing.candidate.id in context.matched_objects.values():
        raise HTTPException(409, '请重新核对所属分组和形象')
    context.matched_objects[item.candidate.id] = existing.candidate.id
    context.pending_object_ids = [context.matched_objects.get(key, key) for key, entry in items.items()
                                  if entry.scene_id == item.scene_id and not entry.adopted]
    row.contexts = {**row.contexts, item.scene_id: context.model_dump(mode='json')}
    if change := target.pop(item.candidate.id, None):
        target[existing.candidate.id] = change
    return True


def save(row, draft, review, body: CandidateSave):
    """行锁内按草稿修订、场次及候选来源增量合并。仅调整勾选不改变业务修订。"""
    edits = {key: batch.model_dump(mode='json') for key, batch in draft.candidate_edits.items()}
    items = {item.candidate.id: item for item in review.items}
    stories = story_ids(review.items)
    # 返回比对并排除最早成员时，新身份和它的关联成员在同一批次确认。
    stories.update((items[key].candidate.kind, key) for batch in body.changes.values()
                   for key, patch in batch.items.items() if key in items and patch.story_id == key)
    images = {(asset.kind, asset.id): asset.main_image_file_id for asset in review.assets}
    changed = False
    reassigned = {}
    for scene, batch in body.changes.items():
        context = draft.contexts.get(scene)
        target = edits.setdefault(scene, {'task_id': batch.task_id, 'items': {}})['items']
        for key, patch in batch.items.items():
            item = items.get(key)
            if (not item or item.adopted or item.read_only or item.task_id != batch.task_id or item.scene_id != scene):
                raise HTTPException(409, '请刷新并核对最新对象候选')
            if 'story_id' in patch.model_fields_set and context and any(obj.id == key for obj in context.objects):
                raise HTTPException(409, '请在待采用对象详情中核对新旧描述')
            if item.match_ids and match_existing(row, context, items, item, patch, target):
                changed = True
                continue
            current = target.setdefault(key, {})
            if patch.selected is not None:
                current['selected'] = patch.selected
            if not patch.model_fields_set - {'selected'}:
                continue
            kind = item.candidate.kind
            if patch.story_id and patch.story_id != key and (kind, patch.story_id) not in stories:
                raise HTTPException(409, '请重新核对本场对象的故事身份')
            if 'story_id' in patch.model_fields_set:
                reassigned[key] = patch.story_id
            source = item.story_id or key
            if patch.appearance_id or patch.appearance_name or (patch.story_id and patch.story_id != source):
                if context and any(obj.id == key for obj in context.objects):
                    raise HTTPException(409, '请在正式对象中修改形象')
                story = patch.story_id or item.story_id or key
                if story == key and source != story:
                    copy_appearance(draft, source, story, item.appearance_id)
                    source = story
                current['appearance_id'] = choose_appearance(draft, story, patch, item.appearance_id, source)
                reassigned[key] = story
            if patch.reference_changed:
                check_new_reference(kind, patch.asset_id)
            if patch.reference_changed and patch.asset_id and (
                    not patch.image_file_id or images.get((kind, patch.asset_id)) != patch.image_file_id):
                raise HTTPException(409, '项目参考已变化，请核对最新图片后重试')
            for field in ('name', 'description', 'story_id'):
                if field in patch.model_fields_set:
                    current[field] = getattr(patch, field)
            if 'reference_changed' in patch.model_fields_set:
                current.update(reference_changed=patch.reference_changed,
                               asset_id=patch.asset_id if patch.reference_changed else None,
                               image_file_id=patch.image_file_id if patch.reference_changed else None)
            changed = True
    # 用整批暂存后的身份核对同场冲突，允许同批次先移出再加入。
    if reassigned:
        occupied = {(item.scene_id, item.candidate.kind, item.story_id, item.appearance_id) for key, item in items.items()
                    if key not in reassigned and item.story_id and not item.match_ids}
        for key, story in reassigned.items():
            if not story:
                continue
            appearance = edits[items[key].scene_id]['items'][key].get('appearance_id') or items[key].appearance_id
            slot = (items[key].scene_id, items[key].candidate.kind, story, appearance)
            if slot in occupied:
                raise HTTPException(409, '本场已有同一身份的相同形象，请选择其他形象')
            occupied.add(slot)
    row.candidate_edits = {key: batch for key, batch in edits.items() if batch['items']}
    if changed:
        # 首次比对以首位成员为目标，主动移入单成员时以指定的目标称呼命名。
        names = dict(draft.story_names)
        for key, story in reassigned.items():
            if story == key:
                target = items[key]
                names.setdefault(story, edits[target.scene_id]['items'][key].get('name') or target.candidate.name)
        for item in review.items:
            change = edits.get(item.scene_id, {}).get('items', {}).get(item.candidate.id, {})
            if story := change.get('story_id'):
                names.setdefault(story, change.get('name') or item.candidate.name)
        row.story_names = names
        row.appearances = draft.appearances
        row.revision += 1
