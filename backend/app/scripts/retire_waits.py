"""仅供独占旧开发副本。一次解除已核实的无任务草稿等待、同画布队列、预检和未受理生成。"""
import argparse
import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models.approval import ApprovalRequest
from app.models.canvas_assistant import CanvasAssistantQueuedMessage, CanvasAssistantSession, CanvasAssistantTurn
from app.models.canvas_generation_approval import CanvasGenerationApproval
from app.models.directing import StoryboardDraft
from app.models.generation_canvas import CanvasPreview, CanvasRun, CanvasRunReceipt
from app.scripts.execution_inventory import inventory
from app.scripts.interrupt_execution_queue import require_exclusive
from app.scripts.storyboard_retirement import copy_url
from app.services.task_service import utcnow


async def retire(db, args):
    """仅支持无其他触发关系的单草稿、单画布副本。范围变化时保持停写。"""
    await require_exclusive(db)
    report = await inventory(db)
    if (report['tasks'] or report['labs'] or set(report['drafts']) != {args.draft}
            or set(report['canvases']) != {args.canvas} or set(report['approvals']) != {args.approval}):
        raise ValueError('scope changed: 请复核任务、草稿、画布和审批范围')
    draft = await db.get(StoryboardDraft, args.draft)
    waiting = report['drafts'][args.draft]
    if draft.revision != args.revision or draft.stage != 'configure' or draft.task_ids:
        raise ValueError('请复核分镜修订及已有任务')
    if waiting['block'] or not waiting['release'] or sorted(draft.waiting_authorizations) != waiting['release']:
        raise ValueError('请复核分镜版本、旧等待和交付')
    canvas = report['canvases'][args.canvas]
    session = await db.get(CanvasAssistantSession, args.canvas)
    queue = await db.get(CanvasAssistantQueuedMessage, (args.canvas, args.message))
    if not session or session.pending_request or session.pending_checkpoint:
        raise ValueError('请先核实进行中的助手轮次')
    if (canvas['tenant'] != waiting['tenant'] or canvas['block'] != ['verify_queue:' + args.message]
            or not queue or queue.state != 'queued' or queue.turn_id):
        raise ValueError('请复核助手排队和待处理轮次')
    entry = await db.get(CanvasGenerationApproval, args.approval)
    approval = report['approvals'][args.approval]
    if approval['block'] or approval['release'] != ['approved_unexecuted'] or entry.canvas_id != args.canvas:
        raise ValueError('请复核审批归属和决定')
    if (entry.decision_id or entry.task_id or entry.admission is not None
            or list(await db.scalars(select(ApprovalRequest.id))) != [args.approval]):
        raise ValueError('请复核生成决定及受理')
    for model in (CanvasAssistantTurn, CanvasRun, CanvasRunReceipt):
        if await db.scalar(select(model.canvas_id).limit(1)) is not None:
            raise ValueError('请先核实助手轮次、运行及原受理回执')
    # 停写期间的整批旧预检均失效。保留原决定、草稿选择和队列请求身份。
    for preview in await db.scalars(select(CanvasPreview).where(CanvasPreview.canvas_id == args.canvas)):
        preview.expires_at = utcnow()
    draft.waiting_authorizations = {}
    draft.revision += 1
    queue.state = 'removed'
    entry.state, entry.next_scan_at = 'cancelled', None


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('draft')
    parser.add_argument('revision', type=int)
    parser.add_argument('canvas')
    parser.add_argument('message')
    parser.add_argument('approval')
    args = parser.parse_args()
    engine = create_async_engine(copy_url(), isolation_level='SERIALIZABLE')
    try:
        async with async_sessionmaker(engine).begin() as db:
            await retire(db, args)
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
