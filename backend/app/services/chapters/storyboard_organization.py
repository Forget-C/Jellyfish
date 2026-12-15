"""批量提取终态后，只归组仍有效的候选。"""
from itertools import combinations

from app.models.directing import StoryboardDraft
from app.services.chapters.storyboard_identity import overview
from app.services.chapters.storyboards import read_draft


async def members(db, task, *, lock=False):
    """失败场次的回退候选不作为本轮成功结果。"""
    row = await db.get(StoryboardDraft, task.target_id, with_for_update=lock)
    if not row or row.stage != 'configure':
        return row, {}
    draft = read_draft(row)
    review = await overview(db, task.project_id, draft)
    appearances = dict(draft.appearances)
    names = dict(draft.story_names)
    staged = dict(draft.candidate_edits)
    confirmed = {obj.id for context in dict(draft.contexts).values() for obj in context.objects}
    batch = task.input_snapshot.get('organization_sources') or task.result or {}
    result = {}
    for item in review.items:
        obj = item.candidate
        scene = item.scene_id
        fresh = scene in batch and batch[scene] == item.task_id and not item.adopted
        if scene in batch and not fresh:
            continue
        if item.read_only or (not item.adopted and obj.id in confirmed):
            continue
        edits = staged.get(scene)
        if fresh and edits and obj.id in edits.items and edits.items[obj.id].changed():
            continue
        story = item.story_id or obj.id
        profile = appearances.get(story, {}).get(item.appearance_id, {})
        result[obj.id] = dict(id=obj.id, kind=obj.kind, scene=scene, task=item.task_id, fresh=fresh,
                              story=story, appearance=item.appearance_id, label=profile.get('name'),
                              name=obj.name, description=obj.description, excerpt=obj.excerpt,
                              group_name=names.get(story))
    return row, result


def related(left, right):
    """名字和图像本身不算证据，只有跨场原文或描述有交集才需要模型消歧。"""
    if left['scene'] == right['scene'] or left['kind'] != right['kind'] or left['story'] == right['story']:
        return False
    if not left['fresh'] and not right['fresh']:
        return False
    if left['name'] != right['name'] and (
            left['name'] in right['excerpt'] or right['name'] in left['excerpt']
            or left['name'] in right['description'] or right['name'] in left['description']):
        return True
    a, b = left['description'], right['description']
    return any(a[i:i+4] in b for i in range(len(a) - 3))


def proposals(inputs):
    """无须判断的成员不发送给模型。"""
    selected = {item['id'] for a, b in combinations(inputs.values(), 2) if related(a, b) for item in (a, b)}
    return [item for key, item in inputs.items() if key in selected]


def group_plan(group, entries):
    """不得借本次提取合并既有身份，也不接受仅凭姓名、图片或职业的归组。"""
    if len({item['kind'] for item in entries}) != 1 or len({item['scene'] for item in entries}) != len(entries):
        return None
    anchors = {item['story'] for item in entries if not item['fresh'] or item['group_name']}
    if len(anchors) > 1 or not any(item['fresh'] for item in entries):
        return None
    names = {item['name'] for item in entries}
    if not all(any(related(a, b) for b in entries) for a in entries):
        return None
    if group.evidence in names or not any(group.evidence in item['excerpt'] or group.evidence in item['description']
                                          for item in entries):
        return None
    story = next(iter(anchors), entries[0]['story'])
    formal = group.formal_name if group.formal_name and any(
        group.formal_name in item['excerpt'] for item in entries) else None
    name = formal or (group.representative if group.representative in names else entries[0]['name'])
    return story, name


async def deliver(db, task, original, groups, result):
    """锁内重读本轮成员，跳过已编辑、换批、删除或已确认的候选。"""
    row, current = await members(db, task, lock=True)
    if not current:
        return
    assignments = result['assignments']
    draft = read_draft(row)
    appearances = dict(draft.appearances)
    names = dict(draft.story_names)
    for group in groups:
        keys = set(group.members)
        if len(keys) != len(group.members) or not keys.issubset(original) or keys.intersection(assignments):
            continue
        entries = [item for key, item in original.items() if key in keys and item == current.get(key)]
        plan = group_plan(group, entries)
        if not plan:
            continue
        story, name = plan
        names.setdefault(story, name)
        profiles = appearances.setdefault(story, {})
        shared = group.description.strip()
        if not all(item['fresh'] and item['appearance'] == 'default' and shared in item['description'] for item in entries):
            shared = ''
        if shared and 'default' not in profiles:
            profiles['default'] = {'description': shared}
        else:
            shared = ''
        known = {item['appearance'] for item in entries if not item['fresh']}
        for item in entries:
            if not item['fresh']:
                continue
            key = item['appearance']
            if key == 'default' and len(known) == 1:
                key = next(iter(known))
            elif item['label']:
                key = next((k for k, profile in profiles.items() if profile.get('name') == item['label']), key)
                profiles.setdefault(key, {'name': item['label']})
            local = item['description'].replace(shared, '', 1).strip(' ，,。；;') if shared else item['description']
            assignments[item['id']] = dict(story=story, appearance=key, description=local, task=item['task'])
    if assignments:
        row.story_names = names
        row.appearances = appearances
        row.revision += 1
