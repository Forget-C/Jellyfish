"""撤销只改变草稿上的当前投影，保留历史提取和整理任务。 """
from collections import Counter
from copy import deepcopy
from hashlib import sha256

from fastapi import HTTPException

from app.core.contracts.directing.common import Contract, Identity
from app.services.chapters.storyboard_appearances import validate_appearances
from app.services.chapters.storyboard_context import SceneContext, invalidate_runs
from app.services.chapters.storyboard_identity import OrganizationUndo, OrganizationUndoItem, overview
from app.services.chapters.storyboards import read_draft


class UndoOrganization(Contract):
    id: Identity
    revision: int
    expected_impact: dict[str, str | None]


def capture(row):
    """复制可由整理改动的字段，保存时只留下实际差异。 """
    return {key: deepcopy(getattr(row, key) or {}) for key in (
        'contexts', 'candidate_edits', 'appearances', 'story_names')}


def remember(row, before, operation, members, *, mode='automatic', sources=None, root=None):
    """最近报告不一定是最近有效操作。 """
    after = capture(row)
    changes = {}
    for field, current in after.items():
        prior = before[field]
        for key in prior.keys() | current.keys():
            if prior.get(key) != current.get(key):
                changes.setdefault(field, {})[key] = [prior.get(key), current.get(key)]
    if not changes and not members:
        return
    undo = dict(id=operation, changes=changes, members=members, mode=mode, sources=sources or {})
    state = row.organization_state or {}
    if mode == 'automatic':
        # 每次重试独立发布投影。撤销只排除本操作实际发布过的成员。
        undo['root'] = root or operation
        undo['published'] = {operation: [key for key, item in members.items() if not item.get('merged')]}
        previous = state.get('undo')
        if root and previous and previous.get('root') == root:
            _combine_attempts(previous, undo)
    row.organization_state = {**state, 'undo': undo}


def _combine_attempts(previous, undo):
    """仅串联同一次手动整理的连续变更，不跨过重试前的人工修改。"""
    undo['published'].update(previous['published'])
    undo['sources'] = {**previous['sources'], **undo['sources']}
    undo['members'] = {**previous['members'], **undo['members']}
    blocked = dict(previous.get('blocked', {}))
    for field, batch in previous['changes'].items():
        changes = undo['changes'].setdefault(field, {})
        for key, pair in batch.items():
            if key not in changes:
                changes[key] = pair
            elif changes[key][0] == pair[1]:
                changes[key][0] = pair[0]
            else:
                for member, saved in undo['members'].items():
                    if (saved['scene'] == key if field in ('contexts', 'candidate_edits')
                            else key in (saved.get('source'), saved['story'])):
                        blocked[member] = 'modified'
    undo['blocked'] = blocked


def _saved(context, key):
    return next((item for item in (context or {}).get('objects', []) if item['id'] == key), None)


def _invalid_reference(item, images):
    return item and item.get('image_file_id') and images.get(item['asset_id']) != item['image_file_id']


def _member_conflict(row, undo, key, saved, item, images):
    if not item or item.read_only or item.task_id != saved['task']:
        return 'source'
    modified = item.story_id != saved['story'] or item.reason_code == 'image_changed'
    if undo['mode'] == 'suggestions':
        scene = saved['scene']
        before, after = undo['changes']['contexts'][scene]
        if _invalid_reference(_saved(before, key), images):
            return 'reference'
        if modified or not item.adopted or _saved(row.contexts[scene], key) != _saved(after, key):
            return 'modified'
        original = _saved(before, key)
        for obj in row.contexts[scene]['objects']:
            if (obj['id'] != key and (obj['story_id'] or obj['id']) == saved['source']
                    and obj['appearance_id'] == original['appearance_id']):
                return 'dependency'
    else:
        details = (item.appearance_id, item.candidate.description, item.candidate.name, item.asset_id, item.image_file_id)
        changed = modified or item.adopted or details != (
            saved['appearance'], saved['description'], saved['name'], saved['asset'], saved['image'])
        if changed:
            return 'modified'
    return None


def _scene_conflict(row, changes, scene, task, review, images):
    if not any(item.scene_id == scene and item.task_id == task and not item.read_only for item in review.items):
        return 'source'
    for field in ('contexts', 'candidate_edits'):
        patch = changes.get(field, {}).get(scene)
        if patch and (getattr(row, field) or {}).get(scene) != patch[1]:
            return 'modified'
    before, after = changes.get('contexts', {}).get(scene, (None, None))
    # 撤销不能把已清空或已移走的旧角色参考重新放回。
    current = {(obj['id'], obj.get('asset_id'), obj.get('image_file_id')) for obj in (after or {}).get('objects', [])}
    if any(obj['kind'] == 'character' and obj.get('asset_id')
           and (obj['id'], obj['asset_id'], obj.get('image_file_id')) not in current
           for obj in (before or {}).get('objects', [])):
        return 'reference'
    if any(_invalid_reference(obj, images) for obj in (before or {}).get('objects', [])):
        return 'reference'
    return None


def _conflicts(row, undo, review):
    changes = undo['changes']
    images = {asset.id: asset.main_image_file_id for asset in review.assets}
    current = {item.candidate.id: item for item in review.items}
    blocked = dict(undo.get('blocked', {}))
    members = undo['members']
    for key, saved in members.items():
        if not saved.get('merged'):
            reason = _member_conflict(row, undo, key, saved, current.get(key), images)
            if reason:
                blocked[key] = reason
    for field in ('story_names', 'appearances'):
        for story, (_, saved) in changes.get(field, {}).items():
            if (getattr(row, field) or {}).get(story) != saved:
                affected = [key for key, item in members.items() if story in (item.get('source'), item['story'])]
                if affected or undo['mode'] != 'automatic' or not members:
                    blocked.update(dict.fromkeys(affected or members or ['operation'], 'modified'))
    for scene, task in undo['sources'].items():
        affected = [key for key, item in members.items() if item.get('merged') and item['scene'] == scene]
        reason = _scene_conflict(row, changes, scene, task, review, images)
        if reason:
            blocked.update(dict.fromkeys(affected or members or ['operation'], reason))
    if not members:
        return blocked
    # 同一来源或目标的调整一起恢复，不留下部分合并的身份。
    while blocked:
        linked = {members[key][field] for key in blocked for field in ('story', 'source') if members[key].get(field)}
        conflicts = {key for key, data in members.items() if data['story'] in linked or data.get('source') in linked}
        if not conflicts - blocked.keys():
            break
        blocked.update(dict.fromkeys(conflicts - blocked.keys(), 'dependency'))
    return blocked


def preview(row, review, blocked=None):
    """在行锁内再次计算与预览相同的恢复范围。 """
    undo = (row.organization_state or {}).get('undo')
    if not undo or row.stage != 'configure':
        return None
    if blocked is None:
        blocked = {}
    blocked.update(_conflicts(row, undo, review))
    members = undo['members']
    count = (len(members) or 1) - len(blocked)
    scenes = set()
    if undo['mode'] == 'suggestions':
        scenes.update(item['scene'] for key, item in members.items() if key not in blocked)
    elif undo['mode'] == 'duplicate' and count:
        scenes.update(scene for scene, (before, after) in undo['changes'].get('contexts', {}).items()
                      if (before or {}).get('objects') != (after or {}).get('objects'))
    token = sha256(str((undo['id'], sorted(blocked.items()))).encode()).hexdigest()
    current = {item.candidate.id: item for item in review.items}
    items = []
    for key, saved in members.items():
        member = current.get(key)
        scene = saved.get('scene') or (member.scene_id if member else '')
        before = undo['changes'].get('contexts', {}).get(scene, (None, None))[0]
        original = _saved(before, key) or {}
        name = saved.get('name') or original.get('name') or (member.candidate.name if member else key)
        items.append(OrganizationUndoItem(scene=scene, name=name, reason=blocked.get(key)))
    return OrganizationUndo(items=items, id=token, count=count, skipped=len(blocked), scenes=sorted(scenes), reasons=dict(Counter(blocked.values())))


def _restore_members(row, undo, blocked):
    changes = undo['changes']
    contexts = deepcopy(row.contexts)
    restored = set()
    for key, saved in undo['members'].items():
        if key in blocked:
            continue
        scene = saved['scene']
        before = changes['contexts'][scene][0]
        context = contexts[scene]
        _saved(context, key).update(_saved(before, key))
        if key not in before.get('manual_memberships', []):
            context['manual_memberships'].remove(key)
            if not context['manual_memberships']:
                context.pop('manual_memberships')
        restored.update((saved['source'], saved['story']))
    for context in contexts.values():
        validate_appearances(SceneContext.model_validate(context).objects)
    row.contexts = contexts
    return {field: {key: patch for key, patch in batch.items() if key in restored}
            for field, batch in changes.items() if field != 'contexts'}


def _automatic_changes(row, undo, blocked):
    protected = [undo['members'][key] for key in blocked]
    stories = {item.get(field) for item in protected for field in ('story', 'source')}
    scenes = {item['scene'] for item in protected if item.get('merged')}
    changes = {}
    for field, batch in undo['changes'].items():
        excluded = scenes if field in ('contexts', 'candidate_edits') else stories
        current = getattr(row, field) or {}
        changes[field] = {key: pair for key, pair in batch.items()
                          if key not in excluded and current.get(key) == pair[1]}
    return changes


async def restore(db, project, row, body):
    """撤销一次操作，保留跳过成员的当前内容。 """
    draft = read_draft(row)
    review = await overview(db, project, draft)
    blocked = {}
    plan = preview(row, review, blocked)
    if not plan or not plan.count or plan.id != body.id or row.revision != body.revision:
        raise HTTPException(409, '可撤销的整理已变化，请重新核对')
    invalidate_runs(row, draft.scenes, set(plan.scenes), body.expected_impact)
    state = dict(row.organization_state)
    undo = state.pop('undo')
    changes = undo['changes']
    if undo['mode'] == 'suggestions':
        changes = _restore_members(row, undo, blocked)
    elif undo['mode'] == 'automatic' and undo['members']:
        restored = {key for key, item in undo['members'].items() if key not in blocked and not item.get('merged')}
        excluded = dict(state.get('excluded', {}))
        for operation, keys in undo.get('published', {undo['id']: restored}).items():
            if assignments := sorted(restored.intersection(keys)):
                excluded[operation] = assignments
        state['excluded'] = excluded
        changes = _automatic_changes(row, undo, blocked)
    for field, batch in changes.items():
        current = dict(getattr(row, field) or {})
        for key, (value, _) in batch.items():
            if value is None:
                current.pop(key, None)
            else:
                current[key] = value
        setattr(row, field, current)
    row.organization_state = state
    row.revision += 1
    row.record_action()
    await db.flush()
