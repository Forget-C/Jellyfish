"""集中核对只采用所选身份的新判断，仍由单章保存协议维护章史、出处与回执。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.models.studio_projects import ChapterSaveReceipt
from app.schemas.studio.projects import ChapterRead, ChapterSave
from app.services.chapters.batch_basis import require_batch_basis
from app.services.task_service import require_task_access


def selected_reading(task):
    """按原判断编号对齐。只选角色时不改所属身份的其他属性。"""
    questions = task.input_snapshot['chapter_batch']['questions']
    reading = (task.result or {}).get('identity_reading') or {}
    previous = task.input_snapshot['agent_input']['prior']['identity_reading']
    selected = {row['owner'] for row in questions}
    found = {item['id']: item for item in reading.get('identities', [])}
    result = {}
    for old in previous:
        key = old['id']
        item = found.get(key)
        if not item or item.get('needs_review'):
            continue
        original = old.get('roles', [])
        requested = selected.intersection(role['id'] for role in original)
        if key not in selected and not requested:
            continue
        roles = {role['id']: role for role in item.get('roles', [])
                 if role['id'] in requested and not role.get('needs_review')}
        result[key] = dict(item if key in selected else old,
                           roles=[roles.get(role['id'], role) for role in original])
        selected.discard(key)
        selected.difference_update(roles)
    return {} if selected else result


def finding(item):
    """在保存前展示核对判断的具体值及限定。"""
    parts = [item['name'], item['excerpt'], item.get('reason') or item.get('scope', '')]
    for value in item.get('attributes', {}).values():
        parts.extend(value if isinstance(value, list) else [value])
    for alias in item.get('aliases', []):
        parts.extend([alias['excerpt'], *(alias.get('conditions') or {}).values()])
    for role in item.get('roles', []):
        parts.extend([role['name'], role['scope'], *role.get('traits', [])])
    parts.extend(item.get('traits', []))
    return ' · '.join(str(value) for value in parts if value)


def save_request(task):
    """只允许按受理时的章节基线单独保存，重放同一章使用同一回执。"""
    return ChapterSave(request_id=task.id, expected_basis_version=task.input_snapshot['chapter_batch']['basis_version'],
                       draft_analysis={'task_id': task.id, 'draft_id': task.target_id})


async def saved_result(db, task, chapter):
    """原请求回执不能被同号的其他操作冒充。"""
    from app.services.chapters.history import fingerprint
    return await db.scalar(select(ChapterSaveReceipt.id).where(
        ChapterSaveReceipt.chapter_id == chapter.id, ChapterSaveReceipt.request_id == task.id,
        ChapterSaveReceipt.initiator_user_id == task.initiator_user_id,
        ChapterSaveReceipt.fingerprint == fingerprint(save_request(task)))) is not None


async def adopt(db, chapter, task):
    """保存前复验任务和项目权限，不覆盖其他问题、人工确认或尚未保存的分析。"""
    await require_task_access(db, chapter.project_id, task_id=task.id)
    await require_batch_basis(db, task, lock=True)
    batch = task.input_snapshot['chapter_batch']
    if chapter.understanding_unsaved or batch.get('basis_version') != ChapterRead.model_validate(chapter).basis_version:
        raise HTTPException(409, '章节已有改动，请重新核对')
    state = chapter.understanding or {}
    prior = state.get('identity_reading') or {}
    selected = selected_reading(task)
    reading = task.result.get('identity_reading') or {}
    if (not selected or not reading.get('complete') or reading.get('questions')
            or any(row.get('needs_review') for row in selected.values())
            or not selected.keys() <= {row['id'] for row in prior.get('identities', [])}):
        raise HTTPException(409, '仍有未核实的判断，请回到章节核对')
    identities = [selected.get(row['id'], row) for row in prior['identities']]
    return dict(state, identity_reading=dict(prior, identities=identities))
