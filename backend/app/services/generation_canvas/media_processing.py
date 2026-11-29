"""持久化画布媒体处理任务，并从当前来源解析固定输出位置。"""
import asyncio
from hashlib import sha256
from io import BytesIO
import json

from fastapi import HTTPException
from sqlalchemy import select

from app.core import storage
from app.models.generation_canvas import CanvasCurrentOutput, CanvasResultSet
from app.models.studio import FileItem
from app.models.task import Task
from app.models.types import FileType
from app.schemas.generation_canvas import CanvasDocument, CanvasResolvedOutput, OutputIdentity
from app.services.directing.media import extract_boundary_frame
from app.services.generation_canvas.catalog import CARD_TITLES
from app.services.studio.file_usages import upsert_file_usage
from app.services.studio.files import require_available_file
from app.services.task_service import CANVAS_MEDIA_PROCESSING, TaskService


BOUNDARY_EDGES = {'processor.first_frame': 'start', 'processor.last_frame': 'end'}


def _sources(document, published):
    cards = {card.id: card for card in document.cards}
    incoming = {edge.target_card: edge for edge in document.edges if edge.target_port == 'video'}
    for card in document.cards:
        if card.type not in BOUNDARY_EDGES:
            continue
        edge = incoming.get(card.id)
        source = cards[edge.source_card] if edge else None
        file_id = None
        version = {}
        if source and source.type == 'content.video' and not source.uploading:
            file_id = source.file_id
        elif source and source.type == 'model.video' and source.id in published:
            result = published[source.id]
            position = edge.result_scope.positions[0] if edge.result_scope else 0
            file_id = next((item.get('file_id') for item in result.outputs
                            if item['source']['position'] == position and item.get('available', True)), None)
            version = {'source_result_set_id': result.id, 'source_position': position}
        if not file_id:
            yield card, None, None
            continue
        snapshot = {'canvas_id': document.id, 'card_id': card.id, 'operation': card.type,
                    'source_card_id': source.id, 'source_file_id': file_id, **version}
        key = sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest()[:32]
        yield card, key, snapshot


async def _jobs(db, keys):
    if not keys:
        return {}
    query = select(Task).where(Task.kind == CANVAS_MEDIA_PROCESSING, Task.target_id.in_(keys))
    rows = (await db.scalars(query)).all()
    superseded = {row.retry_of_task_id for row in rows}
    return {row.target_id: row for row in rows if row.id not in superseded}


async def _published(db, document):
    rows = await db.scalars(select(CanvasResultSet).join(CanvasCurrentOutput,
        CanvasCurrentOutput.result_set_id == CanvasResultSet.id).where(CanvasCurrentOutput.canvas_id == document.id))
    return {row.card_id: row for row in rows}


async def enqueue_processing(db, project_id, document):
    """调用方在画布保存事务内持锁，按来源版本只入队一次。"""
    if not any(card.type.startswith('processor.') for card in document.cards):
        return
    pending = [(card, key, snapshot) for card, key, snapshot in _sources(document, await _published(db, document)) if key]
    existing = await _jobs(db, [key for _, key, _ in pending])
    for _, key, snapshot in pending:
        if key not in existing:
            await _submit(db, project_id, key, snapshot)


async def _submit(db, project_id, key, snapshot, previous=None):
    return await TaskService(db).submit(kind=CANVAS_MEDIA_PROCESSING, project_id=project_id,
        target_type='canvas_processor', target_id=key, snapshot=snapshot, title=CARD_TITLES[snapshot['operation']], retry_of_task_id=previous,
        inputs=[('source_video', 0, snapshot['source_file_id'])])


async def retry_processing(store, canvas_id, card_id, failed_task_id):
    """串行核对当前来源及失败尝试，重放可观察当前状态。"""
    from app.services.generation_canvas.events import event_head, append_event
    db = store.db
    canvas = await store.get(canvas_id, lock=True)
    document = CanvasDocument.model_validate(canvas.document)
    published = await _published(db, document)
    sources = [(key, snapshot) for card, key, snapshot in _sources(document, published) if card.id == card_id]
    if not sources:
        raise HTTPException(404, '未找到媒体处理卡')
    key, snapshot = sources[0]
    failed = await db.get(Task, failed_task_id)
    if not key or not failed or failed.kind != CANVAS_MEDIA_PROCESSING or failed.target_id != key:
        raise HTTPException(409, '视频来源或处理版本已改变')
    outputs = await processing_outputs(db, document, published)
    output = outputs[card_id][0]
    if failed_task_id == output.processing_task_id:
        if output.processing_status != 'failed':
            raise HTTPException(409, '当前处理结果无需重试')
        head = await event_head(db, canvas_id)
        task = await _submit(db, canvas.project_id, key, snapshot, failed_task_id)
        await append_event(db, head, 'processor.updated', payload={'card_id': card_id})
        return output.model_copy(update={'processing_task_id': task.id, 'processing_status': 'processing', 'processing_error': None})
    return output


async def processing_outputs(db, document, published):
    """只展示与当前来源匹配的任务，输出身份与文件及任务版本无关。"""
    sources = list(_sources(document, published))
    jobs = await _jobs(db, [key for _, key, _ in sources if key])
    outputs = {}
    for card, key, _ in sources:
        task = jobs.get(key)
        status, file_id, error = 'waiting', None, None
        if task and task.status == 'succeeded':
            file_id = task.result['file_id']
            try:
                await require_available_file(db, file_id=file_id, expected_type='image', lock=False)
                status = 'ready'
            except HTTPException:
                status, file_id, error = 'failed', None, '提取的图片已不可用'
        elif task and task.status in ('failed', 'cancelled'):
            status, error = 'failed', task.error_message
        elif task:
            status = 'processing'
        outputs[card.id] = [CanvasResolvedOutput(source=OutputIdentity(canvas_id=document.id, card_id=card.id,
            port_id='image', position=0), modality='image', file_id=file_id, available=status == 'ready',
            processing_status=status, processing_error=error, processing_task_id=task.id if task else None)]
    return outputs


async def execute_processing(sessions, task):
    """在事务外解码，文件记录及成功状态在同一事务提交。"""
    snapshot = task.input_snapshot
    async with sessions() as db:
        source = await require_available_file(db, file_id=snapshot['source_file_id'], expected_type='video', lock=False)
        source_key = source.storage_key
    video = await storage.download_file(key=source_key)
    frame, _ = await asyncio.to_thread(extract_boundary_frame, video, 0, None, BOUNDARY_EDGES[snapshot['operation']])
    file_id = task.id
    storage_key = f'files/{file_id}.png'
    await storage.upload_file(key=storage_key, data=BytesIO(frame), content_type='image/png')

    async def publish(db, _row):
        db.add(FileItem(id=file_id, type=FileType.image, name='视频首帧' if snapshot['operation'] == 'processor.first_frame' else '视频尾帧', content_type='image/png',
                        size_bytes=len(frame), tags=[], storage_key=storage_key))
        await db.flush()
        await upsert_file_usage(db, file_id=file_id, project_id=task.project_id, chapter_id=None,
                                usage_kind='generation_upload', source_ref=f"{snapshot['canvas_id']}:processor:{file_id}")

    async with sessions.begin() as db:
        await TaskService(db).finish(task.id, result={'file_id': file_id}, deliver=publish)
