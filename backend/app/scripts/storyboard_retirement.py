"""章节分镜开发库副本默认只读预检。显式设置 JELLYFISH_STORYBOARD_COPY_URL，禁止使用应用库。"""
import argparse
import asyncio
import json
import os
import re

from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.core.contracts.model_execution import ModelExecutionBasis
from app.models import Actor, Chapter, Character, Costume, FileItem, FileUsage, Project, Prop, Scene, Task, TaskEvent, TaskInput, TaskOutput
from app.models.canvas_assistant import CanvasAssistantSession
from app.models.canvas_edit_approval import CanvasEditApprovalSnapshot
from app.models.canvas_generation_approval import CanvasGenerationApproval
from app.models.generation_canvas import CanvasRun, CanvasRunNode, GenerationCanvas
from app.models.directing import (
    DirectingAction, DirectingBatchItem, DirectingRevision, DivisionVersion, StoryboardAbandonment, StoryboardDraft, Take,
)
from app.models.experiment_sessions import ExperimentMessage
from app.schemas.generation_canvas import CanvasDocument
from app.services.chapters.storyboards import DELIVERY_STAGES, read_draft
from app.services.generation_canvas.store import CanvasStore
from app.services.task_service import AWAITING_STORYBOARD_ANSWER, SUBMISSION_IN_FLIGHT, SUBMISSION_UNKNOWN


def copy_url():
    """只接受本机专用的一次性 MySQL 库，无默认值、无连接覆盖参数。"""
    value = os.environ.get('JELLYFISH_STORYBOARD_COPY_URL')
    if not value:
        raise ValueError('请显式指定一次性开发库副本')
    url = make_url(value)
    if (url.drivername != 'mysql+aiomysql' or url.host != '127.0.0.1' or url.query
            or not re.fullmatch(r'jellyfish_check_retirement_[a-zA-Z0-9_]+', url.database or '')
            or url.database.casefold() == (make_url(settings.database_url).database or '').casefold()):
        raise ValueError('禁止连接应用库或非专用库')
    return url


def records(value):
    """统计旧记录时只读取仍可辨识的字典。"""
    return value if isinstance(value, dict) else {}


def entries(value):
    return value if isinstance(value, list) else []


def fixed_planning(value):
    """新版授权及执行都要冻结场景关系和线索，允许明确的空集合。"""
    return (isinstance(value.get('related_scenes'), list) and isinstance(value.get('chapter_clues'), list)
            and isinstance(value.get('unrevealed_names'), dict))


def legacy_waits(row):
    """仅移除缺少固定模型或生效依据的等待，混合记录逐场保留。"""
    if isinstance(row.waiting_authorizations, list):
        return [key for key in row.waiting_authorizations if isinstance(key, str)]
    expired = []
    for key, value in records(row.waiting_authorizations).items():
        basis = records(value)
        try:
            ModelExecutionBasis.model_validate(basis.get('model_execution_basis'))
        except ValueError:
            expired.append(key)
            continue
        if (not basis.get('basis') or not isinstance(basis.get('shooting_notes'), list)
                or not isinstance(basis.get('source_explanations'), list)
                or not fixed_planning(records(basis.get('planning')))):
            expired.append(key)
    return expired


def scene_conflict(row):
    """按方案保存的正文核对范围和承接，章节后续改稿不能使方案失效。"""
    scenes = entries(row.scenes)
    if row.stage not in ('division', 'configure') or not all(isinstance(item, dict) for item in scenes):
        return None
    seen = set()
    ranges = []
    for scene in scenes:
        span = records(scene.get('span'))
        start, end = span.get('start'), span.get('end')
        if not scene.get('id') or not span:
            return 'missing_scene_basis'
        if not isinstance(scene['id'], str) or not isinstance(start, int) or not isinstance(end, int):
            return None
        if not 0 <= start < end <= len(row.raw_text) or not row.raw_text[start:end].strip():
            return 'invalid_scene_range'
        previous = scene.get('predecessor_id')
        if scene['id'] in seen or (previous and (not isinstance(previous, str) or previous not in seen)):
            return 'invalid_scene_identity'
        seen.add(scene['id'])
        ranges.append((start, end))
    ranges.sort()
    overlap = any(left[1] > right[0] for left, right in zip(ranges, ranges[1:]))
    return 'overlapping_scenes' if overlap else None


def draft_summary(row):
    """只有明确的业务冲突可列为候选，单纯不能读取的记录留待核实。"""
    blockers = []
    conflict = scene_conflict(row)
    try:
        read_draft(row)
    except (ValueError, TypeError, AttributeError, KeyError, IndexError):
        compatible = False
        if not conflict and row.stage not in DELIVERY_STAGES:
            blockers.append('unclassified')
    else:
        compatible = not conflict
    members = [item for context in records(row.contexts).values()
               for item in entries(records(context).get('objects')) if isinstance(item, dict)]
    if row.delivery_request or row.stage in DELIVERY_STAGES or (row.stage == 'delivered' and not row.canvas_id):
        blockers.append('delivery_unknown')
    if row.waiting_authorizations:
        blockers.append('waiting_authorization')
    return dict(compatible=compatible, conflict=conflict, blockers=blockers, legacy_waits=legacy_waits(row), stage=row.stage, canvas_id=row.canvas_id, members=len(members),
                groups=len({item['story_id'] for item in members if isinstance(item.get('story_id'), str)}
                           | records(row.story_names).keys() | records(row.appearances).keys()),
                appearances=sum(len(records(items)) for items in records(row.appearances).values()),
                candidate_edits=sum(len(records(records(batch).get('items')))
                                    for batch in records(row.candidate_edits).values()))


TARGETS = ('storyboard_draft', 'storyboard_division', 'storyboard_clues', 'storyboard_notes',
           'storyboard_note_extraction', 'storyboard_objects', 'storyboard_organization')


def has_submission(snapshot):
    """旧直接提交和嵌套业务请求均可用于防重。"""
    if isinstance(snapshot, dict):
        return any(key == 'request_id' or key.endswith('_request_id') or has_submission(value)
                   for key, value in snapshot.items())
    return isinstance(snapshot, list) and any(has_submission(value) for value in snapshot)


def standalone_step(value):
    """步骤号必须是独立整数，拒绝布尔值和混入选择等业务内容的对象。"""
    resume = records(value)
    step = resume.get('step')
    return resume.keys() == {'step'} and isinstance(step, int) and not isinstance(step, bool)


def protected_checkpoint(state):
    """无法确认独立的步骤或夹有业务属性的记录均留待核实。"""
    if state is None:
        return False
    if not isinstance(state, dict) or state.keys() - {'resume', 'pending', 'repair', 'request_state'}:
        return True
    if 'resume' not in state:
        return False
    return not standalone_step(state['resume'])


def task_summary(task):
    """旧执行记录、待答和未知回执分别列明，禁止以失败状态推断未发送。"""
    snapshot = records(task.input_snapshot)
    state = records(task.storyboard_interaction)
    try:
        ModelExecutionBasis.model_validate(snapshot.get('model_execution_basis'))
        compatible = not any(state.get(key) for key in ('pending', 'resume', 'repair', 'organization')) or bool(
            state.get('budget_usage'))
    except ValueError:
        compatible = False
    blockers = []
    if task.target_type == 'storyboard_draft':
        args = records(snapshot.get('run_args'))
        compatible = compatible and bool(snapshot.get('scene_id') and args.get('source_version')
                                         and args.get('script_text') and 'source_start' in args
                                         and isinstance(args.get('source_explanations'), list)
                                         and isinstance(args.get('shooting_notes'), list) and fixed_planning(args))
    if task.status in ('queued', 'running'):
        blockers.append('active_write')
    if task.stage == AWAITING_STORYBOARD_ANSWER or state.get('pending'):
        blockers.append('question')
    if (task.error_code in ('chapter_request_unknown', SUBMISSION_UNKNOWN) or state.get('request_state') == 'pending'
            or task.stage in (SUBMISSION_UNKNOWN, SUBMISSION_IN_FLIGHT) or task.provider_task_id):
        blockers.append('request_unknown')
    draft_id = records(snapshot.get('task_public_metadata')).get('draft_id')
    if task.target_type not in ('storyboard_division', 'storyboard_objects'):
        if draft_id and draft_id != task.target_id:
            blockers.append('ownership_unknown')
        draft_id = task.target_id
    return dict(compatible=compatible, blockers=blockers, target=task.target_type, status=task.status,
                draft_id=draft_id if isinstance(draft_id, str) else None,
                stage=task.stage, recovery=bool(state), candidates=len(entries(records(task.result).get('objects'))))


def references(value):
    """旧版文档也可能持有文件，不依赖新契约解析成功才查引用。"""
    if isinstance(value, dict):
        yield from value.keys()
        value = value.values()
    elif isinstance(value, str):
        yield value
        return
    elif not isinstance(value, list):
        return
    for item in value:
        yield from references(item)


async def canvas_inventory(db, drafts, files, tasks):
    owners = {item['canvas_id'] for item in drafts.values() if item['canvas_id']}
    canvases = {}
    for row in await db.scalars(select(GenerationCanvas).order_by(GenerationCanvas.id)):
        links = set(references([row.document, row.detached_proofs]))
        for key in tasks.keys() & links:
            tasks[key]['protected_by_canvas'] = True
        for key in files.keys() & links:
            files[key]['canvases'].append(row.id)
        source = records(records(row.document).get('fixed_source'))
        if row.id not in owners and not (row.kind == 'creating' or (
                row.kind == 'scene' and not row.sequence_id and source.get('whole_chapter'))):
            continue
        try:
            compatible = CanvasDocument.model_validate(row.document).id == row.id
        except ValueError:
            compatible = False
        # 仅列出明确的旧版实验格式，现行或未知版本解析失败时仍保护交付成果。
        version = records(row.document).get('schema_version')
        experiment = row.kind == 'scene' and isinstance(version, int) and version is not True and version == 1
        canvases[row.id] = dict(kind=row.kind, compatible=compatible, experiment=experiment, blockers=[])
    for item in drafts.values():
        key = item['canvas_id']
        if not key:
            continue
        canvas = canvases.get(key)
        expected = 'scene' if item['stage'] == 'delivered' else 'creating'
        if (not canvas or canvas['kind'] != expected) and 'delivery_unknown' not in item['blockers']:
            item['blockers'].append('delivery_unknown')
    return canvases


async def preflight(db, *, locking=False):
    """只返回标识与范围，不输出原文、模型配置或文件内容。"""
    files = {key: dict(canvases=[], drafts=[], usages=[], tasks=[]) for key in await db.scalars(select(FileItem.id))}
    protected = {}
    for model in (Project, Chapter, Actor, Character, Costume, Prop, Scene, FileItem, GenerationCanvas):
        protected[model.__tablename__] = list(await db.scalars(select(model.id).order_by(model.id)))
    owners = dict((await db.execute(select(Chapter.id, Chapter.project_id))).all())
    rows = list(await db.scalars(select(Task).order_by(Task.id)))
    tasks = {row.id: task_summary(row) for row in rows if row.target_type in TARGETS}
    # 字符串来源也需保护。执行时用当前锁定读核对，包括首次盘点后新增的消息。
    shared = set()
    for column in (TaskEvent.task_id, ExperimentMessage.task_id, CanvasGenerationApproval.task_id,
                   DivisionVersion.source_task_id, DirectingRevision.source_task_id, Take.task_id,
                   DirectingAction.task_id, DirectingBatchItem.task_id):
        query = select(column).where(column.is_not(None))
        shared.update(await db.scalars(query.with_for_update() if locking else query))
    for row in rows:
        if (row.execution_progress is not None or row.result is not None or has_submission(row.input_snapshot)
                or protected_checkpoint(row.storyboard_interaction)):
            shared.add(row.id)
        links = set(references([row.retry_of_task_id, row.input_snapshot, row.storyboard_interaction, row.result]))
        shared.update((tasks.keys() & links) - {row.id})
    drafts = {}
    for row in await db.scalars(select(StoryboardDraft).order_by(StoryboardDraft.id)):
        drafts[row.id] = draft_summary(row)
        drafts[row.id]['project_id'] = owners.get(row.chapter_id)
        if not owners.get(row.chapter_id):
            drafts[row.id]['blockers'].append('ownership_unknown')
        links = set(references([row.contexts, row.candidate_edits, row.appearances, row.task_ids, row.temporary_edits,
                               row.delivery_request, row.organization_state, row.waiting_authorizations]))
        for key in files.keys() & links:
            files[key]['drafts'].append(row.id)
        for key in tasks.keys() & links:
            tasks[key].setdefault('draft_references', []).append(row.id)
    canvases = await canvas_inventory(db, drafts, files, tasks)
    for row in rows:
        if row.id not in tasks:
            continue
        task = tasks[row.id]
        owner = drafts.get(task['draft_id'])
        if not owner or not row.project_id or owner['project_id'] != row.project_id:
            task['ownership_unknown'] = True
        if task.get('ownership_unknown') and not task['blockers']:
            task['blockers'].append('ownership_unknown')
    for key, kind in await db.execute(select(FileUsage.file_id, FileUsage.usage_kind).order_by(FileUsage.id)):
        files[key]['usages'].append(kind)
    for model in (TaskInput, TaskOutput):
        for key, task_id in await db.execute(select(model.file_id, model.task_id).order_by(model.task_id)):
            files[key]['tasks'].append(task_id)
    for canvas_id, task_id in await db.execute(select(CanvasRunNode.canvas_id, CanvasRunNode.task_id)):
        if canvas_id in canvases:
            canvases[canvas_id]['blockers'] = ['run_reference']
        if task_id in tasks:
            tasks[task_id]['protected_by_canvas'] = True
    for file in files.values():
        shared.update(file['tasks'])
    for key, task in tasks.items():
        if key in shared or task.get('protected_by_canvas'):
            task['blockers'].append('shared_reference')
        draft = drafts.get(task['draft_id'])
        if draft and task['blockers']:
            draft.setdefault('unresolved_tasks', []).append(key)
        if draft and draft['blockers']:
            task['protected_by_draft'] = True
    candidates = {'drafts': [], 'tasks': [], 'creating_canvases': []}
    for key, draft in drafts.items():
        if draft['compatible'] or draft['blockers'] or draft.get('unresolved_tasks') or draft['stage'] == 'delivered':
            continue
        canvas_id = draft['canvas_id']
        if canvas_id:
            if canvases[canvas_id]['blockers'] or sum(d['canvas_id'] == canvas_id for d in drafts.values()) != 1:
                draft['blockers'].append('canvas_reference')
                continue
            candidates['creating_canvases'].append(canvas_id)
        candidates['drafts'].append(key)
    candidates['tasks'] = [key for key, task in tasks.items() if not task['compatible'] and not task['blockers']
                           and not task.get('draft_references') and not task.get('protected_by_draft') and not task.get('protected_by_canvas')]
    protected['generation_canvases'] = sorted(set(protected['generation_canvases']) - set(candidates['creating_canvases']))
    return dict(protected=protected, drafts=drafts, tasks=tasks, candidates=candidates, canvases=canvases,
                experimental_canvases=[key for key, item in canvases.items()
                                       if not item['compatible'] and item['experiment']],
                protected_files={key: item for key, item in files.items() if any(item.values())},
                counts={name: len(keys) for name, keys in candidates.items()})


async def retire(db, task_ids, draft_ids):
    """仅退役列明的旧执行。锁住副本中的草稿与任务，避免领取、重试与交付穿过复核窗口。"""
    drafts = {row.id: row for row in await db.scalars(select(StoryboardDraft).with_for_update())}
    rows = {row.id: row for row in await db.scalars(select(Task).with_for_update())}
    report = await preflight(db, locking=True)
    blocked, revoked = {}, {}
    for key in draft_ids:
        item = report['drafts'].get(key)
        if (not item or item['stage'] == 'delivered' or set(item['blockers']) - {'waiting_authorization'}
                or set(item.get('unresolved_tasks', [])) - task_ids):
            blocked[key] = 'draft_unresolved'
            continue
        draft = drafts[key]
        if expired := item['legacy_waits']:
            revoked[key] = expired
            draft.waiting_authorizations = {k: v for k, v in records(draft.waiting_authorizations).items()
                                            if k not in expired}
        if task_ids.intersection(records(draft.task_ids).values()):
            draft.task_ids = {k: v for k, v in draft.task_ids.items() if v not in task_ids}
    if draft_ids:
        await db.flush()
        report = await preflight(db, locking=True)
    linked = {key for file in report['protected_files'].values() for key in file['tasks']}
    for document in await db.scalars(select(GenerationCanvas.document).with_for_update()):
        linked.update(task_ids.intersection(references(document)))
    for row in rows.values():
        if row.id not in task_ids:
            linked.add(row.retry_of_task_id)
            linked.update(task_ids.intersection(references([row.input_snapshot, row.storyboard_interaction, row.result])))
    for key in task_ids:
        item = report['tasks'].get(key)
        if not item or item['compatible']:
            blocked[key] = 'not_legacy'
        elif item.get('ownership_unknown') or 'ownership_unknown' in item['blockers']:
            blocked[key] = 'ownership_unknown'
        elif 'request_unknown' in item['blockers']:
            blocked[key] = 'request_unknown'
        elif item['status'] == 'running' and item['stage'] != AWAITING_STORYBOARD_ANSWER:
            blocked[key] = 'active_write'
        elif ('shared_reference' in item['blockers'] or key in linked or item.get('draft_references')
              or (item.get('protected_by_draft') and item['draft_id'] not in draft_ids)):
            blocked[key] = 'reference'
    if blocked:
        await db.rollback()
        return dict(blocked=blocked, retired=[], revoked={})
    for key in task_ids:
        await db.delete(rows[key])
    return dict(blocked={}, retired=sorted(task_ids), revoked=revoked)


async def protected_links(db, tasks, drafts, canvases, draft_ids, selected):
    """排除其他业务的关联和活跃记录，不能通过级联删除来推定它们属于清理范围。"""
    protected = set()
    targets = selected | draft_ids
    for task in tasks:
        protected.update(targets.intersection(references(
            [task.target_id, task.input_snapshot, task.storyboard_interaction, task.result])))
    for key, row in drafts.items():
        if key not in draft_ids:
            protected.update(targets.intersection(references([
                row.canvas_id, row.contexts, row.candidate_edits, row.delivery_request, row.organization_state,
                row.temporary_edits, row.appearances, row.waiting_authorizations])))
    for key, canvas in canvases.items():
        if key not in selected:
            protected.update(targets.intersection(references([canvas.document, canvas.detached_proofs])))
    for model in (CanvasRun, CanvasAssistantSession, CanvasGenerationApproval, CanvasEditApprovalSnapshot):
        protected.update(await db.scalars(select(model.canvas_id).where(model.canvas_id.in_(selected)).with_for_update()))
    for source in await db.scalars(select(FileUsage.source_ref).with_for_update()):
        if source.partition(':')[0] in targets:
            protected.add(source.partition(':')[0])
    return protected


async def remove_reviewed(db, draft_ids, experiment_ids):
    """在一次性副本重新核实整批范围，任一项失效则不写入。"""
    drafts = {row.id: row for row in await db.scalars(select(StoryboardDraft).with_for_update())}
    tasks = list(await db.scalars(select(Task).with_for_update()))
    canvases = {row.id: row for row in await db.scalars(select(GenerationCanvas).with_for_update())}
    report = await preflight(db)
    blocked, selected = {}, set()
    for key in draft_ids:
        item = report['drafts'].get(key)
        if not item or item['blockers'] or item.get('unresolved_tasks'):
            blocked[key] = 'unresolved'
            continue
        row = drafts[key]
        # 已交付仅可在单独列明实验画布和唯一回执时成对移除。
        experiment = row.stage == 'delivered' and row.canvas_id in experiment_ids
        if not experiment and (key not in report['candidates']['drafts'] or row.stage not in ('division', 'configure')):
            blocked[key] = 'not_candidate'
            continue
        if row.delivery_request or row.task_ids:
            blocked[key] = 'unresolved'
            continue
        if row.canvas_id:
            canvas = canvases[row.canvas_id]
            owner = await db.scalar(select(Chapter.project_id).where(Chapter.id == row.chapter_id))
            document = records(canvas.document)
            source = records(document.get('fixed_source'))
            owned = owner and canvas.project_id == owner and document.get('project_id') == owner
            exclusive = sum(other.canvas_id == canvas.id for other in drafts.values()) == 1
            # 公共删除入口以画布 ID 为 LIKE 前缀，不能允许通配符。
            identified = document.get('id') == canvas.id and re.fullmatch(r'[A-Za-z0-9-]+', canvas.id)
            if (not owned or not exclusive or not identified or canvas.sequence_id
                    or source.get('chapter_id', row.chapter_id) != row.chapter_id):
                blocked[key] = 'ownership'
                continue
            selected.add(canvas.id)
    for key in experiment_ids:
        if key not in report['experimental_canvases'] or key not in selected or report['canvases'][key]['blockers']:
            blocked[key] = 'not_reviewed_experiment'
    for key in await protected_links(db, tasks, drafts, canvases, draft_ids, selected):
        blocked[key] = 'reference'
    if blocked:
        return dict(blocked=blocked, removed_drafts=[], removed_canvases=[])
    for key in sorted(selected):
        canvas = canvases[key]
        await CanvasStore(db, canvas.project_id).delete_record(canvas, expected_revision=canvas.revision)
    for key in sorted(draft_ids):
        db.add(StoryboardAbandonment(id=key, chapter_id=drafts[key].chapter_id))
        await db.delete(drafts[key])
    return dict(blocked={}, removed_drafts=sorted(draft_ids), removed_canvases=sorted(selected))


async def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--retire-tasks', nargs='+', help='一次性副本已核清的旧任务 ID')
    parser.add_argument('--retire-waiting', nargs='+', help='已核清的草稿 ID，仅移除旧等待与指定的旧任务链接')
    parser.add_argument('--remove-drafts', nargs='+', help='副本已核清的不兼容草稿 ID，包含其专属创建中画布')
    parser.add_argument('--remove-experiments', nargs='+', help='单独核清的实验画布 ID，必须同时列出其回执草稿')
    args = parser.parse_args()
    removing = args.remove_drafts or args.remove_experiments
    if removing and (args.retire_tasks or args.retire_waiting):
        parser.error('先退役旧任务并核实结果，再单独清理')
    engine = create_async_engine(copy_url())
    try:
        async with async_sessionmaker(engine, autoflush=False)() as db:
            if removing:
                async with db.begin():
                    report = await remove_reviewed(db, set(args.remove_drafts or ()), set(args.remove_experiments or ()))
            elif args.retire_tasks or args.retire_waiting:
                async with db.begin():
                    report = await retire(db, set(args.retire_tasks or ()), set(args.retire_waiting or ()))
            else:
                await db.execute(text('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'))
                report = await preflight(db)
            print(json.dumps(report, ensure_ascii=False, sort_keys=True))
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
