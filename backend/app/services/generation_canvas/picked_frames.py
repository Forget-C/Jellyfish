"""手动选帧只在明确确认后更新固定图片，视频版本变化由展示层提示。"""
import asyncio
from hashlib import sha256
from io import BytesIO
import logging
import subprocess
from uuid import uuid4

from fastapi import HTTPException

from app.core.contracts.storage import StorageFailure
from app.models.studio import FileItem
from app.models.types import FileType
from app.schemas.generation_canvas import CanvasDocument, CanvasFrameSelection, CanvasResolvedOutput, OutputIdentity
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.events import append_event, event_head
from app.services.generation_canvas.media_processing import processing_sources, published_videos
from app.services.generation_canvas.video_frames import frame_at_position
from app.services.studio.file_usages import upsert_file_usage
from app.services.studio.files import require_available_file


async def picked_output(db, canvas_id, card_id, source_version, source, selection):
    """选定的图片脱离活动视频；运行与预检仅使用已确认的文件。"""
    source_file_id = source['source_file_id'] if source else None
    if source_file_id:
        try:
            await require_available_file(db, file_id=source_file_id, expected_type='video', lock=False)
        except HTTPException:
            source_file_id, source_version = None, None
    view = CanvasFrameSelection(source_file_id=source_file_id, source_version=source_version)
    file_id, error = None, None
    status = 'awaiting_selection' if source_file_id else 'waiting'
    if selection:
        view.selection_id, view.at_ms = selection['file_id'], selection['at_ms']
        view.source_changed = source_version is not None and source_version != selection['source_version']
        try:
            await require_available_file(db, file_id=selection['file_id'], expected_type='image', lock=False)
            file_id, status = selection['file_id'], 'ready'
        except HTTPException:
            error, status = '已选图片不可用，请重新选帧', 'failed'
    return CanvasResolvedOutput(source=OutputIdentity(canvas_id=canvas_id, card_id=card_id, port_id='image', position=0),
        modality='image', file_id=file_id, available=bool(file_id), processing_status=status,
        processing_error=error, frame_selection=view)


async def _current(store, canvas_id, card_id, *, lock=False):
    canvas = await store.get(canvas_id, lock=lock)
    document = CanvasDocument.model_validate(canvas.document)
    for card, key, source in processing_sources(document, await published_videos(store.db, document)):
        if card.id == card_id and card.type == 'processor.pick_frame':
            output = await picked_output(store.db, canvas_id, card_id, key, source, (canvas.frame_selections or {}).get(card_id))
            return canvas, output
    raise HTTPException(404, '未找到选帧卡')


def _matches(output, command, file_id):
    view = output.frame_selection
    if view.selection_id == file_id and output.available:
        return True
    if command.expected_selection_id != view.selection_id or command.source_version != view.source_version:
        raise diagnostic('FRAME_SELECTION_CHANGED', '视频来源或选帧已变化，请重新选择画面',
                         {'card_id': output.source.card_id}, status=409)
    return False


async def confirm_frame(store, canvas_id, card_id, command):
    """解码在事务外执行；持锁重查来源和原选择，旧播放器不能覆盖新选择。"""
    target = {'card_id': card_id}
    db = store.db
    file_id = sha256(f'{canvas_id}:{card_id}:{command.model_dump_json()}'.encode()).hexdigest()[:32]
    _, before = await _current(store, canvas_id, card_id)
    if _matches(before, command, file_id):
        return before
    source = await require_available_file(db, file_id=before.frame_selection.source_file_id, expected_type='video', lock=False)
    source_key = source.storage_key
    await db.rollback()
    media_key = f'files/{uuid4().hex}.png'
    try:
        video = await db.access.storage.download_file(key=source_key)
        frame = await asyncio.to_thread(frame_at_position, video, command.at_ms)
        await db.access.storage.upload_file(key=media_key, data=BytesIO(frame), content_type='image/png')
    except ValueError as exc:
        raise diagnostic('FRAME_EXTRACTION_FAILED', str(exc), target) from exc
    except (StorageFailure, OSError, subprocess.SubprocessError) as exc:
        raise diagnostic('FRAME_EXTRACTION_FAILED', '无法读取视频或提取所选画面', target) from exc

    published = False
    try:
        canvas, current = await _current(store, canvas_id, card_id, lock=True)
        if _matches(current, command, file_id):
            return current
        head = await event_head(db, canvas_id)
        db.add(FileItem(id=file_id, owner_user_id=db.access.principal.user.user_id if canvas.project_id is None else None,
                        type=FileType.image, name=f'选帧-{command.at_ms}ms', content_type='image/png',
                        size_bytes=len(frame), tags=[], storage_key=media_key))
        await db.flush()
        await upsert_file_usage(db, file_id=file_id, project_id=canvas.project_id, chapter_id=None,
                                usage_kind='generation_upload', source_ref=f'{canvas_id}:media:{card_id}')
        canvas.frame_selections = {**(canvas.frame_selections or {}), card_id: {
            'file_id': file_id, 'source_version': command.source_version, 'at_ms': command.at_ms}}
        await append_event(db, head, 'processor.updated', payload=target)
        published = True
        return current.model_copy(update={'file_id': file_id, 'available': True, 'processing_error': None,
            'processing_status': 'ready', 'frame_selection': current.frame_selection.model_copy(update={
                'selection_id': file_id, 'at_ms': command.at_ms, 'source_changed': False})})
    finally:
        if not published:
            await db.rollback()
            try:
                await db.access.storage.delete_file(key=media_key)
            except (OSError, StorageFailure):
                logging.getLogger(__name__).warning("选帧临时文件清理失败 %s", media_key, exc_info=True)
