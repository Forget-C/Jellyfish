"""画布运行边界：固定输入、原子受理、结果归属和提交有序的事件。

锁顺序：既有 Task 行 → event head；受理只创建新 Task，不锁既有 Task。
文档命令先锁 canvas，不能在 head 锁内等待 canvas 行锁。网络 I/O 不在此模块执行。
"""
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.contracts.task import OperationSource
from app.core.tenant_access import request_initiator
from app.models.generation_canvas import (
    CanvasCurrentOutput, CanvasEvent, CanvasEventHead, CanvasPreview, CanvasResultSet,
    CanvasRun, CanvasRunNode, CanvasRunReceipt, CanvasScopeOccupancy, GenerationCanvas,
)
from app.schemas.generation_canvas import (
    CanvasNodeRead, CanvasPrecheck, CanvasPrecheckRequest,
    CanvasRunProduction, CanvasRunRead, CanvasRunAccepted, CanvasRunSubmit, CanvasRuntimeEvent, CanvasSnapshot,
)
from app.services.generation_canvas.execution_basis import CanvasBasis, digest
from app.services.generation_canvas.errors import CanvasDomainError, diagnostic
from app.services.generation_canvas.store import CanvasStore
from app.services.generation_canvas.current_state import CanvasCurrentState
from app.services.task_service import TaskService, utcnow
from app.services.generation_canvas.events import event_head, append_event



def _accepted_at(run: CanvasRun) -> datetime:
    created_at = run.created_at
    return created_at.replace(tzinfo=UTC) if created_at.tzinfo is None else created_at.astimezone(UTC)


def accepted_production(node: CanvasRunNode) -> CanvasRunProduction | None:
    """只投影受理快照中的直接制作关系，不从当前画布或上下游连线推导。"""
    document = (node.execution_snapshot or {}).get('document', {})
    return document_production(document, node.card_id)


def document_production(document: dict, card_id: str) -> CanvasRunProduction | None:
    """从已保存的画布或受理快照解析同一张卡的制作位置，忽略布局和名称。"""
    for shot in document.get('cards', []):
        if shot.get('type') != 'direction.shot':
            continue
        for item in shot.get('productions', []):
            if item['model_card_id'] != card_id:
                continue
            position_id = item.get('position_id')
            arrangement = next((alt for alt in shot.get('alternatives', [])
                                if any(p['position_id'] == position_id for p in alt['production_positions'])), shot)
            purpose = next((position['purpose'] for position in arrangement.get('production_positions', [])
                            if position['position_id'] == position_id), None)
            return CanvasRunProduction(shot_card_id=shot['id'], shot_id=shot.get('shot_id'),
                                       role=item['role'], position_id=position_id, purpose=purpose,
                                       alternative_id=arrangement.get('alternative_id'))
    return None


def _run_read(run: CanvasRun, nodes: Sequence[CanvasRunNode]) -> CanvasRunRead:
    return CanvasRunRead(id=run.id, canvas_id=run.canvas_id, lifecycle=run.lifecycle,
                         production=accepted_production(nodes[0]) if len(nodes) == 1 else None,
                         accepted_at=_accepted_at(run),
                         nodes=[CanvasNodeRead.model_validate(node) for node in nodes])


_CAPABILITY_CHANGES = {
    'text_response': ('当前文本响应能力已变，请重新预检', ['model_id']),
    'media_delivery': ('当前模型的生成交付能力已变，请重新预检', ['model_id']),
    'image_reference': ('当前图片模式的参考能力已变，请重新预检', ['model_id']),
    'image_output': ('当前图片模式的输出规格已变，请重新预检', ['config', 'target_ratio']),
    'video_reference': ('当前视频模式的参考能力已变，请重新预检', ['model_id']),
    'video_output': ('当前视频模式的输出规格已变，请重新预检', ['config', 'ratio']),
    'video_audio': ('当前视频模式的音轨能力已变，请重新预检', ['config', 'audio']),
}


def _require_current_capability(basis: CanvasBasis, previous: dict) -> None:
    """Return the affected capability, preferring an actual blocked field or binding."""
    current = basis.submission_capability_hashes()
    if not current:
        return
    for name, (message, path) in _CAPABILITY_CHANGES.items():
        if current.get(name) == previous.get(name):
            continue
        target = {'card_id': basis.card.id, 'path': path}
        for issue in basis.compiled.diagnostics:
            actual_path = issue.target.get('path') or []
            reference = name.endswith('_reference') and actual_path[:1] in (
                ['input_bindings'], ['design_media_uses'], ['prompt'],
            )
            output = name.endswith('_output') and actual_path[:1] == ['config'] and actual_path[1:] != ['audio']
            if 'run' in issue.blocks and (actual_path == path or reference or output):
                target = issue.target
                break
        raise diagnostic('PREVIEW_STALE', message, {**target, 'capability': name}, status=409, blocks=['run'])


trace_submission = None


class CanvasRuntime:
    """画布受理与观察边界；范围调度沿用真实 Submitter 和 Task 生命周期。"""
    def __init__(self, db: AsyncSession, project_id: str | None):
        self.db, self.project_id = db, project_id or None

    async def _charge_risk(self, canvas_id: str, card_id: str) -> str | None:
        """仅最近一次受理可触发新授权，按事件顺序区分同秒任务。"""
        from sqlalchemy import Integer, cast
        node = CanvasRunNode
        cursor = cast(node.execution_snapshot['admitted_cursor'].as_string(), Integer)
        latest = (await self.db.execute(select(node.stage, node.task_id).where(
            node.canvas_id == canvas_id, node.card_id == card_id).order_by(cursor.desc()).limit(1))).first()
        return latest.task_id if latest and latest.stage == 'tracking_stopped' else None

    async def verify_submission(self, canvas_id, command):
        """预检凭据只记录被采用的文件，原回执重放不依赖存储服务。"""
        from app.services.generation_canvas.planner import verify_media
        await CanvasStore(self.db, self.project_id).ensure_access(canvas_id)
        if await self.db.get(CanvasRunReceipt, (canvas_id, command.request_id)):
            return {}
        preview = await self.db.get(CanvasPreview, command.preview_token)
        if not preview or preview.canvas_id != canvas_id or preview.expires_at <= utcnow():
            return {}
        return await verify_media(self.db, (preview.capability_hashes or {}).get('media_files', {}))

    async def precheck(self, canvas_id: str, command: CanvasPrecheckRequest, *, check_storage=True) -> CanvasPrecheck:
        """预检不占用节点，令牌绑定当前修订和实际使用依据。"""
        canvas = await CanvasStore(self.db, self.project_id).get(canvas_id)
        from app.services.generation_canvas.planner import plan
        prepared = await plan(CanvasCurrentState(self.db, self.project_id), canvas, command, check_storage=check_storage)
        card_id = command.card_id
        risk = await self._charge_risk(canvas_id, card_id)
        token = uuid4().hex if prepared['can_run'] else None
        if token:
            basis = prepared['basis']
            self.db.add(CanvasPreview(token=token, canvas_id=canvas_id, card_id=card_id,
                revision=canvas.revision, basis_hash=basis.submission_inputs_hash(),
                capability_hashes={**basis.submission_capability_hashes(), 'production': basis.production_hash(),
                    'duplicate_charge': risk, 'media_files': {item.file_id: item.modality for item in basis.compiled.media}},
                expires_at=utcnow() + timedelta(minutes=10)))
            await self.db.flush()
        target = prepared['nodes'][card_id]
        return CanvasPrecheck(duplicate_charge_task_id=risk, revision=canvas.revision, card_id=card_id, execution_nodes=list(prepared['nodes']),
            reused_results=prepared['reused'], input=target['compiled'], model=target['basis']['model'],
            diagnostics=prepared['diagnostics'], can_run=prepared['can_run'], preview_token=token)

    async def submit(self, canvas_id: str, command: CanvasRunSubmit, *,
                     operation_source: OperationSource = OperationSource.user, selection_card: str | None = None,
                     text_variant: dict | None = None, verified_media=None) -> dict:
        """同一事务固定单卡输入、创建任务并记录回执。"""
        from app.services.generation_canvas.planner import plan, start_node
        if verified_media is None:
            verified_media = await self.verify_submission(canvas_id, command)
        canvas = await CanvasStore(self.db, self.project_id).get(canvas_id, lock=True)
        request_hash = digest(command.model_dump(exclude={'request_id'}))
        receipt = await self._receipt(canvas_id, command.request_id, request_hash)
        if receipt:
            if selection_card and receipt.get('card_id') != selection_card:
                raise diagnostic('IDEMPOTENCY_CONFLICT', '请求与生成卡不符', {'card_id': selection_card}, status=409)
            return receipt
        preview = await self.db.get(CanvasPreview, command.preview_token)
        if (preview is None or preview.canvas_id != canvas_id or preview.expires_at <= utcnow()
                or (selection_card and preview.card_id != selection_card)
                or (preview.revision != canvas.revision and preview.capability_hashes is None)):
            raise diagnostic('PREVIEW_STALE', '执行预检已过期，请重新预检', {'canvas_id': canvas_id}, status=409, blocks=['run'])
        prepared = await plan(CanvasCurrentState(self.db, self.project_id), canvas, CanvasPrecheckRequest(card_id=preview.card_id), lock_config=True)
        basis = prepared['basis']
        basis_hash = basis.basis_hash if preview.capability_hashes is None else basis.submission_inputs_hash()
        unavailable = next((issue for issue in basis.compiled.diagnostics if issue.code == 'MODEL_UNAVAILABLE'), None)
        if unavailable:
            raise diagnostic('PREVIEW_STALE', '所选模型或供应商不可用，请重新预检',
                             {**unavailable.target, 'capability': 'model_availability'}, status=409, blocks=['run'])
        same_inputs = basis_hash == preview.basis_hash
        if selection_card and basis.card.model_modality not in ('image', 'video'):
            raise diagnostic('INVALID_SELECTION', '集中生成仅支持图片和视频，请在原卡单独执行文本生成',
                             {'card_id': preview.card_id}, blocks=['run'])
        if preview.revision != canvas.revision:
            same_inputs = same_inputs and preview.capability_hashes.get('production') == basis.production_hash()
        if same_inputs and preview.capability_hashes is not None:
            _require_current_capability(basis, preview.capability_hashes)
        if not same_inputs or not prepared['can_run']:
            raise diagnostic('PREVIEW_STALE', '实际输入或有效模型配置已变，请重新预检',
                             {'card_id': preview.card_id}, status=409, blocks=['run'])
        card_id = preview.card_id
        occupancy = await self.db.get(CanvasScopeOccupancy, (canvas_id, card_id))
        if occupancy:
            occupied = await self.db.get(CanvasRunNode, occupancy.node_id)
            raise diagnostic('RUN_SCOPE_BUSY', f'卡片 {card_id} 仍由运行 {occupied.run_id} 占用，请等待真实终态后重新发起',
                {'card_id': card_id, 'run_id': occupied.run_id, 'node_id': occupied.id}, status=409, blocks=['run'])
        # 跨修订的首次确认可复用有效输入。已受理的旧令牌不能换请求号再扣费。
        if preview.revision != canvas.revision and await self.db.scalar(select(CanvasRunReceipt.request_id).where(
                CanvasRunReceipt.canvas_id == canvas_id, CanvasRunReceipt.request_hash == request_hash).limit(1)):
            raise diagnostic('PREVIEW_STALE', '执行预检已使用，请重新预检', {'card_id': card_id}, status=409, blocks=['run'])
        risk = await self._charge_risk(canvas_id, card_id)
        if (command.acknowledge_duplicate_charge_for_task_id != risk
                or (preview.capability_hashes or {}).get('duplicate_charge') != risk
                or (risk and operation_source != OperationSource.user)):
            raise diagnostic('DUPLICATE_CHARGE_RISK', '原请求可能已收费，请重新单卡预检并明确承担重复计费风险',
                             {'card_id': card_id, 'task_id': risk}, status=409, blocks=['run'])
        run = CanvasRun(id=uuid4().hex, canvas_id=canvas_id, revision=canvas.revision)
        self.db.add(run)
        await self.db.flush()
        await self.db.refresh(run, ['created_at'])
        # 创建新 Task，不取得既有 Task 锁；事件头先于文件锁。
        head = await event_head(self.db, canvas_id)
        from app.services.studio.file_usages import upsert_file_usage
        from app.services.studio.files import require_available_file
        known_files = sorted({media.file_id for media in basis.compiled.media})
        for file_id in known_files:
            file = await require_available_file(self.db, file_id=file_id)
            if verified_media.get(file_id) != (file.type, file.storage_key):
                raise diagnostic('PREVIEW_STALE', '引用原件不可用或已更换，请重新预检',
                                 {'card_id': card_id}, status=409, blocks=['run'])
        private = basis.to_snapshot()
        if text_variant and basis.card.model_modality == 'text':
            private['text_variant'] = text_variant
        # 受理顺序独立于时间戳和事件保留期限。
        private['admitted_cursor'] = head.cursor + 1
        node = CanvasRunNode(id=uuid4().hex, run_id=run.id, canvas_id=canvas_id, card_id=card_id,
            status='queued', stage='queued', basis=basis.public_basis, basis_hash=basis.basis_hash,
            execution_snapshot=private)
        if risk:
            node.basis = {**node.basis, 'acknowledge_duplicate_charge_for_task_id': risk}
        self.db.add(node)
        await self.db.flush()
        self.db.add(CanvasScopeOccupancy(canvas_id=canvas_id, card_id=card_id, node_id=node.id))
        for file_id in known_files:
            await upsert_file_usage(self.db, file_id=file_id, project_id=self.project_id,
                chapter_id=None, usage_kind='canvas_run', source_ref=f'{canvas_id}:{node.id}')
        from contextlib import nullcontext
        with trace_submission(node, basis, selection_card) if trace_submission else nullcontext():
            await start_node(self.db, node, basis, operation_source=operation_source)
        await append_event(self.db, head, 'node.updated', node=node, payload={
            'node': CanvasNodeRead.model_validate(node).model_dump(),
            'accepted_at': _accepted_at(run).isoformat().replace('+00:00', 'Z'),
        })
        response = {'request_id': command.request_id, 'canvas_id': canvas_id, 'run_id': run.id,
                    'card_id': card_id, 'task_ids': [node.task_id]}
        production = accepted_production(node)
        if production:
            response['production'] = production.model_dump()
        self.db.add(CanvasRunReceipt(canvas_id=canvas_id, request_id=command.request_id, request_hash=request_hash, response=response))
        await self.db.flush()
        return response

    async def _receipt(self, canvas_id: str, request_id: str, request_hash: str | None) -> dict | None:
        """运行回执与任务在同一事务创建。只认原任务的发起人，不按当前画布所有者推断。"""
        from app.models.task import Task

        receipt = await self.db.get(CanvasRunReceipt, (canvas_id, request_id))
        if not receipt:
            return None
        if 'rejection' in receipt.response:
            if (receipt.request_id == request_id and receipt.request_hash == request_hash
                    and receipt.response['initiator'] == request_initiator(self.db)):
                raise CanvasDomainError(409, detail=receipt.response['rejection'])
            raise diagnostic('IDEMPOTENCY_CONFLICT', '请求身份已用于其他执行',
                             {'canvas_id': canvas_id}, status=409, blocks=['run'])
        task_ids = receipt.response['task_ids']
        tasks = (await self.db.scalars(select(Task).where(Task.id.in_(task_ids)))).all()
        if (receipt.request_id != request_id or not tasks or {task.id for task in tasks} != set(task_ids)
                or any(task.initiator_user_id != request_initiator(self.db) for task in tasks)
                or request_hash is not None and receipt.request_hash != request_hash):
            raise diagnostic('IDEMPOTENCY_CONFLICT', '请求身份已用于其他执行',
                             {'canvas_id': canvas_id}, status=409, blocks=['run'])
        return receipt.response

    async def read_receipt(self, canvas_id: str, request_id: str,
                           command: CanvasRunSubmit | None = None) -> CanvasRunAccepted | None:
        """公开回查同时核实原内容。内部审批已绑定原请求号，无需未过期的预检凭据。"""
        await CanvasStore(self.db, self.project_id).get(canvas_id)
        request_hash = digest(command.model_dump(exclude={'request_id'})) if command else None
        receipt = await self._receipt(canvas_id, request_id, request_hash)
        return CanvasRunAccepted.model_validate(receipt) if receipt else None

    async def read_task_run(self, canvas_id: str, task_id: str) -> CanvasRunRead | None:
        """按同一画布内的任务身份返回关联运行和节点事实。"""
        await CanvasStore(self.db, self.project_id).get(canvas_id)
        row = (await self.db.execute(select(CanvasRun, CanvasRunNode)
            .join(CanvasRunNode, CanvasRunNode.run_id == CanvasRun.id)
            .where(CanvasRun.canvas_id == canvas_id, CanvasRunNode.task_id == task_id)
            .execution_options(populate_existing=True))).one_or_none()
        if row is None:
            return None
        run, node = row
        return _run_read(run, [node])

    async def read_events(self, canvas_id: str, cursor: int | None = None) -> list[CanvasRuntimeEvent]:
        """读取一批已提交事件。无法续接时返回一致快照作为新起点。"""
        head = await event_head(self.db, canvas_id)
        await CanvasStore(self.db, self.project_id).get(canvas_id)
        oldest = await self.db.scalar(select(CanvasEvent.cursor).where(CanvasEvent.canvas_id == canvas_id)
                                      .order_by(CanvasEvent.cursor).limit(1))
        earliest = oldest - 1 if oldest is not None else head.cursor
        if cursor is None or cursor < earliest or cursor > head.cursor:
            snapshot = await self.snapshot(canvas_id)
            return [CanvasRuntimeEvent(cursor=snapshot.cursor, type='snapshot', canvas_id=canvas_id,
                                       payload=snapshot.model_dump())]
        records = await self.db.scalars(select(CanvasEvent.envelope).where(
            CanvasEvent.canvas_id == canvas_id, CanvasEvent.cursor > cursor).order_by(CanvasEvent.cursor).limit(100))
        return [CanvasRuntimeEvent.model_validate(record) for record in records]

    async def cancel(self, canvas_id: str, run_id: str, node_id: str | None = None) -> CanvasRunRead:
        """明确取消范围；先确定性锁住全部既有 Task，再触发任何事件写入。

        接收取消意图不释放占用；TaskService 的真实终态仍是唯一裁决。
        """
        await CanvasStore(self.db, self.project_id).get(canvas_id)
        run = await self.db.scalar(select(CanvasRun).where(CanvasRun.id == run_id, CanvasRun.canvas_id == canvas_id))
        if run is None:
            raise diagnostic('RUN_NOT_FOUND', '运行不存在', {'run_id': run_id}, status=404, blocks=['cancel'])
        nodes = list(await self.db.scalars(select(CanvasRunNode).where(CanvasRunNode.run_id == run_id)))
        targets = [node for node in nodes if node_id is None or node.id == node_id]
        if not targets:
            raise diagnostic('NODE_NOT_FOUND', '运行节点不存在', {'run_id': run_id, 'node_id': node_id}, status=404, blocks=['cancel'])
        # TaskService 核对取消，并按 Task → 事件头的顺序结算。
        for node in targets:
            await TaskService(self.db).request_cancel(node.task_id, reason='画布运行取消')
        await self.db.refresh(run)
        for node in nodes:
            await self.db.refresh(node)
        return _run_read(run, nodes)

    async def snapshot(self, canvas_id: str) -> CanvasSnapshot:
        """先锁事件头再读事实，调用方必须立即提交，不把事务留给 SSE 生命周期。"""
        head = await event_head(self.db, canvas_id)
        await CanvasStore(self.db, self.project_id).get(canvas_id)
        canvas = await self.db.get(GenerationCanvas, canvas_id, populate_existing=True)
        runs = list(await self.db.scalars(select(CanvasRun).where(CanvasRun.canvas_id == canvas_id)))
        nodes = list(await self.db.scalars(select(CanvasRunNode).where(CanvasRunNode.canvas_id == canvas_id).execution_options(populate_existing=True)))
        by_run = {node.run_id: node for node in nodes}
        runs.sort(key=lambda run: by_run[run.id].execution_snapshot['admitted_cursor'])
        production_inputs = {}
        outputs = await CanvasCurrentState(self.db, self.project_id).current_outputs(
            canvas, production_inputs=production_inputs)
        history = [_run_read(run, [by_run[run.id]]) for run in runs]
        await _mark_deleted_outputs(self.db, history)
        return CanvasSnapshot(cursor=head.cursor, runs=history,
            current_outputs=outputs, production_inputs_current=production_inputs)




async def _mark_deleted_outputs(db, runs):
    """仅修饰快照，保持原运行和结果集不变。失权与读取故障均不能证明原件已删除。"""
    from app.models.studio import FileItem
    from app.services.studio.file_access import file_condition

    nodes = [node for run in runs for node in run.nodes]
    ids = {item.file_id for node in nodes for item in node.outputs if item.file_id}
    if not ids:
        return
    rows = await db.execute(select(FileItem.id, FileItem.delete_requested_at, FileItem.deleted_at).where(
        FileItem.id.in_(ids), await file_condition(db),
    ))
    states = {key: "deleted" if deleted else "pending" if pending else None for key, pending, deleted in rows}
    for node in nodes:
        for item in node.outputs:
            if item.file_id and states.get(item.file_id, "unknown"):
                item.available = False
                if state := states.get(item.file_id):
                    node.output_deletions[item.file_id] = state


async def active_canvas_task(db: AsyncSession, canvas_ids: list[str], *, include_checks: bool = True) -> str | None:
    """检查活动生成和媒体任务；删除画布时还需等待独立检查结束。"""
    from sqlalchemy import and_, or_
    from app.models.task import Task
    from app.models.generation_canvas import CanvasCheckReport
    from app.core.contracts.task import TERMINAL_TASK_STATUSES
    if not canvas_ids:
        return None
    nodes = select(CanvasRunNode.id).where(CanvasRunNode.canvas_id.in_(canvas_ids))
    results = select(CanvasResultSet.id).where(CanvasResultSet.canvas_id.in_(canvas_ids))
    targets = [
        and_(Task.target_type == 'canvas_node', Task.target_id.in_(nodes)),
        and_(Task.target_type == 'canvas_result_set', Task.target_id.in_(results)),
        and_(Task.target_type == 'canvas_processor', Task.input_snapshot['canvas_id'].as_string().in_(canvas_ids)),
    ]
    if include_checks:
        reports = select(CanvasCheckReport.id).where(CanvasCheckReport.canvas_id.in_(canvas_ids))
        targets.append(and_(Task.target_type == 'canvas_check_report', Task.target_id.in_(reports)))
    # 只读状态，避免反转 Task→画布锁序。
    return await db.scalar(select(Task.id).where(Task.status.not_in(TERMINAL_TASK_STATUSES), or_(*targets)).limit(1))


async def ensure_project_idle(db: AsyncSession, project_id: str | None,
                              *, checked_ids: Sequence[str] = ()) -> list[str]:
    """Lock and check project canvases not already checked in this transaction."""
    canvases = list(await db.scalars(select(GenerationCanvas).where(
        GenerationCanvas.project_id == project_id, GenerationCanvas.id.not_in(checked_ids),
    ).order_by(GenerationCanvas.id).with_for_update()))
    store = CanvasStore(db, project_id)
    for canvas in canvases:
        await store.require_idle(canvas)
    return [canvas.id for canvas in canvases]


async def _release_project_history(db: AsyncSession, canvas: GenerationCanvas) -> None:
    """仅解除可核实的画布历史。旧项目输出在最后一条画布依据消失前保留独立归属。"""
    from app.models.studio import FileUsage
    from app.models.task import Task, TaskOutput
    from app.services.studio.file_usages import upsert_file_usage
    from app.services.task_service import MEDIA_KINDS

    rows = await db.execute(select(FileUsage, CanvasRunNode.id, TaskOutput.ordinal)
        .join(TaskOutput, TaskOutput.file_id == FileUsage.file_id)
        .join(Task, Task.id == TaskOutput.task_id)
        .join(CanvasRunNode, CanvasRunNode.task_id == Task.id)
        .where(FileUsage.project_id == canvas.project_id, FileUsage.usage_kind == 'canvas_history',
               CanvasRunNode.canvas_id == canvas.id, Task.project_id == canvas.project_id,
               Task.kind.in_(MEDIA_KINDS), Task.target_type == 'canvas_node', Task.target_id == CanvasRunNode.id)
        .order_by(FileUsage.file_id))
    verified = [row for row, node_id, ordinal in rows if row.source_ref == f'{canvas.id}:{node_id}:{ordinal}']
    if not verified:
        return
    originals = {row.file_id for row in verified}
    registered = await db.scalars(select(FileUsage.file_id).where(
        FileUsage.file_id.in_(originals), FileUsage.project_id == canvas.project_id,
        FileUsage.usage_kind == 'generated', FileUsage.source_ref == ''))
    for file_id in sorted(originals.difference(registered)):
        await upsert_file_usage(db, file_id=file_id, project_id=canvas.project_id,
                                chapter_id=None, usage_kind='generated')
    await db.execute(delete(FileUsage).where(FileUsage.id.in_([row.id for row in verified])))


async def delete_runtime(db: AsyncSession, canvas_id: str) -> None:
    """Delete only this canvas runtime after its occupancy guard, retaining unrelated data."""
    from app.models.studio import FileUsage
    canvas = await db.get(GenerationCanvas, canvas_id)
    if canvas is not None:
        kinds = ['canvas_run', 'canvas_history']
        if canvas.project_id:
            await _release_project_history(db, canvas)
            kinds = ['canvas_run']
        await db.execute(delete(FileUsage).where(
            FileUsage.project_id == canvas.project_id, FileUsage.usage_kind.in_(kinds),
            FileUsage.source_ref.like(f'{canvas_id}:%')))
    for model in (CanvasCurrentOutput, CanvasRunReceipt, CanvasPreview, CanvasScopeOccupancy,
                  CanvasResultSet, CanvasRunNode, CanvasRun, CanvasEvent, CanvasEventHead):
        await db.execute(delete(model).where(model.canvas_id == canvas_id))
