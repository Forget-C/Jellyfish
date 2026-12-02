"""清理本机开发库的旧执行快照，保留关联的制品和已应用修订。"""

import argparse
import asyncio

from sqlalchemy import delete, select, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.models.directing import DirectingAction, DirectingBatchItem, DirectingRevision, DivisionVersion, Take
from app.models.experiment_sessions import ExperimentMessage
from app.models.generation_canvas import CanvasCheckReport, CanvasRun, CanvasRunNode, CanvasRunReceipt, CanvasScopeOccupancy, GenerationCanvas
from app.models.task import Task, TaskOutput
from app.services.task_service import TaskService


def has_legacy_credentials(snapshot: dict | None) -> bool:
    """识别执行配置及随画布冻结的检查配置。"""
    snapshot = snapshot or {}
    return 'api_key' in (snapshot.get('execution_config') or {}) or any(
        'api_key' in (plan.get('execution_config') or {}) for plan in snapshot.get('automatic_checks', [])
    )


async def retire(db, *, apply: bool) -> None:
    tasks = list(await db.scalars(select(Task).where(Task.kind.in_(
        ('image_generation', 'video_generation', 'text_chat', 'canvas_check',
         'directing_storyboard', 'directing_storyboard_check'),
    ))))
    retired = {task.id: task.kind for task in tasks if has_legacy_credentials(task.input_snapshot)
               or (task.kind.startswith('directing_storyboard') and not task.input_snapshot.get('model_execution_basis'))}
    nodes = [node for node in await db.scalars(select(CanvasRunNode))
             if node.task_id in retired or has_legacy_credentials(node.execution_snapshot)]
    print(f'旧任务 {len(retired)}，画布运行节点 {len(nodes)}')
    if not apply:
        return
    if await db.scalar(select(Take.id).where(Take.task_id.in_(retired)).limit(1)):
        raise RuntimeError('存在引用旧 TaskOutput 的 Take，需先拆除依赖以保留剪辑成果')
    for model, column in ((DirectingRevision, DirectingRevision.source_task_id),
                          (DivisionVersion, DivisionVersion.source_task_id),
                          (DirectingAction, DirectingAction.task_id), (DirectingBatchItem, DirectingBatchItem.task_id)):
        await db.execute(update(model).where(column.in_(retired)).values({column: None}))
    for message in await db.scalars(select(ExperimentMessage).where(ExperimentMessage.task_id.in_(retired))):
        modality = retired[message.task_id].removesuffix('_generation')
        files = list(await db.scalars(select(TaskOutput.file_id).where(
            TaskOutput.task_id == message.task_id).order_by(TaskOutput.ordinal)))
        if files:
            message.task_id = None
            message.status = None
            message.content = ''
            message.payload = {'result': {'primary_file_id': files[0], 'artifacts': [
                {'file_id': file_id, 'ordinal': index, 'modality': modality}
                for index, file_id in enumerate(files)
            ]}}
        else:
            await db.delete(message)
    for canvas in await db.scalars(select(GenerationCanvas).where(GenerationCanvas.sequence_id.is_not(None))):
        storyboard = canvas.document.get('storyboard')
        if storyboard and storyboard.get('continuity_check_task_id') in retired:
            canvas.document = {**canvas.document, 'storyboard': {
                key: value for key, value in storyboard.items() if key != 'continuity_check_task_id'
            }}
    for report in await db.scalars(select(CanvasCheckReport)):
        links = report.report.get('_tasks', {})
        remaining = {key: task_id for key, task_id in links.items() if task_id not in retired}
        if remaining != links:
            report.report = {**report.report, '_tasks': remaining}
    for node in nodes:
        if node.task_id in retired:
            node.task_id = None
        node.execution_snapshot = {'admitted_cursor': (node.execution_snapshot or {}).get('admitted_cursor', 0)}
        if node.status in {'queued', 'running'}:
            node.status = node.stage = 'cancelled'
            if run := await db.get(CanvasRun, node.run_id):
                run.lifecycle = 'finished'
            await db.execute(delete(CanvasScopeOccupancy).where(CanvasScopeOccupancy.node_id == node.id))
    for receipt in await db.scalars(select(CanvasRunReceipt)):
        if retired.keys() & receipt.response.get('task_ids', []):
            await db.delete(receipt)
    await db.flush()
    await TaskService(db).delete_retired_tasks(tuple(retired))


async def main(apply: bool) -> None:
    url = make_url(settings.database_url)
    if url.host not in {'localhost', '127.0.0.1', '::1'}:
        raise RuntimeError('只能连接本机开发库')
    engine = create_async_engine(url)
    try:
        async with async_sessionmaker(engine).begin() as db:
            await retire(db, apply=apply)
    finally:
        await engine.dispose()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='执行清理，省略时只统计')
    asyncio.run(main(parser.parse_args().apply))
