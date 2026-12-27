"""独占旧副本先 --plan，核清备份及全部旧触发后，同参数 --approved 清单文件。"""
import argparse
import asyncio
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Chapter, FileItem, FileUsage, Project, Task, TaskEvent, TaskInput, TaskOutput
from app.models.approval import ApprovalDecision, ApprovalRequest, ApprovalSubject
from app.models.canvas_assistant import (
    CanvasAssistantEvent, CanvasAssistantGeneration, CanvasAssistantPreview, CanvasAssistantQueuedMessage,
    CanvasAssistantSession, CanvasAssistantTurn,
)
from app.models.canvas_generation_approval import CanvasGenerationApproval
from app.models.directing import DirectingAction, DirectingBatchItem, DirectingRevision, DivisionVersion, Sequence, StoryboardDraft, Take
from app.models.experiment_sessions import ExperimentMessage, ExperimentSession
from app.models.generation_canvas import CanvasPreview, CanvasRun, CanvasRunNode, CanvasRunReceipt, GenerationCanvas
from app.schemas.canvas_assistant import CanvasAssistantExchange, CanvasAssistantMessage, CanvasAssistantQuestion
from app.scripts.execution_inventory import inventory
from app.scripts.interrupt_execution_queue import pending_queue, require_exclusive
from app.scripts.storyboard_retirement import copy_url
from app.services.chat.admission import command_digest
from app.services.generation_canvas.assistant_events import publish_events, publish_queue_event
from app.services.generation_canvas.assistant_queue import queue_item
from app.services.generation_canvas.store import CanvasStore
from app.services.llm.execution_ledger import has_pending_dispatch
from app.services.task_service import utcnow


SCOPE = (
    Project, Chapter, Task, TaskEvent, TaskInput, TaskOutput, FileItem, FileUsage, ExperimentMessage, ExperimentSession,
    DirectingAction, DirectingBatchItem, Take, DirectingRevision, DivisionVersion, Sequence, StoryboardDraft,
    GenerationCanvas, CanvasPreview, CanvasRun,
    CanvasRunNode, CanvasRunReceipt, ApprovalSubject, ApprovalRequest, ApprovalDecision, CanvasGenerationApproval,
    CanvasAssistantSession, CanvasAssistantQueuedMessage, CanvasAssistantEvent, CanvasAssistantTurn,
    CanvasAssistantGeneration, CanvasAssistantPreview,
)


async def fingerprint(db):
    """绑定整行而非仅编号。预演禁用自动刷新，纳入待写回执，正文和检查点只参与本地摘要。"""
    result = {}
    for model in SCOPE:
        rows = list(await db.scalars(select(model)))
        rows.extend(row for row in db.new if isinstance(row, model))
        digests = []
        for row in rows:
            values = {field.key: getattr(row, field.key) for field in model.__mapper__.column_attrs}
            data = json.dumps(values, sort_keys=True, default=str).encode()
            digests.append(sha256(data).hexdigest())
        result[model.__tablename__] = sorted(digests)
    return result


async def archive_question(db, session, pending_id):
    """只结束核准的静止待答。保留原受理、调用和回答，移除旧图与接续资格，不执行工具。"""
    pending = session.pending_request
    if not pending_id or not pending or session.pending_token or session.pending_until:
        raise ValueError('请先核实进行中的助手轮次')
    command = CanvasAssistantMessage.model_validate(pending['command'])
    if not pending.get('question'):
        raise ValueError('待答依据不明')
    CanvasAssistantQuestion.model_validate(pending['question'])
    progress = dict(pending.get('execution_progress') or {})
    receipt = pending.get('received')
    canvas = await db.get(GenerationCanvas, session.canvas_id)
    identity = dict(tenant_id=canvas.tenant_id, project_id=canvas.project_id,
                    initiator=pending.get('initiator_user_id'),
                    scope=f'canvas:{canvas.id}:{session.conversation_generation}:{pending_id}')
    if progress and any(progress.get(key) != value for key, value in identity.items()):
        raise ValueError('助手待答归属不一致')
    if command.request_id != pending_id or pending.get('delegations') or has_pending_dispatch(progress):
        raise ValueError('请核实待答编号及未决外发')
    if receipt and progress.get('calls', {}).get(receipt['call'], {}).get('status') != 'success':
        raise ValueError('请核实原调用回执')
    accepted = await db.scalar(select(CanvasAssistantEvent).where(
        CanvasAssistantEvent.canvas_id == session.canvas_id, CanvasAssistantEvent.source_id == pending_id,
        CanvasAssistantEvent.kind == 'turn.accepted').order_by(CanvasAssistantEvent.cursor).limit(1))
    if not accepted or accepted.payload.get('_command_digest') != command_digest(command):
        raise ValueError('请核实助手原受理')
    session.sequence += 1
    # 历史账本仅保留查回事实，不携带可关联重试的操作入口。
    if pending.get('execution_budget'):
        progress['elapsed'] = pending['execution_budget']['used_seconds']
    if 'operation_id' in progress:
        progress['retired_operation_id'] = progress.pop('operation_id')
    turn = CanvasAssistantTurn(
        canvas_id=session.canvas_id, request_id=pending_id, sequence=session.sequence, stopped=True,
        text=command.text, model_id=pending['model_id'], reply=(pending.get('progress') or {}).get('reply') or '升级中断',
        context=pending.get('context'), execution_progress=progress or None, question_answers=pending.get('answers'),
        instructions=pending.get('instructions'), canvas_references=pending['command'].get('canvas_references'),
        attachments=[dict(file_id=key, observation='unavailable') for key in command.attachment_file_ids],
        revises=command.revises, repairs=command.repairs, revises_field=pending['command'].get('revises_field'))
    db.add(turn)
    session.pending_request = session.pending_checkpoint = None
    publish_events(db, session, CanvasAssistantExchange.model_validate(turn), 'turn.completed')


async def retire(db, args, report, at):
    """单草稿与单画布的等待和核清的旧队列一起收尾，无关只读历史不参与变更。"""
    # 同库对象批次可保留自己的编辑稿，但不能漏掉另一份等待或未核清的交付。
    drafts = report['drafts']
    if (args.draft not in drafts or any(entry['release'] or entry['block']
                                       for key, entry in drafts.items() if key != args.draft)
            or set(report['canvases']) != {args.canvas}
            or set(report['approvals']) != {args.approval}):
        raise ValueError('scope changed: 请复核任务、草稿、画布和审批范围')
    draft = await db.get(StoryboardDraft, args.draft)
    waiting = drafts[args.draft]
    if draft.revision != args.revision or draft.stage != 'configure' or draft.task_ids:
        raise ValueError('请复核分镜修订及已有任务')
    if waiting['block'] or not waiting['release'] or sorted(draft.waiting_authorizations) != waiting['release']:
        raise ValueError('请复核分镜版本、旧等待和交付')
    canvas = report['canvases'][args.canvas]
    session = await db.get(CanvasAssistantSession, args.canvas)
    queue = await db.get(CanvasAssistantQueuedMessage, (args.canvas, args.message))
    expected = ['verify_queue:' + args.message]
    if args.pending:
        expected.insert(0, 'verify_pending_turn')
    if not session or canvas['tenant'] != waiting['tenant'] or canvas['block'] != expected:
        raise ValueError('请复核会话归属及待答范围')
    if (not queue or queue.state != 'queued' or queue.turn_id or queue.request_id != args.message
            or args.pending == args.message):
        raise ValueError('请复核助手排队和待处理轮次')
    command = CanvasAssistantMessage.model_validate(queue.command)
    if command.request_id != queue.request_id or command_digest(command) != queue.request_digest:
        raise ValueError('助手队列原受理不一致')
    entry = await db.get(CanvasGenerationApproval, args.approval)
    approval = report['approvals'][args.approval]
    if approval['block'] or approval['release'] != ['approved_unexecuted'] or entry.canvas_id != args.canvas:
        raise ValueError('请复核审批归属和决定')
    request = await db.get(ApprovalRequest, args.approval)
    subject = await db.get(ApprovalSubject, request.subject_id)
    snapshot = CanvasStore.command_digest({'basis_hash': entry.basis_hash, 'preview': entry.preview})
    if request.group_ids != [entry.group_id] or request.snapshot_ref != 'canvas-generation:' + snapshot:
        raise ValueError('请复核审批快照')
    if (subject.scope_kind != 'canvas' or subject.scope_id != args.canvas
            or subject.active_request_id != request.id or subject.object_type != 'canvas-generation'):
        raise ValueError('请复核审批对象')
    if (entry.decision_id or entry.task_id or entry.admission is not None
            or list(await db.scalars(select(ApprovalRequest.id))) != [args.approval]):
        raise ValueError('请复核生成决定及受理')
    for model in (CanvasAssistantTurn, CanvasAssistantPreview, CanvasRun, CanvasRunReceipt):
        if await db.scalar(select(model.canvas_id).limit(1)) is not None:
            raise ValueError('请先核实助手轮次、运行及原受理回执')
    rows = list(await db.scalars(select(Task)))
    if (any(item['block'] for group in ('tasks', 'labs', 'files') for item in report[group].values())
            or pending_queue(rows, report) != set(args.tasks)):
        raise ValueError('保持停写，旧队列范围变化或引用未核清')
    if args.pending:
        await archive_question(db, session, args.pending)
    for preview in await db.scalars(select(CanvasPreview).where(CanvasPreview.canvas_id == args.canvas)):
        preview.expires_at = min(at, preview.expires_at)
    draft.waiting_authorizations = {}
    draft.revision += 1
    draft.updated_at = at
    queue.state = 'removed'
    publish_queue_event(db, session, queue_item(queue), 'queue.removed')
    # 计划时间固定为本次停写批次的秒级 UTC 时间，便于提交结果未知时精确核对。
    for event in db.new:
        if isinstance(event, CanvasAssistantEvent):
            event.created_at = at
    entry.state, entry.next_scan_at = 'cancelled', None
    # 同一事务直接结束已核清的队列，绝不调用会释放后继的逐项完成通知。
    for row in rows:
        if row.id in args.tasks:
            row.status = row.stage = 'failed'
            row.error_code, row.error_message = 'upgrade_interrupted', '升级中断'
            row.finished_at = row.updated_at = at
            row.worker_instance_id = row.deadline_at = row.next_poll_at = None


async def verify_closed(db):
    """完整后态仍须无阻断、无旧等待，不能单凭同号任务或某个状态认定处理结束。"""
    report = await inventory(db)
    # 文件只有保护和阻断项，不是可解除的旧触发。归属异常仍由全局阻断处理。
    triggers = report['counts'].keys() - {'files'}
    if report['blocked'] or any(entry['release'] for group in triggers for entry in report[group].values()):
        raise ValueError('清单仍有未处理的旧触发')


async def execute(db, args):
    """在同一停写快照重算清单，写入后强制从数据库重读，任一差异回滚。"""
    await require_exclusive(db)
    approved = json.loads(args.approved.read_text()) if args.approved else None
    scope = {key: value for key, value in vars(args).items() if key not in ('plan', 'approved')}
    scope['version'] = (await db.execute(text('SELECT version_num FROM alembic_version'))).scalar_one()
    scope['database'] = await db.scalar(text('SELECT DATABASE()'))
    before = await fingerprint(db)
    at = utcnow().replace(microsecond=0)
    if args.approved:
        if not isinstance(approved, dict) or approved.keys() != {'scope', 'before', 'after', 'inventory', 'at'}:
            raise ValueError('核准清单不完整')
        if approved['scope'] != scope:
            raise ValueError('清单范围变化')
        if before == approved['after']:
            await verify_closed(db)
            return 'already_retired'
        if before != approved['before']:
            raise ValueError('清单内容变化')
        at = datetime.fromisoformat(approved['at'])
        if at > utcnow():
            raise ValueError('清单时间无效')
    report = await inventory(db)
    await retire(db, args, report, at)
    after = await fingerprint(db)
    plan = dict(scope=scope, at=at.isoformat(), inventory=report, before=before, after=after)
    if args.plan:
        await db.rollback()
        return plan
    if plan != approved:
        raise ValueError('核准清单不一致')
    await db.flush()
    db.expire_all()
    if await fingerprint(db) != after:
        raise ValueError('清单后态不一致')
    await verify_closed(db)
    return 'retired'


async def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('draft')
    parser.add_argument('revision', type=int)
    parser.add_argument('canvas')
    parser.add_argument('message')
    parser.add_argument('approval')
    parser.add_argument('--pending', help='核清待答轮次的原请求编号')
    parser.add_argument('--tasks', nargs='+', default=[], help='同库全部待中断旧章节任务编号')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--plan', action='store_true', help='只输出待核清单，不写入')
    mode.add_argument('--approved', type=Path, help='停写核准的完整清单')
    args = parser.parse_args()
    engine = create_async_engine(copy_url(), isolation_level='SERIALIZABLE')
    try:
        async with async_sessionmaker(engine, autoflush=False).begin() as db:
            result = await execute(db, args)
        print(json.dumps(result, sort_keys=True))
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
