"""持久化画布媒体处理任务，并从当前来源解析固定输出位置。"""
import asyncio
from hashlib import sha256
from io import BytesIO
import json
import subprocess
from tempfile import NamedTemporaryFile

from fastapi import HTTPException
from sqlalchemy import select

from app.services.llm.task_dispatch import DispatchDenied, verify_execution
from app.core.contracts.task import OperationSource
from app.services.studio.file_scope import FREE_CANVAS_MCP, requires_private_file_filter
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


def processing_sources(document, published):
    cards = {card.id: card for card in document.cards}
    incoming = {edge.target_card: edge for edge in document.edges if edge.target_port == 'video'}
    for card in document.cards:
        if not card.type.startswith('processor.'):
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


async def published_videos(db, document):
    rows = await db.scalars(select(CanvasResultSet).join(CanvasCurrentOutput,
        CanvasCurrentOutput.result_set_id == CanvasResultSet.id).where(CanvasCurrentOutput.canvas_id == document.id))
    return {row.card_id: row for row in rows}


async def enqueue_processing(db, project_id, document):
    """调用方在画布保存事务内持锁，按来源版本只入队一次。"""
    if not any(card.type in BOUNDARY_EDGES or card.type == 'processor.audio_track' for card in document.cards):
        return
    pending = [(card, key, snapshot) for card, key, snapshot in processing_sources(document, await published_videos(db, document)) if key and card.type != 'processor.pick_frame']
    existing = await _jobs(db, [key for _, key, _ in pending])
    for _, key, snapshot in pending:
        if key not in existing:
            await _submit(db, project_id, key, snapshot)


async def _submit(db, project_id, key, snapshot, previous=None):
    await require_available_file(db, file_id=snapshot['source_file_id'], expected_type='video')
    return await TaskService(db).submit(kind=CANVAS_MEDIA_PROCESSING, project_id=project_id,
        target_type='canvas_processor', target_id=key, snapshot=snapshot, title=CARD_TITLES[snapshot['operation']], retry_of_task_id=previous,
        operation_source=OperationSource.mcp if db.info.get(FREE_CANVAS_MCP) else OperationSource.user,
        inputs=[('source_video', 0, snapshot['source_file_id'])])


async def retry_processing(store, canvas_id, card_id, failed_task_id):
    """串行核对当前来源及失败尝试，重放可观察当前状态。"""
    from app.services.generation_canvas.events import event_head, append_event
    db = store.db
    canvas = await store.get(canvas_id, lock=True)
    document = CanvasDocument.model_validate(canvas.document)
    published = await published_videos(db, document)
    for card, key, snapshot in processing_sources(document, published):
        if card.id == card_id and card.type != 'processor.pick_frame':
            break
    else:
        raise HTTPException(404, '未找到媒体处理卡')
    failed = await db.get(Task, failed_task_id)
    if not key or not failed or failed.kind != CANVAS_MEDIA_PROCESSING or failed.target_id != key:
        raise HTTPException(409, '视频来源或处理版本已改变')
    jobs = await _jobs(db, [key])
    output = await _automatic_output(db, document.id, card, jobs.get(key))
    if failed_task_id == output.processing_task_id:
        if output.processing_status != 'failed':
            raise HTTPException(409, '当前处理结果无需重试')
        head = await event_head(db, canvas_id)
        task = await _submit(db, canvas.project_id, key, snapshot, failed_task_id)
        await append_event(db, head, 'processor.updated', payload={'card_id': card_id})
        return output.model_copy(update={'processing_task_id': task.id, 'processing_status': 'processing', 'processing_error': None})
    return output


async def processing_outputs(db, document, published, selections=None):
    """只展示与当前来源匹配的任务，输出身份与文件及任务版本无关。"""
    sources = list(processing_sources(document, published))
    jobs = await _jobs(db, [key for card, key, _ in sources if key and card.type != 'processor.pick_frame'])
    outputs = {}
    for card, key, snapshot in sources:
        if card.type == 'processor.pick_frame':
            from app.services.generation_canvas.picked_frames import picked_output
            outputs[card.id] = [await picked_output(db, document.id, card.id, key, snapshot, (selections or {}).get(card.id))]
        else:
            outputs[card.id] = [await _automatic_output(db, document.id, card, jobs.get(key))]
    return outputs


async def _automatic_output(db, canvas_id, card, task):
    """按当前尝试解析自动处理卡的固定输出，成功时核对结果文件仍可用。"""
    port, = card.output_ports
    status, file_id, error = 'waiting', None, None
    if task and task.status == 'succeeded':
        file_id = task.result['file_id']
        try:
            await require_available_file(db, file_id=file_id, expected_type=port, lock=False)
            status = 'ready'
        except HTTPException:
            status, file_id, error = 'failed', None, '提取的媒体文件已不可用'
    elif task and task.status in ('failed', 'cancelled'):
        status, error = 'failed', task.error_message
    elif task:
        status = 'processing'
    return CanvasResolvedOutput(source=OutputIdentity(canvas_id=canvas_id, card_id=card.id, port_id=port, position=0),
        modality=port, file_id=file_id, available=status == 'ready',
        audio_track_count=(task.result or {}).get('audio_track_count') if status == 'ready' else None,
        processing_status=status, processing_error=error, processing_task_id=task.id if task else None)


def _first_audio_track(video):
    """按源文件流顺序选择第一条音轨；空轨数与损坏视频分别处理。"""
    with NamedTemporaryFile(suffix='.video') as source:
        source.write(video)
        source.flush()
        probe = subprocess.run(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-select_streams', 'a',
            '-show_entries', 'stream=index', '-of', 'json', source.name], capture_output=True, timeout=30, check=True)
        count = len(json.loads(probe.stdout)['streams'])
        if not count:
            return b'', 0
        audio = subprocess.run(['ffmpeg', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-i', source.name,
            '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-q:a', '2', '-f', 'mp3', 'pipe:1'],
            capture_output=True, timeout=120, check=True)
    return audio.stdout, count


async def execute_processing(worker, task):
    """解码和上传前后分别核实任务、文件和租户。解码不占用事务。"""
    snapshot = task.input_snapshot

    async def current_source(db):
        if requires_private_file_filter(task):
            db.info[FREE_CANVAS_MCP] = True
        try:
            source = await require_available_file(
                db, file_id=snapshot['source_file_id'], expected_type='video', lock=False)
        except HTTPException as exc:
            raise DispatchDenied() from exc
        return db.access, source.storage_key

    access, source_key = await verify_execution(worker, task, current_source)
    video = await access.storage.download_file(key=source_key)
    file_id = task.id
    result = {'file_id': file_id}
    if snapshot['operation'] == 'processor.audio_track':
        content, count = await asyncio.to_thread(_first_audio_track, video)
        if not count:
            async with access.sessions().begin() as db:
                await TaskService(db).finish(task.id, error_code='source_has_no_audio', error='源视频没有音轨')
            return
        result['audio_track_count'] = count
        media_type, content_type, extension, name = FileType.audio, 'audio/mpeg', 'mp3', '视频音轨'
    else:
        content, _ = await asyncio.to_thread(extract_boundary_frame, video, 0, None, BOUNDARY_EDGES[snapshot['operation']])
        name = '视频首帧' if snapshot['operation'] == 'processor.first_frame' else '视频尾帧'
        media_type, content_type, extension = FileType.image, 'image/png', 'png'
    storage_key = f'files/{file_id}.{extension}'
    access, current_key = await verify_execution(worker, task, current_source)
    if current_key != source_key:
        raise DispatchDenied()
    await access.storage.upload_file(key=storage_key, data=BytesIO(content), content_type=content_type)

    async def publish(db, _row):
        if (await current_source(db))[1] != source_key:
            raise DispatchDenied()
        owner = task.initiator_user_id if task.project_id is None else None
        db.add(FileItem(id=file_id, owner_user_id=owner, type=media_type, name=name, content_type=content_type,
                        size_bytes=len(content), tags=[], storage_key=storage_key))
        await db.flush()
        await upsert_file_usage(db, file_id=file_id, project_id=task.project_id, chapter_id=None,
                                usage_kind='generation_upload', source_ref=f"{snapshot['canvas_id']}:media:{snapshot['card_id']}")

    access = await verify_execution(worker, task)
    async with access.sessions().begin() as db:
        await TaskService(db).finish(task.id, result=result, deliver=publish)
