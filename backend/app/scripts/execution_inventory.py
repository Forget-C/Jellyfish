"""S02e 一次性只读盘点。使用分镜演练专库地址，报告不含原文、配置和文件内容。"""
import asyncio
import json
from hashlib import sha256

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Chapter, FileItem, FileUsage, Project, Task, TaskEvent, TaskInput, TaskOutput
from app.models.approval import ApprovalDecision, ApprovalRequest, ApprovalSubject
from app.models.canvas_assistant import CanvasAssistantQueuedMessage, CanvasAssistantSession
from app.models.canvas_generation_approval import CanvasGenerationApproval
from app.models.directing import DirectingRevision, DivisionVersion, Sequence, StoryboardDraft
from app.models.experiment_sessions import ExperimentMessage, ExperimentSession
from app.models.generation_canvas import CanvasPreview, CanvasRunNode, GenerationCanvas
from app.scripts.storyboard_retirement import copy_url, has_submission, legacy_waits, records, standalone_step, task_summary


def item(tenant, project):
    """保留、解除、可移除仅描述局部事实，任何阻断都优先于处理建议。"""
    return dict(tenant=tenant, project=project, keep=[], release=[], remove=[], block=[])


def link(tasks, source, target, reason, source_id):
    """悬空引用和跨范围引用不可作为执行或清理依据。"""
    if not isinstance(target, str) or target not in tasks:
        source['block'].append('missing_task:' + source_id)
        return
    task = tasks[target]
    task['keep'].append(reason)
    if source['tenant'] != task['tenant'] or source['project'] != task['project']:
        source['block'].append('cross_scope:' + target)
        task['block'].append('cross_scope:' + source_id)


MIXED_CHECKPOINT = 'mixed_checkpoint'
OBJECT_BATCH = {
    'storyboard_clues': 'directing_chapter_clues',
    'storyboard_objects': 'directing_object_extract',
    'storyboard_organization': 'directing_object_organize',
}


def task_item(row, projects):
    result = item(row.tenant_id, row.project_id)
    batch = records(records(row.input_snapshot).get('chapter_batch'))
    result.update(kind=row.kind, status=row.status, stage=row.stage, source=row.operation_source,
                  batch=batch.get('id'), root=batch.get('root_id'), children=[])
    if not row.project_id and row.kind in ('chapter_analysis', 'directing_divide', 'directing_storyboard'):
        result['block'].append('ownership_unknown')
    if row.project_id and projects.get(row.project_id) != row.tenant_id:
        result['block'].append('ownership_unknown')
    if row.target_type in OBJECT_BATCH:
        result['keep'].append('object_batch')
        if not row.project_id or OBJECT_BATCH[row.target_type] != row.kind:
            result['block'].append('object_scope_unknown')
    if has_submission(row.input_snapshot):
        result['keep'].append('submission')
    if row.result is not None:
        result['keep'].append('result')
    state = records(row.storyboard_interaction)
    if 'budget_usage' in state:
        result['keep'].append('budget_usage')
    if row.kind in ('image_generation', 'video_generation'):
        result['keep'].append('independent_media')
        if row.provider_task_id:
            result['keep'].append('remote_receipt')
            return result
    elif row.target_type not in OBJECT_BATCH and row.kind not in (
            'chapter_analysis', 'directing_divide', 'directing_storyboard', 'directing_object_extract'):
        result['block'].append('generation_unknown')
    elif row.execution_progress is not None or not state.keys() & {'resume', 'pending', 'request_state', 'repair'}:
        result['block'].append('generation_unknown')
    elif row.status in ('queued', 'running'):
        result['release'].append(row.status)
    if 'request_unknown' in task_summary(row)['blockers']:
        result['block'].append('request_unknown')
    if state.keys() - {'resume', 'pending', 'request_state', 'repair', 'budget_usage'}:
        result['block'].append(MIXED_CHECKPOINT)
    return result


async def storyboard_links(db, tasks, projects):
    chapters = dict((await db.execute(select(Chapter.id, Chapter.project_id))).all())
    drafts = {}
    for row in await db.scalars(select(StoryboardDraft)):
        project = chapters.get(row.chapter_id)
        entry = drafts[row.id] = item(projects.get(project), project)
        entry['keep'].append('draft')
        if not entry['tenant']:
            entry['block'].append('ownership_unknown')
        if row.delivery_request:
            entry['block'].append('verify_delivery')
        if row.task_ids is not None and not isinstance(row.task_ids, dict):
            entry['block'].append('verify_task_links')
        for scene, target in records(row.task_ids).items():
            link(tasks, entry, target, f'draft:{row.id}:{scene}', row.id)
        entry['release'] = legacy_waits(row)
        # 旧等待只接受明确的场次编号，不能把过滤后的空列表当作没有授权。
        waits = row.waiting_authorizations
        if waits is not None and waits != {} and (
                not isinstance(waits, list) or any(not isinstance(key, str) or not key.strip() for key in waits)):
            entry['block'].append('verify_authorization')
    revisions = select(DirectingRevision.id, DirectingRevision.source_task_id, Sequence.chapter_id).join(
        Sequence, Sequence.id == DirectingRevision.sequence_id)
    versions = select(DivisionVersion.id, DivisionVersion.source_task_id, DivisionVersion.chapter_id)
    for name, query in [('version', versions), ('revision', revisions)]:
        for key, target, chapter in await db.execute(query):
            if target:
                project = chapters.get(chapter)
                link(tasks, item(projects.get(project), project), target, f'{name}:{key}', key)
    return drafts


async def media_links(db, tasks, projects):
    files = {key: dict(tenant=tenant, uses=[], tasks=[], block=[], keep=['original'])
             for key, tenant in await db.execute(select(FileItem.id, FileItem.tenant_id))}
    for row in await db.scalars(select(FileUsage)):
        entry = files[row.file_id]
        if row.project_id is not None:
            if not projects.get(row.project_id):
                entry['block'].append('ownership_unknown')
            elif projects[row.project_id] != entry['tenant']:
                entry['block'].append('cross_scope:' + row.project_id)
        entry['uses'].append(f'{row.project_id}:{row.usage_kind}:{row.source_ref}')
    for model in (TaskInput, TaskOutput):
        for key, target in await db.execute(select(model.file_id, model.task_id)):
            entry = files[key]
            entry['tasks'].append(target)
            tasks[target]['keep'].append(f'{model.__tablename__}:{key}')
            if tasks[target]['tenant'] != entry['tenant']:
                entry['block'].append('cross_scope:' + target)
                tasks[target]['block'].append('cross_scope:' + key)
    return files


async def canvas_links(db, tasks):
    canvases = {key: item(tenant, project) for key, tenant, project in await db.execute(
        select(GenerationCanvas.id, GenerationCanvas.tenant_id, GenerationCanvas.project_id))}
    for canvas, node, target in await db.execute(select(CanvasRunNode.canvas_id, CanvasRunNode.id, CanvasRunNode.task_id)):
        if target:
            link(tasks, canvases[canvas], target, 'node:' + node, node)
    for session in await db.scalars(select(CanvasAssistantSession)):
        if any(value is not None for value in (session.pending_token, session.pending_until,
                                                session.pending_request, session.pending_checkpoint)):
            entry = canvases[session.canvas_id]
            entry['pending'] = records(records(session.pending_request).get('command')).get('request_id')
            entry['block'].append('verify_pending_turn')
    for row in await db.scalars(select(CanvasPreview).order_by(CanvasPreview.token)):
        # 预检令牌可用于提交，只展示其摘要及绑定依据。
        key = sha256(row.token.encode()).hexdigest()
        previews = canvases[row.canvas_id].setdefault('previews', {})
        previews[key] = dict(card=row.card_id, revision=row.revision, basis=row.basis_hash,
                             expires=row.expires_at.isoformat())
    for row in await db.scalars(select(CanvasAssistantQueuedMessage)):
        canvases[row.canvas_id]['keep'].append(f'queue:{row.request_id}:{row.state}')
        if row.state in ('queued', 'admitted') or (not row.turn_id and row.state != 'removed'):
            canvases[row.canvas_id]['block'].append('verify_queue:' + row.request_id)
    decisions = {}
    for row in await db.scalars(select(ApprovalDecision)):
        for group in row.group_ids:
            decisions.setdefault((row.request_id, group, row.action), []).append(row.id)
    approvals = {}
    query = select(CanvasGenerationApproval, ApprovalRequest.group_states, ApprovalSubject.tenant_id).join(
        ApprovalRequest, CanvasGenerationApproval.request_id == ApprovalRequest.id).join(
        ApprovalSubject, ApprovalRequest.subject_id == ApprovalSubject.id)
    for row, groups, tenant in await db.execute(query):
        entry = approvals[row.request_id] = item(tenant, row.project_id)
        entry.update(canvas=row.canvas_id, state=row.state, group=row.group_id)
        entry['decisions'] = decisions.get((row.request_id, row.group_id, 'approve'), [])
        entry['keep'].append('decision_history')
        owner = canvases.get(row.canvas_id)
        if not owner or owner['tenant'] != tenant or owner['project'] != row.project_id:
            entry['block'].append('ownership_unknown')
        if row.task_id:
            link(tasks, entry, row.task_id, 'approval:' + row.request_id, row.request_id)
        elif row.admission is not None or row.state == 'unknown':
            entry['block'].append('verify_admission')
        elif row.state == 'pending' and records(groups).get(row.group_id) == 'approved':
            if len(entry['decisions']) == 1 and not entry['block']:
                entry['release'].append('approved_unexecuted')
            else:
                entry['block'].append('verify_decision')
    return canvases, approvals


def isolated_step(row, entry):
    """只识别独立的旧步骤编号，不整列清空，也不给出任务删除建议。"""
    if entry['keep'] or entry['block'] or entry['batch'] or row.retry_of_task_id:
        return False
    state = records(row.storyboard_interaction)
    if row.status not in ('failed', 'cancelled') or state.keys() != {'resume'}:
        return False
    return standalone_step(state['resume'])


async def inventory(db):
    """从受理载体反查依赖，最后只对可分离的无引用旧断点给出候选。"""
    projects = dict((await db.execute(select(Project.id, Project.tenant_id))).all())
    rows = list(await db.scalars(select(Task)))
    tasks = {row.id: task_item(row, projects) for row in rows}
    for row in rows:
        entry = tasks[row.id]
        if row.target_type in OBJECT_BATCH:
            for key in ('clue_task', 'organization_task'):
                target = records(row.input_snapshot).get(key)
                if target is not None:
                    link(tasks, entry, target, key + ':' + row.id, row.id)
        root = entry['root']
        if root:
            link(tasks, entry, root, 'batch:' + row.id, row.id)
            if isinstance(root, str) and root in tasks:
                tasks[root]['children'].append(row.id)
                if not entry['batch'] or entry['batch'] != tasks[root]['batch']:
                    entry['block'].append('batch_mismatch')
        if row.retry_of_task_id:
            link(tasks, entry, row.retry_of_task_id, 'retry:' + row.id, row.id)
    for target, cursor in await db.execute(select(TaskEvent.task_id, TaskEvent.cursor)):
        tasks[target]['keep'].append(f'event:{cursor}')
    labs = {}
    for row in await db.scalars(select(ExperimentSession)):
        entry = labs[row.id] = item(row.tenant_id, None)
        entry['keep'].append('history')
        if row.active_turn or row.chat_execution:
            entry['block'].append('verify_turn')
    for session, key, target in await db.execute(select(
            ExperimentMessage.session_id, ExperimentMessage.id, ExperimentMessage.task_id)):
        if target:
            link(tasks, labs[session], target, 'message:' + key, key)
    drafts = await storyboard_links(db, tasks, projects)
    files = await media_links(db, tasks, projects)
    canvases, approvals = await canvas_links(db, tasks)
    # 未识别的引用布局可能指向任一任务，不能给出可移除步骤的建议。
    unknown_links = any('verify_task_links' in draft['block'] for draft in drafts.values())
    for row in rows:
        entry = tasks[row.id]
        if not unknown_links and isolated_step(row, entry):
            entry['remove'].append('storyboard_interaction.resume.step')
    groups = dict(tasks=tasks, drafts=drafts, files=files, canvases=canvases, approvals=approvals, labs=labs)
    for group in groups.values():
        for entry in group.values():
            for values in entry.values():
                if isinstance(values, list):
                    values.sort()
    return dict(**groups, counts={name: len(group) for name, group in groups.items()},
                blocked=any(entry['block'] for group in groups.values() for entry in group.values()))


async def main():
    """所有读取使用同一个服务端强制只读的一致性快照。"""
    engine = create_async_engine(copy_url(), isolation_level='REPEATABLE READ')
    try:
        async with async_sessionmaker(engine)() as db:
            await db.execute(text('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'))
            revision = (await db.execute(text('SELECT version_num FROM alembic_version'))).scalar_one()
            print(json.dumps(dict(revision=revision, **await inventory(db)), sort_keys=True))
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
