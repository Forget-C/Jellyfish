"""章节分镜开发库副本只读预检。显式设置 JELLYFISH_STORYBOARD_COPY_URL，禁止使用应用库。"""
import asyncio
import json
import os
import re

from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.core.contracts.model_execution import ModelExecutionBasis
from app.models import FileItem, FileUsage, Task, TaskInput, TaskOutput
from app.models.generation_canvas import CanvasRunNode, GenerationCanvas
from app.models.directing import StoryboardDraft
from app.schemas.generation_canvas import CanvasDocument
from app.services.chapters.storyboards import DELIVERY_STAGES, read_draft
from app.services.task_service import AWAITING_STORYBOARD_ANSWER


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


def draft_summary(row):
    """沿用实际打开契约，不依据年龄、是否分析或人工来源作推断。"""
    try:
        read_draft(row)
        compatible = True
    except (ValueError, TypeError, AttributeError, KeyError):
        compatible = False
    members = [item for context in records(row.contexts).values()
               for item in entries(records(context).get('objects')) if isinstance(item, dict)]
    blockers = []
    if row.stage in DELIVERY_STAGES or (row.stage == 'delivered' and not row.canvas_id):
        blockers.append('delivery_unknown')
    if row.waiting_authorizations:
        blockers.append('waiting_authorization')
    return dict(compatible=compatible, blockers=blockers, stage=row.stage, canvas_id=row.canvas_id, members=len(members),
                groups=len({item['story_id'] for item in members if isinstance(item.get('story_id'), str)}
                           | records(row.story_names).keys() | records(row.appearances).keys()),
                appearances=sum(len(records(items)) for items in records(row.appearances).values()),
                candidate_edits=sum(len(records(records(batch).get('items')))
                                    for batch in records(row.candidate_edits).values()))


TARGETS = ('storyboard_draft', 'storyboard_division', 'storyboard_clues', 'storyboard_notes',
           'storyboard_note_extraction', 'storyboard_objects', 'storyboard_organization')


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
    if task.status in ('queued', 'running'):
        blockers.append('active_write')
    if task.stage == AWAITING_STORYBOARD_ANSWER or state.get('pending'):
        blockers.append('question')
    if task.error_code == 'chapter_request_unknown' or state.get('request_state') == 'pending':
        blockers.append('request_unknown')
    draft_id = records(snapshot.get('task_public_metadata')).get('draft_id')
    return dict(compatible=compatible, blockers=blockers, target=task.target_type, status=task.status,
                draft_id=draft_id if isinstance(draft_id, str) else task.target_id,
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


async def canvas_inventory(db, drafts, files):
    owners = {item['canvas_id'] for item in drafts.values() if item['canvas_id']}
    canvases = {}
    for row in await db.scalars(select(GenerationCanvas).order_by(GenerationCanvas.id)):
        for key in files.keys() & set(references(row.document)):
            files[key]['canvases'].append(row.id)
        source = records(records(row.document).get('fixed_source'))
        if row.id not in owners and not (row.kind == 'creating' or (
                row.kind == 'scene' and not row.sequence_id and source.get('whole_chapter'))):
            continue
        try:
            compatible = CanvasDocument.model_validate(row.document).id == row.id
        except ValueError:
            compatible = False
        canvases[row.id] = dict(kind=row.kind, compatible=compatible, blockers=[])
    for item in drafts.values():
        key = item['canvas_id']
        if not key:
            continue
        canvas = canvases.get(key)
        expected = 'scene' if item['stage'] == 'delivered' else 'creating'
        if (not canvas or canvas['kind'] != expected) and 'delivery_unknown' not in item['blockers']:
            item['blockers'].append('delivery_unknown')
    return canvases


async def preflight(db):
    """只返回标识与范围，不输出原文、模型配置或文件内容。"""
    files = {key: dict(canvases=[], drafts=[], usages=[], tasks=[]) for key in await db.scalars(select(FileItem.id))}
    tasks = {task.id: task_summary(task) for task in await db.scalars(
        select(Task).where(Task.target_type.in_(TARGETS)).order_by(Task.id))}
    drafts = {}
    for row in await db.scalars(select(StoryboardDraft).order_by(StoryboardDraft.id)):
        drafts[row.id] = draft_summary(row)
        links = set(references([row.contexts, row.candidate_edits, row.appearances, row.task_ids, row.temporary_edits,
                               row.delivery_request, row.organization_state, row.waiting_authorizations]))
        for key in files.keys() & links:
            files[key]['drafts'].append(row.id)
        for key in tasks.keys() & links:
            tasks[key].setdefault('draft_references', []).append(row.id)
    canvases = await canvas_inventory(db, drafts, files)
    for key, task in tasks.items():
        draft = drafts.get(task['draft_id'])
        if draft and task['blockers']:
            draft.setdefault('unresolved_tasks', []).append(key)
        if draft and draft['blockers']:
            task['protected_by_draft'] = True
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
    return dict(drafts=drafts, tasks=tasks, candidates=candidates, canvases=canvases,
                experimental_canvases=[key for key, item in canvases.items()
                                       if not item['compatible'] and item['kind'] != 'creating'],
                protected_files={key: item for key, item in files.items() if any(item.values())},
                counts={name: len(keys) for name, keys in candidates.items()})


async def main():
    engine = create_async_engine(copy_url())
    try:
        async with async_sessionmaker(engine, autoflush=False)() as db:
            await db.execute(text('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'))
            print(json.dumps(await preflight(db), ensure_ascii=False, sort_keys=True))
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
