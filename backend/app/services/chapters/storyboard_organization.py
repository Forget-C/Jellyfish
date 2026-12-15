"""批量提取终态后，只归组仍有效的候选。"""
from collections import defaultdict

from app.models.directing import StoryboardDraft
from app.services.chapters.explanations import scene_explanations
from app.services.chapters.storyboard_context import applicable_notes
from app.services.chapters.storyboard_identity import overview
from app.services.chapters.storyboards import read_draft


async def members(db, task, *, lock=False, positions=None):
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
        story = item.story_id or obj.id
        if positions is not None:
            positions[obj.id] = (story, scene, item.appearance_id)
        fresh = scene in batch and batch[scene] == item.task_id and not item.adopted
        if scene in batch and not fresh:
            continue
        if item.read_only or (not item.adopted and obj.id in confirmed):
            continue
        edits = staged.get(scene)
        if fresh and edits and obj.id in edits.items and edits.items[obj.id].changed():
            continue
        profile = appearances.get(story, {}).get(item.appearance_id, {})
        result[obj.id] = dict(id=obj.id, kind=obj.kind, scene=scene, task=item.task_id, fresh=fresh,
                              story=story, appearance=item.appearance_id, label=profile.get('name'),
                              name=obj.name, description=obj.description, excerpt=obj.excerpt,
                              group_name=names.get(story))
    return row, result


def scene_context(row):
    """每场原文和有效解释只传一份，不按对象重复。"""
    draft = read_draft(row)
    return [dict(scene=scene.id, title=scene.title, predecessor=scene.predecessor_id,
                 text=draft.raw_text[scene.span.start:scene.span.end], source_start=scene.span.start,
                 explanations=scene_explanations(draft, scene),
                 notes=[note.text for note in applicable_notes(draft.shooting_notes, scene) if note.choice == 'adopt'])
            for scene in draft.scenes]


def proposals(inputs):
    """只排除没有跨场同类型异身份可比较的成员，旧成员仅参与本轮增量关系。"""
    by_kind = defaultdict(list)
    for item in inputs.values():
        by_kind[item['kind']].append(item)
    return [item for item in inputs.values() if any(
        (item['fresh'] or other['fresh']) and item['scene'] != other['scene'] and item['story'] != other['story']
        for other in by_kind[item['kind']])]


def _supported(group, entries):
    """核实语义关系两端均有出处；旧结果仅采信可定位的共同依据或原文明示别称。"""
    members = {item['id']: item for item in entries}
    names = {item['name'] for item in entries}

    def quoted(item, text):
        return text.strip() not in names and (text in item['excerpt'] or text in item['description'])

    if not group.links:
        sources = [item for item in entries if quoted(item, group.evidence)]
        return len(sources) == len(entries) or (bool(sources) and len(names) > 1
                                                and all(name in group.evidence for name in names))
    edges = defaultdict(set)
    for link in group.links:
        left, right = members.get(link.left), members.get(link.right)
        if not left or not right or left['scene'] == right['scene']:
            continue
        if quoted(left, link.left_quote) and quoted(right, link.right_quote):
            edges[link.left].add(link.right)
            edges[link.right].add(link.left)
    reached = set()
    pending = {entries[0]['id']}
    while pending:
        key = pending.pop()
        reached.add(key)
        pending.update(edges[key] - reached)
    return reached == members.keys()


def group_plan(group, entries):
    """不得借本次提取合并既有身份，也不接受仅凭姓名、图片或职业的归组。"""
    if len(entries) < 2 or len({item['kind'] for item in entries}) != 1:
        return None
    anchors = {item['story'] for item in entries if not item['fresh'] or item['group_name']}
    if len(anchors) > 1 or not any(item['fresh'] for item in entries):
        return None
    names = {item['name'] for item in entries}
    if len({item['scene'] for item in entries}) < 2 or not _supported(group, entries):
        return None
    story = next(iter(anchors), entries[0]['story'])
    formal = group.formal_name if group.formal_name and any(
        group.formal_name in item['excerpt'] for item in entries) else None
    name = formal or (group.representative if group.representative in names else entries[0]['name'])
    return story, name


def _place_group(entries, story, profiles, positions):
    """以完整分组核对可沿用的形象，并在解析同名形象后检查同场重复。"""
    fresh = {item['id'] for item in entries if item['fresh']}
    used = {(scene, look) for key, (owner, scene, look) in positions.items() if owner == story and key not in fresh}
    existing = {look for _, look in used}
    planned = {}
    for item in entries:
        if not item['fresh']:
            continue
        key = item['appearance']
        if key == 'default' and len(existing) == 1:
            key = next(iter(existing))
        elif item['label']:
            key = next((k for k, profile in profiles.items() if profile.get('name') == item['label']), key)
            profiles.setdefault(key, {'name': item['label']})
        slot = item['scene'], key
        if slot in used:
            return None
        used.add(slot)
        planned[item['id']] = (story, *slot)
    return planned


async def deliver(db, task, original, groups, result):
    """锁内重读本轮成员，跳过已编辑、换批、删除或已确认的候选。"""
    positions = {}
    row, current = await members(db, task, lock=True, positions=positions)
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
        profiles = dict(appearances.get(story, {}))
        planned = _place_group(entries, story, profiles, positions)
        if not planned:
            continue
        positions.update(planned)
        appearances[story] = profiles
        names.setdefault(story, name)
        shared = group.description.strip()
        if not all(item['fresh'] and item['appearance'] == 'default' and shared in item['description'] for item in entries):
            shared = ''
        if shared and 'default' not in profiles:
            profiles['default'] = {'description': shared}
        else:
            shared = ''
        for item in entries:
            if not item['fresh']:
                continue
            key = planned[item['id']][2]
            local = item['description'].replace(shared, '', 1).strip(' ，,。；;') if shared else item['description']
            assignments[item['id']] = dict(story=story, appearance=key, description=local, task=item['task'])
    if assignments:
        row.story_names = names
        row.appearances = appearances
        row.revision += 1
