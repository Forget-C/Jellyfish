"""多章核对只受理一组隔离的单章分析。确认前不创建任务，执行后不保存章节。"""
from collections import defaultdict
from hashlib import sha256
from uuid import UUID, uuid5

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.core.contracts.task import TaskStatus
from app.core.permissions import PermissionResource
from app.core.tenant_access import request_initiator
from app.models.studio import Chapter
from app.models.task import Task
from app.schemas.studio.projects import ChapterRead
from app.services.chapters.analysis import basis
from app.services.chapters.batch_review import finding, saved_result, selected_reading
from app.services.chapters.batch_basis import batch_dependencies, changed_questions, require_batch_basis
from app.services.chapters.batch_usage import BatchUsage, batch_usage
from app.services.chapters.project_impacts import ChapterImpact, chapter_impacts
from app.services.task_service import BATCH_PAUSED, TaskService, require_task_access
from app.services.one_shot_agents import SOURCE_ANALYSIS
from app.services.one_shot_tasks import create_one_shot_task, submit_one_shot_task
from app.services.studio.project_access import allows_chapter, require_chapter, require_project


class BatchRequest(BaseModel, extra='forbid'):
    """所选影响项只用于与最新正式依据比对，不接受外部传入正文。"""
    request_id: UUID
    questions: list[ChapterImpact] = Field(min_length=1)


class BatchChapter(BaseModel):
    """选中问题对应的只读成果，其他身份不随批次展示。"""
    batch_id: str
    task_id: str
    questions: list[ChapterImpact]
    status: TaskStatus
    progress: int | None
    stage: str
    findings: list[str]
    unresolved: list[str]
    chapter_usage: BatchUsage
    batch_usage: BatchUsage
    stop: str
    revision: int
    failure: str
    retryable: bool
    saved: bool = False
    draft_id: str | None = None
    basis_version: str | None = None


class BatchRetry(BaseModel, extra='forbid'):
    """失败任务本身标识唯一重试意图，重试再次失败时须明确选中新任务。"""
    task_id: str = Field(min_length=1)


class BatchControl(BaseModel, extra='forbid'):
    """提交看到的任务版本，避免旧窗口撤销后来的停止操作。"""
    batch_id: UUID
    revisions: dict[str, int] = Field(min_length=1)
    pause: bool


async def control(db, project_id, body):
    """原发起人可逐章停止。继续前核对每项原授权、正式版本和选中依据。"""
    await require_project(db, project_id, 'execute', lock=True)
    batch_id = str(body.batch_id)
    stmt = batch_tasks(db, project_id).where(
        Task.input_snapshot['chapter_batch']['id'].as_string() == batch_id, Task.id.in_(body.revisions))
    rows = list(await db.scalars(stmt.order_by(Task.id).with_for_update()))
    if len(rows) != len(body.revisions):
        raise HTTPException(404, '核对任务不存在')
    for row in rows:
        await require_task_access(db, project_id, task_id=row.id, action='cancel' if body.pause else 'execute')
        chapter = await require_chapter(db, row.input_snapshot['task_public_metadata']['chapter_id'], 'read')
        if chapter.project_id != project_id or row.target_removed:
            raise HTTPException(404, '核对任务不存在')
        state = row.storyboard_interaction or {}
        if state.get('batch_revision', 0) != body.revisions[row.id]:
            if bool(state.get('batch_pause')) == body.pause:
                continue
            raise HTTPException(409, '核对进度已变化，请刷新')
        if not body.pause:
            if row.error_code == 'chapter_request_unknown' or state.get('request_state') == 'pending':
                raise HTTPException(409, '请先核实在途请求')
            await require_batch_basis(db, row, lock=True)
        await TaskService(db).control_batch_task(row, body.pause)
    return await progress(db, project_id)


def batch_tasks(db, project_id):
    """单章任务快照保存批次归属，退出窗口后仍可按发起人查询。"""
    return select(Task).where(
        Task.project_id == project_id, Task.initiator_user_id == request_initiator(db),
        Task.target_type == 'chapter_draft_analysis',
        Task.input_snapshot['chapter_batch']['id'].as_string().is_not(None))


async def retry(db, project_id, body):
    """锁内核对原任务与现有回执，用关联任务继承单章与操作总额度。"""
    await require_project(db, project_id, 'execute', lock=True)
    task = await db.scalar(batch_tasks(db, project_id).where(Task.id == body.task_id).with_for_update())
    if not task or task.target_removed:
        raise HTTPException(404, '核对任务不存在')
    await require_task_access(db, project_id, task_id=task.id, action='execute')
    await require_batch_basis(db, task, lock=True)
    snapshot = task.input_snapshot
    batch = snapshot['chapter_batch']
    rows = await progress(db, project_id, batch['id'])
    row = next((item for item in rows if item.task_id == task.id), None)
    if not row:
        if await db.scalar(batch_tasks(db, project_id).where(Task.retry_of_task_id == task.id)):
            return await progress(db, project_id)
        raise HTTPException(404, '核对任务不存在')
    if not row.retryable:
        raise HTTPException(409, '请核对失败范围、回执和剩余额度')
    await submit_one_shot_task(
        db, operation=SOURCE_ANALYSIS, target_type=task.target_type, target_id=task.target_id,
        request_id=str(uuid5(UUID(batch['id']), task.id)), project_id=project_id, reject_active=True,
        inputs=SOURCE_ANALYSIS.input_type.model_validate(snapshot['agent_input']),
        model_id=snapshot['model_execution_basis']['model_id'], metadata=snapshot['task_public_metadata'],
        request_payload=dict(scope='identity_reading', followup=dict(intent='retry', task_id=task.id)),
        title=task.title, snapshot_metadata={'chapter_batch': batch})
    return await progress(db, project_id)


def _progress(task, chapter_usage, total):
    snapshot = task.input_snapshot['chapter_batch']
    questions = [ChapterImpact.model_validate(row) for row in snapshot['questions']]
    reading = (task.result or {}).get('identity_reading') or {}
    if task.status == TaskStatus.failed and task.error_code != 'task_access_denied':
        verified = (task.result or {}).get('budget', {}).get('verified') or {}
        reading = verified.get('identity_reading') or {}
    findings = []
    unresolved = [item['reason'] for item in reading.get('questions', []) if item.get('reason')]
    for row in questions:
        matches = [value for item in reading.get('identities', []) for value in [item, *item.get('roles', [])]
                   if value['id'] == row.owner]
        if task.status == TaskStatus.failed and not matches:
            # 中断时核验通过的初判可能尚未与正式编号对齐，只作展示。
            matches = [item for item in reading.get('identities', []) if item['name'] == row.name]
        findings.extend(finding(item) for item in matches)
        if len(matches) != 1 or not reading.get('complete'):
            unresolved.append(f'{row.name} · {row.question}')
    stop = ''
    state = task.storyboard_interaction or {}
    if task.stage == BATCH_PAUSED:
        stop = 'paused'
    elif task.status == TaskStatus.running and state.get('batch_pause'):
        stop = 'stopping'
    elif task.status == TaskStatus.failed:
        reason = task.error_message or ''
        if task.error_code == 'chapter_request_unknown':
            stop = 'unknown'
        elif task.error_code == 'chapter_budget_exhausted' or '剩余额度不足' in reason:
            if reason.startswith('批次服务异常'):
                stop = 'outage'
            elif reason.startswith('操作总预算') or any(not total.remaining[key] for key in ('requests', 'input', 'output', 'seconds')):
                stop = 'batch'
            else:
                stop = 'chapter'
    failure = (task.error_message or '核对未完成') if task.status == TaskStatus.failed else ''
    retryable = bool(failure) and not stop and task.error_code not in (
        'task_access_denied', 'source_invalidated', 'source_rejected', 'source_revoked', 'chapter_model_changed')
    if retryable:
        keys = ['requests', 'input', 'output', 'seconds']
        if (state.get('analysis') or {}).get('batch_correction'):
            keys.append('corrections')
        if state.get('request_state') == 'pending':
            stop = 'unknown'
        elif any(not total.remaining[key] for key in keys):
            stop = 'batch'
        elif any(not chapter_usage.remaining[key] for key in keys):
            stop = 'chapter'
    return BatchChapter(failure=failure, retryable=retryable and not stop, batch_id=snapshot['id'], task_id=task.id, questions=questions,
                        status=task.status, progress=task.progress, stage=task.stage,
                        findings=findings, unresolved=unresolved, chapter_usage=chapter_usage, batch_usage=total, stop=stop,
                        revision=state.get('batch_revision', 0))


async def progress(db, project_id, batch_id=None):
    """只显示仍有读取资格的本项目任务，不因轮询推进任务。"""
    stmt = batch_tasks(db, project_id)
    if batch_id:
        stmt = stmt.where(Task.input_snapshot['chapter_batch']['id'].as_string() == batch_id)
    rows = []
    groups = defaultdict(list)
    for task in await db.scalars(stmt.order_by(Task.created_at.desc(), Task.input_snapshot['analysis_order'].as_integer().desc())):
        groups[task.input_snapshot['chapter_batch']['id']].append(task)
    for tasks in groups.values():
        chapters, total = batch_usage(tasks)
        superseded = {item.retry_of_task_id for item in tasks}
        for task in tasks:
            if task.target_removed or task.id in superseded:
                continue
            resource = PermissionResource(kind='task', tenant_id=task.tenant_id, project_id=project_id, resource_id=task.id)
            if not await db.access.policy.allows(db.access.principal, 'read', resource):
                continue
            chapter = await db.get(Chapter, task.input_snapshot['task_public_metadata']['chapter_id'])
            if chapter and chapter.project_id == project_id and await allows_chapter(db, chapter, 'read'):
                row = _progress(task, chapters[task.id], total)
                if task.status == TaskStatus.succeeded and (version := task.input_snapshot['chapter_batch'].get('basis_version')):
                    row.saved = await saved_result(db, task, chapter)
                    if row.saved:
                        rows.append(row)
                        continue
                    if chapter.understanding_unsaved or version != ChapterRead.model_validate(chapter).basis_version:
                        row.unresolved.append('章节已有改动，请重新核对')
                    elif not row.unresolved and selected_reading(task):
                        row.draft_id, row.basis_version = task.target_id, version
                for name in await changed_questions(db, chapter, task):
                    row.draft_id = None
                    row.retryable = False
                    row.unresolved.append(f'{name} · 依据已变化，请重新选择')
                if task.error_code == 'task_access_denied':
                    row.unresolved.append('执行资格已失效，请重新确认授权')
                rows.append(row)
    return rows


async def start(db, project_id, body):
    """锁定选章并复核已见影响项，在同一事务内固定各章正式稿和可查证材料。"""
    await require_project(db, project_id, 'execute', lock=True)
    batch_id = str(body.request_id)
    digest = sha256(body.model_dump_json().encode()).hexdigest()
    previous = await db.scalar(batch_tasks(db, project_id).where(
        Task.input_snapshot['chapter_batch']['id'].as_string() == batch_id).with_for_update())
    if previous:
        if previous.input_snapshot['chapter_batch']['digest'] != digest:
            raise HTTPException(409, '批次范围与原请求不同')
        return await progress(db, project_id, batch_id)
    selected = defaultdict(list)
    for row in body.questions:
        selected[row.chapter_id].append(row)
    chapters = {}
    for key in sorted(selected):
        chapter = await require_chapter(db, key, 'execute', lock=True)
        if chapter.project_id != project_id or not await allows_chapter(db, chapter, 'read'):
            raise HTTPException(403, '无权读取所选章节')
        chapters[key] = chapter
    impacts = await chapter_impacts(db, project_id)
    for row in body.questions:
        if row not in impacts or not row.scope.executable or not row.scope.characters:
            raise HTTPException(409, '章节或核对依据已变化，请重新选择')
        impacts.remove(row)
    root_id = None
    for key, questions in selected.items():
        chapter = chapters[key]
        inputs = basis(chapter)
        inputs.identity_only = True
        inputs.authorized = [[0, len(inputs.raw_text)]]
        state = chapter.understanding or {}
        inputs.prior['identity_reading'] = state.get('identity_reading', {}).get('identities', [])
        inputs.prior['confirmations'] = state.get('confirmations', [])
        inputs.batch_questions = [row.model_dump(include={'name', 'original', 'current', 'question'})
                                  for row in questions]
        frozen = [row.model_dump() for row in questions]
        snapshot = dict(id=batch_id, digest=digest, questions=frozen, basis_version=ChapterRead.model_validate(chapter).basis_version,
                        dependencies=await batch_dependencies(db, chapter, frozen))
        target = str(uuid5(body.request_id, key))
        receipt = await create_one_shot_task(
            db, operation=SOURCE_ANALYSIS, target_type='chapter_draft_analysis', target_id=target,
            request_id=target, project_id=project_id, reject_active=True, inputs=inputs,
            request_payload={'scope': 'identity_reading'}, title=f'旧章核对 · {chapter.title}',
            metadata=dict(project_id=project_id, chapter_id=key, draft_id=target),
            snapshot_metadata={'chapter_batch': snapshot})
        # 首章任务承载整批共享账。与所有章节一并提交，Worker 只能看到已绑定的快照。
        root_id = root_id or receipt.task_id
        task = await db.get(Task, receipt.task_id)
        task.input_snapshot = {**task.input_snapshot, 'operation_root': root_id, 'source_agent': True,
                               'source_limits': questions[0].scope.limits}
    await db.flush()
    return await progress(db, project_id, batch_id)
