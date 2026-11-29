"""持久化画布媒体处理任务，并从当前来源解析固定输出位置。"""
import asyncio
from hashlib import sha256
from io import BytesIO
import json

from fastapi import HTTPException
from sqlalchemy import select

from app.core import storage
from app.models.studio import FileItem
from app.models.task import Task
from app.models.types import FileType
from app.schemas.generation_canvas import CanvasResolvedOutput, OutputIdentity
from app.services.directing.media import extract_boundary_frame
from app.services.studio.file_usages import upsert_file_usage
from app.services.studio.files import require_available_file
from app.services.task_service import CANVAS_MEDIA_PROCESSING, TaskService


def _sources(document):
    cards = {card.id: card for card in document.cards}
    incoming = {edge.target_card: cards[edge.source_card] for edge in document.edges if edge.target_port == 'video'}
    for card in document.cards:
        if card.type != 'processor.last_frame':
            continue
        source = incoming.get(card.id)
        if not source or not source.file_id or source.uploading:
            yield card, None, None
            continue
        snapshot = {'canvas_id': document.id, 'card_id': card.id, 'operation': card.type,
                    'source_card_id': source.id, 'source_file_id': source.file_id}
        key = sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest()[:32]
        yield card, key, snapshot


async def _jobs(db, keys):
    if not keys:
        return {}
    rows = await db.scalars(select(Task).where(Task.kind == CANVAS_MEDIA_PROCESSING, Task.target_id.in_(keys))
                            .order_by(Task.created_at))
    return {row.target_id: row for row in rows}


async def enqueue_processing(db, project_id, document):
    """调用方在画布保存事务内持锁，按来源版本只入队一次。"""
    pending = [(card, key, snapshot) for card, key, snapshot in _sources(document) if key]
    existing = await _jobs(db, [key for _, key, _ in pending])
    for _, key, snapshot in pending:
        if key not in existing:
            await TaskService(db).submit(kind=CANVAS_MEDIA_PROCESSING, project_id=project_id,
                target_type='canvas_processor', target_id=key, snapshot=snapshot, title='提取尾帧',
                inputs=[('source_video', 0, snapshot['source_file_id'])])


async def processing_outputs(db, document):
    """只展示与当前来源匹配的任务，输出身份与文件及任务版本无关。"""
    sources = list(_sources(document))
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
            processing_status=status, processing_error=error)]
    return outputs


async def execute_processing(sessions, task):
    """在事务外解码，文件记录及成功状态在同一事务提交。"""
    snapshot = task.input_snapshot
    async with sessions() as db:
        source = await require_available_file(db, file_id=snapshot['source_file_id'], expected_type='video', lock=False)
        source_key = source.storage_key
    video = await storage.download_file(key=source_key)
    frame, _ = await asyncio.to_thread(extract_boundary_frame, video, 0, None, 'end')
    file_id = task.target_id
    storage_key = f'files/{file_id}.png'
    await storage.upload_file(key=storage_key, data=BytesIO(frame), content_type='image/png')

    async def publish(db, _row):
        db.add(FileItem(id=file_id, type=FileType.image, name='视频尾帧', content_type='image/png',
                        size_bytes=len(frame), tags=[], storage_key=storage_key))
        await db.flush()
        await upsert_file_usage(db, file_id=file_id, project_id=task.project_id, chapter_id=None,
                                usage_kind='generation_upload', source_ref=f"{snapshot['canvas_id']}:processor:{file_id}")

    async with sessions.begin() as db:
        await TaskService(db).finish(task.id, result={'file_id': file_id}, deliver=publish)
