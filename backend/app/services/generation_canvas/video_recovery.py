"""升级时为仍在画布、且缺少正式输出的视频模型卡补回历史成果。"""
from sqlalchemy import select

from app.models.generation_canvas import CanvasCurrentOutput, CanvasResultSet, CanvasRunNode
from app.schemas.generation_canvas import CanvasDocument
from app.services.generation_canvas.media_processing import enqueue_processing
from app.services.generation_canvas.settlement import available_video_result
from app.services.generation_canvas.store import CanvasStore


async def restore_video_outputs(db, canvas_id, project_id):
    """与保存及新视频发布使用同一画布锁；仅填空位，重复执行返回零。"""
    canvas = await CanvasStore(db, project_id).get(canvas_id, lock=True)
    document = CanvasDocument.model_validate(canvas.document)
    missing = {card.id for card in document.cards if card.type == 'model.video'}
    missing.difference_update(await db.scalars(select(CanvasCurrentOutput.card_id).where(
        CanvasCurrentOutput.canvas_id == canvas_id)))
    if not missing:
        return 0
    # 每卡同一时刻最多运行一个节点。只排序轻量身份，避免 MySQL 排序大 JSON。
    candidates = await db.execute(select(CanvasRunNode.card_id, CanvasRunNode.result_set_id, CanvasRunNode.id)
        .where(CanvasRunNode.canvas_id == canvas_id,
            CanvasRunNode.card_id.in_(missing), CanvasRunNode.status == 'succeeded', CanvasRunNode.result_set_id.is_not(None))
        .order_by(CanvasRunNode.execution_snapshot['admitted_cursor'].as_integer().desc()))
    restored = 0
    for card_id, result_id, node_id in candidates:
        if card_id not in missing:
            continue
        result = await db.get(CanvasResultSet, result_id)
        if not result or (result.canvas_id, result.card_id, result.node_id) != (canvas_id, card_id, node_id):
            continue
        if await available_video_result(db, result):
            db.add(CanvasCurrentOutput(canvas_id=canvas_id, card_id=card_id, result_set_id=result_id))
            node = await db.get(CanvasRunNode, node_id)
            node.current_output_updated = True
            missing.remove(card_id)
            restored += 1
    if restored:
        await db.flush()
        await enqueue_processing(db, project_id, document)
    return restored
