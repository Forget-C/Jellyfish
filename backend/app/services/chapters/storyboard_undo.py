"""撤销只改变草稿上的当前投影，保留历史提取和整理任务。 """
from copy import deepcopy

from fastapi import HTTPException

from app.core.contracts.directing.common import Contract, Identity
from app.services.chapters.storyboard_context import invalidate_runs
from app.services.chapters.storyboard_identity import OrganizationUndo, overview
from app.services.chapters.storyboards import read_draft


class UndoOrganization(Contract):
    id: Identity
    revision: int
    expected_impact: dict[str, str | None]


def capture(row):
    """复制可由整理改动的字段，保存时只留下实际差异。 """
    return {key: deepcopy(getattr(row, key) or {}) for key in (
        'contexts', 'candidate_edits', 'appearances', 'story_names')}


def remember(row, before, operation, members):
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
    undo = dict(id=operation, changes=changes, members=members)
    row.organization_state = {**(row.organization_state or {}), 'undo': undo}


def preview(row, items):
    """启动前核实来源与当前关系，不能用旧操作覆盖后续调整。 """
    undo = (row.organization_state or {}).get('undo')
    if not undo or row.stage != 'configure':
        return None
    current = {item.candidate.id: item for item in items}
    members = undo['members']
    for key, saved in members.items():
        item = current.get(key)
        if not item or item.adopted or item.task_id != saved['task'] or item.read_only:
            return None
        if (item.story_id, item.appearance_id, item.candidate.description) != (
                saved['story'], saved['appearance'], saved['description']):
            return None
    for field, changes in undo['changes'].items():
        if any((getattr(row, field) or {}).get(key) != value for key, (_, value) in changes.items()):
            return None
    return OrganizationUndo(id=undo['id'], count=len(members), skipped=0, scenes=[])


async def restore(db, project, row, body):
    """持有草稿行锁时只恢复仍有效的一次调整。 """
    draft = read_draft(row)
    review = await overview(db, project, draft)
    plan = preview(row, review.items)
    if not plan or plan.id != body.id or row.revision != body.revision:
        raise HTTPException(409, '可撤销的整理已变化，请重新核对')
    invalidate_runs(row, draft.scenes, set(plan.scenes), body.expected_impact)
    state = dict(row.organization_state)
    undo = state.pop('undo')
    for field, changes in undo['changes'].items():
        current = dict(getattr(row, field) or {})
        for key, (value, _) in changes.items():
            if value is None:
                current.pop(key, None)
            else:
                current[key] = value
        setattr(row, field, current)
    state['excluded'] = {**state.get('excluded', {}), body.id: list(undo['members'])}
    row.organization_state = state
    row.revision += 1
    row.record_action()
    await db.flush()
