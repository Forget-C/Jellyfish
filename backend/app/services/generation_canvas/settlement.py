"""Task 事实到画布成果的事务结算；受理不属于此模块。"""
from uuid import uuid4
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.generation_canvas import CanvasRun, CanvasRunNode, CanvasCurrentOutput, CanvasResultSet, GenerationCanvas
from app.schemas.generation_canvas import CanvasDocument, CanvasNodeRead, CanvasResolvedOutput, OutputIdentity
from app.services.generation_canvas.events import TERMINAL, event_head, append_event, lock_event_canvas
from app.services.generation_canvas.node_completion import finish_node
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.generation_canvas.current_state import CanvasCurrentState


async def available_video_result(db, result):
    """成功的单视频结果必须有一个仍可用的视频文件。"""
    from app.services.studio.files import require_available_file
    if len(result.outputs) != 1:
        return False
    video = CanvasResolvedOutput.model_validate(result.outputs[0])
    if video.modality != 'video' or not video.file_id or not video.available:
        return False
    try:
        await require_available_file(db, file_id=video.file_id, expected_type='video')
    except HTTPException:
        return False
    return True


async def sync_task_fact(db: AsyncSession, task, *, delta: str | None = None):
    """Task 已锁定并写事实后调用；覆盖所有真实终态，不能自行提交或发网络请求。"""
    if task.target_type != 'canvas_node':
        return
    denied = task.status == 'failed' and task.error_code == 'task_access_denied'
    # 撤权时只允许更新原任务对应的节点。
    node = await db.get(CanvasRunNode, task.target_id, populate_existing=True)
    if node is None or (denied and node.task_id != task.id):
        return
    if task.kind in ('image_generation', 'video_generation') and task.status == 'succeeded':
        # 与文档保存串行，保证复核依据与发布之间不会插入编辑。
        from app.services.generation_canvas.store import CanvasStore
        await CanvasStore(db, task.project_id).get(node.canvas_id, lock=True)
    else:
        await lock_event_canvas(db, node.canvas_id)
    head = await event_head(db, node.canvas_id)
    if node.status in TERMINAL:
        return
    previous_stage = node.stage
    node.status, node.stage, node.progress = task.status, task.stage, task.progress
    if task.cancel_requested_at is not None and node.status not in TERMINAL:
        node.stage = 'cancelling'
    node.error_code, node.error_message = task.error_code, task.error_message
    if node.stage == 'saving' and (step := (task.execution_progress or {}).get('canvas_output_step')):
        node.error_message = f'远端生成已完成，原成果{step}中断，将继续收取，不会重新生成。'
    elif node.stage == 'submission_unknown':
        node.error_message = f'原请求 {task.id} 受理待核实，可能已收费。继续等待不会重发。'
    elif node.status == 'cancelled' and task.remote_status == 'succeeded':
        # 远端完成与本地取消可同时成立。仅报告最后一次查询事实，不赋予发布权。
        node.error_message = f'原请求 {task.id} 远端生成已完成，本地已停止，未更新当前输出，可能已收费。'
    elif (node.status == 'cancelled' and not task.provider_task_id
          and (previous_stage in ('submission_unknown', 'submission_in_flight') or task.remote_status == 'submission_unknown')):
        node.stage = 'tracking_stopped'
        node.error_message = f'原请求 {task.id} 已停止本地跟踪，远端取消未确认，可能已收费。'
    if delta:
        node.text += delta
    terminal = node.status in TERMINAL
    if terminal:
        # 撤权后不读取任务结果。此前已登记的媒体仍属历史，原件读取另行鉴权。
        if not denied and task.result and isinstance(task.result.get('text'), str):
            node.text = task.result['text']
        if not denied and node.text:
            node.outputs = [CanvasResolvedOutput(source=OutputIdentity(canvas_id=node.canvas_id, card_id=node.card_id,
                port_id='text', position=0), modality='text', text=node.text).model_dump()]
        if task.kind in ('image_generation', 'video_generation'):
            from app.models.task import TaskOutput
            modality = 'image' if task.kind == 'image_generation' else 'video'
            outputs = list(await db.scalars(select(TaskOutput).where(TaskOutput.task_id == task.id).order_by(TaskOutput.ordinal)))
            node.outputs = [CanvasResolvedOutput(source=OutputIdentity(canvas_id=node.canvas_id, card_id=node.card_id,
                port_id=modality, position=item.ordinal), modality=modality, file_id=item.file_id).model_dump() for item in outputs]
        if node.status == 'succeeded':
            result = CanvasResultSet(id=uuid4().hex, canvas_id=node.canvas_id, node_id=node.id, card_id=node.card_id,
                basis=node.basis, basis_hash=node.basis_hash, outputs=node.outputs)
            db.add(result)
            node.result_set_id = result.id
            node.outputs = [{**item, 'result_set_id': result.id} for item in node.outputs]
            result.outputs = node.outputs
            await db.flush()
            canvas = await db.get(GenerationCanvas, node.canvas_id, populate_existing=True)
            current_state = CanvasCurrentState(db, canvas.project_id)
            context = CanvasOutputContext(CanvasDocument.model_validate(canvas.document))
            try:
                basis = await current_state.current_basis(canvas, node.card_id,
                    await current_state.current_outputs(canvas, context=context), context=context)
                from app.services.generation_canvas.runtime import accepted_production, document_production
                # 归属不参与模型输入摘要。仅受理位置仍一致时，允许迟到结果成为正式输出。
                can_publish = (basis.compiled.can_run and basis.basis_hash == node.basis_hash
                               and accepted_production(node) == document_production(canvas.document, node.card_id))
            except HTTPException:
                can_publish = False
            if can_publish and task.kind == 'video_generation':
                can_publish = await available_video_result(db, result)
            if can_publish:
                pointer = await db.get(CanvasCurrentOutput, (node.canvas_id, node.card_id))
                if pointer:
                    pointer.result_set_id = result.id
                else:
                    db.add(CanvasCurrentOutput(canvas_id=node.canvas_id, card_id=node.card_id, result_set_id=result.id))
                node.current_output_updated = True
    await db.flush()
    if terminal and node.current_output_updated and task.kind == 'video_generation':
        from app.services.generation_canvas.media_processing import enqueue_processing
        await enqueue_processing(db, canvas.project_id, context.document)
    payload = {'node': CanvasNodeRead.model_validate(node).model_dump()}
    if terminal and node.current_output_updated:
        # Publication also changes downstream validity; the shared stream must
        # carry that authoritative view without executing those downstream cards.
        payload['current_outputs'] = {key: [item.model_dump() for item in values]
            for key, values in (await current_state.current_outputs(canvas)).items()}
    if delta:
        payload.update(delta=delta, position=0)
    if terminal:
        await finish_node(db, node, head, payload=payload)
        run = await db.get(CanvasRun, node.run_id)
        run.lifecycle = 'finished'
        await append_event(db, head, 'run.finished', run_id=run.id, payload={'run_id': run.id})
    else:
        await append_event(db, head, 'text.delta' if delta else 'node.updated', node=node, payload=payload)

