"""任务生命周期的唯一写入口，所有调用方只报告事实或请求操作。

每次调用在调用方的短事务内完成，调用方负责提交/回滚；网络 I/O 必须在事务外。
终态、取消竞争、输出登记及领域交付在这里统一受 Task 行锁保护。
"""

from collections.abc import Awaitable, Callable, Sequence
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from time import time_ns
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import LargeBinary, case, cast, delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer
from sqlalchemy.orm.attributes import flag_modified

from app.core.integrations.media_provider import ProviderDataError
from app.core.permissions import Action, PermissionResource, PermissionUnavailable
from app.core.tenant_access import TenantAsyncSession, request_initiator
from app.core.contracts.task import OperationSource
from app.core.contracts.task_presentation import default_task_presentation
from app.core.contracts.directing.storyboard_interaction import StoryboardAnswer
from app.core.contracts.task import TASK_MEDIA_OUTPUT_EVENT, TASK_TEXT_DELTA_EVENT, TASK_TRACKING_INTERRUPTED, TERMINAL_TASK_STATUSES, TaskExecutionMode, TaskStatus
from app.core.contracts.provider_media import RemoteCancellation
from app.core.contracts.text_generation import TEXT_CHAT_PUBLIC_FIELD
from app.models.generation_canvas import GenerationCanvas
from app.models.studio import Chapter, FileItem, Project
from app.core.contracts.source_analysis import SourceDecision
from app.schemas.task import TaskCreatedRead
from app.models.task import Task, TaskEvent, TaskInput, TaskOutput
from app.services.directing import task_budget
from app.services.chapters.editor_usage import APPEARANCE_TEXT_TARGETS, EDITOR_OPERATIONS, METERED_OPERATIONS, active_editor_usage
from app.services.directing.task_budget import ChapterBudget
from app.schemas.interaction import ChatToolCall
from app.services.llm.execution_ledger import has_pending_dispatch, model_layers, operation_owner, receipt_digest, settle_request
from app.services.llm.model_capabilities import require_storyboard_tools
from app.services.llm.task_execution import chapter_retry_basis
from app.schemas.storyboard_interaction import StoryboardDialogueMessage

from app.services.one_shot_agents import ONE_SHOT_AGENTS
from app.services.chapters.simplification import freeze_editor
from app.services.chapters.source_reviews import guard_storyboard, plan_review, reserve_review, save_review
from app.services.chapters.source_execution import (
    source_admission, chapter_entry, duplicate_call, finish_source, freeze_preparation, freeze_source, storyboard_entry, note_entry, preparation_key, preparation_limits, reserve_source, settle_late_source, settle_source, source_tool_decision,
    attach_predecessor, consistent_source_usage, track_source, transfer_exploration,
)
from app.services.chat.lab_activity import analysis_activity, split_operation, start_analysis
from app.services.chat.tool_calls import close_unconfirmed_calls

WAITING_EXTRACTIONS = 'waiting_extractions'
WAITING_CLUES = 'waiting_chapter_clues'
BATCH_PAUSED = 'batch_paused'
WAITING_PLAN_STORYBOARD = "waiting_plan_storyboard"
WAITING_TASK_STAGES = (WAITING_PLAN_STORYBOARD, WAITING_EXTRACTIONS, WAITING_CLUES, BATCH_PAUSED)
AWAITING_SOURCE = 'awaiting_source_answer'
AWAITING_STORYBOARD_ANSWER = 'awaiting_storyboard_answer'
CANVAS_MEDIA_PROCESSING = 'canvas_media_processing'
AUTO_CHECK_DISPATCH = 'canvas_auto_check'
SUBMISSION_IN_FLIGHT = 'submission_in_flight'
SUBMISSION_UNKNOWN = 'submission_unknown'
RECOVERING_SIMPLIFICATION = "recovering_simplification"
REMOTE_CANCEL_SENT = {"cancel_sending", "cancel_accepted"}
TASK_KINDS = frozenset({
    "text_chat", "canvas_check", CANVAS_MEDIA_PROCESSING, "image_generation", "video_generation",
    "directing_storyboard", "directing_design", "directing_review", "directing_review_revision",
}) | frozenset(key for key, _version in ONE_SHOT_AGENTS)
MEDIA_KINDS = frozenset({"image_generation", "video_generation"})
Delivery = Callable[[AsyncSession, Task], Awaitable[None]]


def utcnow() -> datetime:
    """使用无时区 UTC 值，统一 MySQL 与 SQLite 的时间比较语义。"""
    return datetime.now(UTC).replace(tzinfo=None)


trace_media_output: Callable[[Task, list[TaskOutput]], None] | None = None
trace_cancel: Callable[[Task], None] | None = None
trace_decision: Callable[[Task, str, bool, bool], None] | None = None
trace_receipt: Callable[[Task, bool], None] | None = None


def _save_receipt(task, plan_id, receipt):
    """新执行路径只写执行进展，其他业务仍沿用原投影。"""
    values = {"usage_plan": plan_id, "receipt": receipt}
    if task.execution_progress is not None:
        task.execution_progress = {**task.execution_progress, **values}
    else:
        task.storyboard_interaction = {**(task.storyboard_interaction or {}), **values}


def save_usage(task, budget=None):
    """任务持锁时用本次累计覆盖回执，恢复后不重复累加。"""
    budget = budget or task_budget.active_budget.get()
    if budget and budget.task_id == task.id and budget.usage.get('stages'):
        state = task.execution_state or {}
        elapsed = budget.used_seconds - state.get('previous_task_seconds', 0)
        task.execution_state = {**state, 'budget_usage': budget.usage}
        _save_receipt(task, budget.plan_id, {
            'provider': budget.provider, 'model': budget.model, 'elapsed_ms': round(elapsed * 1000),
            'stages': budget.usage['stages'],
        })


def usage_projection():
    """单项查询和方案汇总取同一来源。历史任务只读原回执，不补造执行进展。"""
    return case(
        (Task.execution_progress['usage_plan'].as_string().is_not(None), Task.execution_progress['receipt']),
        else_=Task.storyboard_interaction['receipt'],
    )


async def plan_usage(db, task_id):
    """按当前可见的各任务回执汇总方案用量，不作为后续申请的余额。"""
    plan_id = func.coalesce(Task.execution_progress['usage_plan'].as_string(),
                            Task.storyboard_interaction['usage_plan'].as_string()).label('plan')
    scope = select(Task.tenant_id, Task.project_id, plan_id).where(Task.id == task_id).subquery()
    # 原任务的阶段回执冻结。对象任务迟到的可信分项只参与方案累计，每个调用号最多一份。
    calls = case((Task.execution_progress['objects_basis'].as_string().is_not(None),
                  Task.execution_progress['calls']))
    receipts = await db.execute(select(usage_projection(), calls).where(
        Task.tenant_id == scope.c.tenant_id, Task.project_id.is_not_distinct_from(scope.c.project_id),
        plan_id == scope.c.plan))
    totals = {}
    for receipt, records in receipts:
        totals['elapsed_ms'] = totals.get('elapsed_ms', 0) + receipt['elapsed_ms']
        for stage in receipt['stages'].values():
            for key, value in stage.items():
                if key != 'elapsed_ms' and value is not None:
                    totals[key] = totals.get(key, 0) + value
        for record in (records or {}).values():
            if record['status'] != 'late':
                continue
            settled = record['settled']
            for side in ('input', 'output'):
                key = side + '_tokens'
                totals[key] = totals.get(key, 0) + settled.get(side, 0)
            if 'input' in settled and 'output' in settled:
                totals['unavailable'] -= 1
    return totals


def analysis_authorization_ended(task):
    decisions = (task.execution_state or {}).get('source_decisions', [])
    return (task.status == TaskStatus.cancelled or task.error_code in ('source_rejected', 'source_revoked')
            or any(d['action'] in ('stop', 'reject', 'revoke') for d in decisions))


def retryable_analysis(task, snapshot):
    """正式局部采用也会成功结束，但业务目标尚未完成。"""
    if analysis_authorization_ended(task) or task.error_code == 'source_invalidated':
        return False
    return task.status == TaskStatus.failed or (
        task.status == TaskStatus.succeeded and snapshot.get('partial_basis_version')
        and snapshot['partial_basis_version'] == (task.execution_state or {}).get('partial_basis_version')
    )


async def require_task_access(
    db: AsyncSession, project_id: str | None, *, task_id: str | None = None, action: Action = "execute",
) -> None:
    """真实目标由受理服务核实。项目内操作和原回执分别按执行与读取判断。"""
    if not isinstance(db, TenantAsyncSession):
        raise PermissionUnavailable
    if task_id is not None:
        from app.services.studio.asset_task_access import verified_task_project
        project_id = await verified_task_project(db, task_id, project_id, action)
    if project_id is None:
        return
    access = db.access
    if access.policy is None:
        raise PermissionUnavailable
    project = (await db.execute(select(Project.id, Project.tenant_id).where(Project.id == project_id))).one_or_none()
    if project is None or project.id != project_id:
        raise HTTPException(404, "Project not found")
    resource = PermissionResource(
        kind="task" if task_id else "project", tenant_id=project.tenant_id,
        project_id=project.id, resource_id=task_id or project.id,
    )
    if not await access.policy.allows(access.principal, action, resource):
        if action == "read":
            raise HTTPException(404, "Task not found")
        raise HTTPException(403, "无权执行此任务")


def require_task_initiator(db: AsyncSession, task: Task) -> None:
    """私有请求查回不能返回同租户另一位发起人的操作回执。"""
    if task.target_removed or task.initiator_user_id != request_initiator(db):
        raise HTTPException(409, detail="task_request_conflict")


def recoverable_editor(task):
    """精简保留原有未知回执处理，其余单答复只恢复已经结算的完整响应。"""
    return task.kind == "script_simplify" or (
        task.kind in EDITOR_OPERATIONS and bool((task.execution_progress or {}).get("received"))
    )


class TaskService:
    """统一管理创建、领取、远端观察、取消、结果与终态。"""

    def __init__(self, db: AsyncSession) -> None:
        """绑定一个事务会话；实例不跨并发请求共享。"""
        self.db = db

    def interrupt_legacy_queue(self, rows, approved, at):
        """独占维护事务已核实全批范围。只追加公开终态，不触发正常完成时的后继唤醒。"""
        from app.services.task_events import append_task_status

        targets = [row for row in rows if row.id in approved]
        if len(targets) != len(approved) or any(row.status not in ('queued', 'running') for row in targets):
            raise ValueError('保持停写，旧队列已变化')
        for row in targets:
            row.status = row.stage = 'failed'
            row.error_code, row.error_message = 'upgrade_interrupted', '升级中断'
            row.finished_at = row.updated_at = at
            row.worker_instance_id = row.deadline_at = row.next_poll_at = None
            append_task_status(self.db, row)

    async def wake_plan_storyboard(self, task, inputs, revision):
        """调用方持有方案及等待任务行锁，前场齐备后只解锁原任务。"""
        if task.kind != 'shooting_direction' or task.status != TaskStatus.queued or task.stage != WAITING_PLAN_STORYBOARD:
            return
        if task.deadline_at <= utcnow() or not attach_predecessor(task, inputs, revision):
            await self.finish(task.id, error_code='plan_wait_invalid', error='等待授权已失效，请核对当前方案后重新授权')
            return
        task.stage = 'queued'
        self._publish_status(task)

    async def retire_targets(self, condition):
        """调用方已锁定目标。保留任务原始归属、状态、实收和最后业务更新时间。"""
        if not isinstance(self.db, TenantAsyncSession):
            raise PermissionUnavailable
        await self.db.execute(
            update(Task).where(condition, Task.target_removed.is_(False))
            .values(target_removed=True, updated_at=Task.updated_at)
            .execution_options(synchronize_session=False)
        )

    async def submit(
        self, *, kind: str, snapshot: dict, title: str = "", target_type: str | None = None,
        target_id: str | None = None, project_id: str | None = None,
        expected_target_version: int | None = None, provider_id: str | None = None,
        execution_mode: str = TaskExecutionMode.direct, retry_of_task_id: str | None = None,
        inputs: Sequence[tuple[str, int, str]] = (), queue_timeout_seconds: int = 86400,
        public_text_field: str | None = None, operation_source: OperationSource = OperationSource.user,
    ) -> Task:
        """在提交业务事务中冻结一份输入，并登记受删除保护的参考文件。"""
        if kind not in TASK_KINDS:
            raise ValueError(f"unsupported task kind: {kind}")
        await require_task_access(self.db, project_id)
        previous = None
        if parent := retry_of_task_id or snapshot.get("source_revision_from"):
            original = await self.db.get(Task, parent)
            if original is None:
                raise ValueError("retry source task not found")
            require_task_initiator(self.db, original)
            # 首次补做是新目标。关联重试沿用分镜、制作、提示词或审查的累计，明确整场重做另启操作。
            linked_storyboard = (kind == 'directing_storyboard' and 'storyboard_request' in snapshot
                                 and not snapshot['storyboard_request'].get('regenerate'))
            review = snapshot.get('review_retry_from') or kind == 'directing_storyboard_check'
            if retry_of_task_id and target_type == 'directing_sequence' and (
                    snapshot.get('production_plan_source') or review or linked_storyboard):
                previous = original
            if original.project_id != project_id:
                raise HTTPException(409, "task_request_conflict")
        if target_type in {'shooting_direction', 'chapter_analysis', 'chapter_draft_analysis', 'storyboard_division', 'storyboard_notes', 'storyboard_note_extraction', 'storyboard_clues', 'storyboard_objects',
                            'storyboard_organization', 'storyboard_draft'}:
            if parent:
                previous = original
                if kind == "chapter_analysis":
                    try:
                        source_admission(previous, self.db.access.principal)
                    except ProviderDataError as error:
                        raise HTTPException(409, "task_retry_basis_unavailable") from error
                if previous and (previous.error_code == 'chapter_model_changed' or (previous.result or {}).get('model_changed')
                                 or (kind == 'chapter_analysis' and previous.input_snapshot['model_execution_basis']
                                     != snapshot['model_execution_basis'])):
                    basis = await chapter_retry_basis(self.db, previous)
                    provider_id = basis['provider_id']
                    snapshot = {**snapshot, 'model_execution_basis': basis}
                    if target_type == 'storyboard_draft':
                        snapshot.update({key: basis[key] for key in ('model_id', 'model_name', 'provider_key')})
            await require_storyboard_tools(self.db, snapshot['model_execution_basis']['model_id'])
        mode = TaskExecutionMode(execution_mode)
        if mode is TaskExecutionMode.remote and kind not in MEDIA_KINDS:
            raise ValueError("only media tasks support remote execution")
        positions = {(role, ordinal) for role, ordinal, _ in inputs}
        if len(positions) != len(inputs) or any(not role or ordinal < 0 for role, ordinal, _ in inputs):
            raise ValueError("task input positions must be unique and non-negative")
        file_ids = sorted({file_id for _, _, file_id in inputs})
        for file_id in file_ids:
            file = await self.db.get(FileItem, file_id, with_for_update=True, populate_existing=True)
            if file is None or file.delete_requested_at is not None or file.deleted_at is not None:
                raise ValueError(f"input file is unavailable: {file_id}")
        frozen_snapshot = deepcopy(snapshot)
        if "task_result_presentation" not in frozen_snapshot:
            presentation = default_task_presentation(kind)
            if presentation is not None:
                frozen_snapshot["task_result_presentation"] = presentation.model_dump(mode="json")
        stage = WAITING_EXTRACTIONS if snapshot.get('await_extractions') else 'queued'
        if snapshot.get('await_clues'):
            stage = WAITING_CLUES
        if kind == "shooting_direction" and snapshot.get("task_public_metadata", {}).get("wait_for_scene"):
            stage = WAITING_PLAN_STORYBOARD
        row = Task(
            initiator_user_id=request_initiator(self.db), operation_source=OperationSource(operation_source).value,
            id=uuid4().hex, kind=kind, title=title[:255], target_type=target_type, target_id=target_id,
            project_id=project_id, expected_target_version=expected_target_version,
            provider_id=provider_id, execution_mode=mode, input_snapshot=frozen_snapshot,
            public_text_field=public_text_field,
            status=TaskStatus.queued, stage=stage, progress=0,
            deadline_at=utcnow() + timedelta(seconds=queue_timeout_seconds),
            retry_of_task_id=retry_of_task_id,
        )
        if (kind in METERED_OPERATIONS and "agent_output_version" in snapshot) or target_type in APPEARANCE_TEXT_TARGETS:
            freeze_editor(row, self.db.access.principal)
        prior = previous.input_snapshot if previous else {}
        key = preparation_limits(row)
        if key:
            requests, seconds = task_budget.LIMITS[kind]
            if key == 'direction_limits':
                if target_type != 'shooting_direction':
                    raise HTTPException(422, '专业任务目标无效')
                requests = task_budget.direction_request_limit(frozen_snapshot['agent_input'])
            accepted = prior.get(key, {})
            if key == 'organization_limits':
                if previous:
                    accepted = dict(accepted, requests=accepted['requests'] + snapshot.get('organization_increment', 0))
                else:
                    accepted = {'requests': snapshot.get('agent_request', {}).get('request_limit', requests)}
            frozen_snapshot[key] = dict(requests=min(requests, accepted.get('requests', requests)),
                                                      seconds=min(seconds, accepted.get('seconds', seconds)))
            if preparation_key(row):
                freeze_preparation(row, self.db.access.principal, prior)
        if kind == 'chapter_analysis':
            if not chapter_entry(row):
                raise HTTPException(422, '章节分析目标或范围无效')
            limits = task_budget.source_limits(facts_only=frozen_snapshot['agent_input'].get('facts_only', False))
            if previous:
                # 切换专项保留原操作的约束，同时遵守当前范围的硬上限。
                for layer, resources in limits.items():
                    for key, value in resources.items():
                        resources[key] = min(value, prior['source_limits'][layer][key])
            root = prior.get('operation_root', row.id)
            if batch := frozen_snapshot.get('chapter_batch'):
                root = batch.get('root_id') or root
                limits = batch['questions'][0]['scope']['limits']
            frozen_snapshot.update(source_limits=limits, operation_root=root)
            freeze_source(row, self.db.access.principal)
        # A new task must never inherit the trace of a copied retry snapshot.
        frozen_snapshot.pop("_traceparent", None)
        if trace_receipt:
            trace_receipt(row, False)
        carry_usage = previous and (previous.error_code == 'chapter_request_unknown' or
                                    target_type in ('storyboard_organization', 'storyboard_division') or frozen_snapshot.get('operation_root') or
                                    (previous.execution_state or {}).get('analysis'))
        if carry_usage and ChapterBudget.applies(row):
            # 只有显式追加才获得新额度。重试沿用累计用量，阶段回执仍按任务分列。
            state = previous.execution_state or {}
            usage = {k: v for k, v in state.get('budget_usage', {}).items() if k != 'stages'}
            if target_type == 'storyboard_division' or storyboard_entry(row):
                # 关联任务沿用已耗及请求次数。未决输出仍占原任务和操作，
                # 不能再占用新任务的输出窗口，也不能由新任务结算。
                for field in ('pending_requests', 'pending_input', 'pending_output'):
                    usage.pop(field, None)
            if snapshot.get('source_revision_from'):
                # 旧稿的查证位置和送达记录只能在原任务查回，操作累计仍沿用。
                for field in ('delivery', 'reading', 'search_results', 'search_ranges'):
                    usage.pop(field, None)
            # 请求中断时最后一个检查点早于实际停止，终态回执还包括等待本次响应的时间。
            receipt = (previous.execution_progress or state).get('receipt', {}) if kind == 'directing_divide' or note_entry(row) else state.get('receipt', {})
            measured = state.get('previous_task_seconds', 0) + receipt.get('elapsed_ms', 0) / 1000
            used = max(state.get('used_seconds', 0), measured)
            saved = state.get('organization') if previous.error_code == 'chapter_request_unknown' else None
            row.execution_state = dict(organization=saved, budget_usage=usage,
                                                used_seconds=used, previous_task_seconds=used)
            # 关联重试沿用同依据下的决定，原问题回执仍只属于原任务。
            if retry_of_task_id and chapter_entry(row):
                if (previous.project_id, previous.target_type, previous.target_id, prior['agent_input'],
                        prior['model_execution_basis']) != (
                        project_id, target_type, target_id, snapshot['agent_input'], snapshot['model_execution_basis']
                ) or not retryable_analysis(previous, snapshot):
                    raise HTTPException(409, '原任务授权或分析依据已失效')
                frozen_snapshot['prior_decisions'] = [
                    *prior.get('prior_decisions', []), *state.get('source_decisions', [])]
            if retry_of_task_id and chapter_entry(row) and state.get('event_progress'):
                from app.services.chapters.event_tools import retry_progress
                try:
                    progress = retry_progress(state['event_progress'])
                    transfer_exploration(previous, row, progress)
                    row.execution_state['event_progress'] = progress
                except ValueError as exc:
                    raise HTTPException(409, str(exc)) from exc
            analysis = state.get('analysis')
            # 正式章只更换模型并已确认时，沿用同版同稿的已验分段。新模型仍须逐笔核准余量。
            model_revision = (snapshot.get('source_revision_from') and snapshot.get('first_basis_version')
                              and snapshot['first_basis_version'] == prior.get('first_basis_version')
                              and snapshot['model_execution_basis'] != prior['model_execution_basis']
                              and analysis and 'capacity' in analysis and retryable_analysis(previous, snapshot))
            if (retry_of_task_id or model_revision) and analysis and prior['agent_input'] == snapshot['agent_input']:
                row.execution_state['analysis'] = deepcopy(analysis)
        if kind == 'canvas_check' or (kind == 'text_chat' and target_type == 'canvas_node'):
            from app.services.generation_canvas.store import CanvasStore
            # 每版独立冻结任务输入，只有同一助手指令下的正文版本共用首版操作。
            root_id = row.id
            if kind == 'text_chat' and operation_source == OperationSource.assistant:
                from app.models.generation_canvas import CanvasRunNode
                node = await self.db.get(CanvasRunNode, target_id)
                if variant := (node.execution_snapshot or {}).get('text_variant'):
                    frozen_snapshot['canvas_variants'] = dict(canvas=node.canvas_id, card=node.card_id, first=variant['first'])
                    root_id = variant['root_id'] or row.id
            frozen_snapshot.update(operation_root=root_id, execution_policy=dict(requests=1, tools=0, corrections=0))
            row.execution_progress = dict(format_version=1, basis=CanvasStore.command_digest(frozen_snapshot))
        self.db.add(row)
        await self.db.flush()
        self._publish_status(row)
        self.db.add_all([TaskInput(task_id=row.id, role_path=role, ordinal=ordinal, file_id=file_id)
                         for role, ordinal, file_id in inputs])
        await self.db.flush()
        return row

    async def delete_retired_tasks(self, task_ids: Sequence[str]) -> None:
        """清理已解除业务引用的开发库历史任务。"""
        await self.db.execute(delete(Task).where(Task.id.in_(task_ids)))

    async def retry(self, task_id: str, *, request_id: str, reject_active: bool,
                    agent_request: dict | None = None, organization_increment: int = 0, accepted_task_id: str | None = None) -> tuple[Task, bool]:
        """复制原任务输入，按原任务和动作标识重放受理；调用方负责核对业务准入与占用锁。"""
        source = await self._lock(task_id)
        if source is None:
            raise HTTPException(404, detail="Task not found")
        require_task_initiator(self.db, source)
        await require_task_access(self.db, source.project_id, task_id=source.id)
        from app.services.generation_canvas.retirement_upgrade import EXPIRED_REASON, RETIRED_STAGE
        if accepted_task_id and (source.target_type != 'storyboard_organization' or organization_increment):
            raise HTTPException(409, '重复计费风险授权只适用于原范围整理重试，不含追加')
        if organization_increment and source.target_type != 'storyboard_organization':
            raise HTTPException(409, '只能追加整理请求')
        if source.stage == RETIRED_STAGE:
            raise HTTPException(409, detail=EXPIRED_REASON)
        existing = await self.db.scalar(select(Task).where(
            Task.retry_of_task_id == source.id,
            Task.input_snapshot["retry_request_id"].as_string() == request_id,
        ))
        if existing is not None:
            require_task_initiator(self.db, existing)
            if (existing.input_snapshot.get('organization_increment', 0) != organization_increment
                    or existing.input_snapshot.get('accept_duplicate_for_task_id') != accepted_task_id):
                raise HTTPException(409, detail='task_request_conflict')
            if agent_request is not None and existing.input_snapshot.get("agent_request") != agent_request:
                raise HTTPException(409, detail="task_request_conflict")
            if trace_receipt:
                trace_receipt(existing, True)
            return existing, True
        if source.status not in TERMINAL_TASK_STATUSES:
            raise HTTPException(409, detail="task_retry_requires_terminal")
        if source.kind in METERED_OPERATIONS or source.target_type in APPEARANCE_TEXT_TARGETS:
            if not source.input_snapshot.get("operation_root"):
                raise HTTPException(409, detail="task_retry_basis_unavailable")
            try:
                root = await operation_owner(self.db, source)
                pending = has_pending_dispatch(root.execution_progress) or (
                    root is not source and has_pending_dispatch(source.execution_progress))
            except ValueError as error:
                raise HTTPException(409, detail="task_retry_basis_unavailable") from error
            if pending:
                raise HTTPException(409, detail="dispatch_pending")
        if reject_active:
            active = await self.db.scalar(select(Task.id).where(
                Task.kind == source.kind, Task.target_type == source.target_type, Task.target_id == source.target_id,
                Task.status.in_((TaskStatus.queued, TaskStatus.running)),
            ).limit(1))
            if active is not None:
                raise HTTPException(409, detail="task_target_busy")
        snapshot = {key: value for key, value in source.input_snapshot.items() if key != "agent_request_id"}
        snapshot["retry_request_id"] = request_id
        if agent_request is not None:
            snapshot.update(agent_request_id=request_id, agent_request=agent_request)
        if snapshot.get('await_clues'):
            status = await self.db.scalar(select(Task.status).where(Task.id == snapshot['clue_task']).with_for_update())
            snapshot['await_clues'] = status not in TERMINAL_TASK_STATUSES
        if source.target_type == 'storyboard_organization':
            if (source.result or {}).get('repair_stop') == 'no_progress':
                raise HTTPException(409, '整理未取得新依据，请核对后再处理')
            snapshot.pop('accepted_duplicate_call', None)
            snapshot.pop('accept_duplicate_for_task_id', None)
            # 已授权的一次重试不能替后续关联任务接受旧风险。
            if await self.db.scalar(select(Task.id).where(
                    Task.project_id == source.project_id, Task.target_type == source.target_type,
                    Task.target_id == source.target_id, Task.id != task_id,
                    Task.input_snapshot['operation_root'].as_string() == snapshot.get('operation_root'),
                    or_(Task.error_code == 'chapter_request_unknown', Task.result['pending_request'].as_boolean().is_(True)))):
                raise HTTPException(409, '同一操作另有整理请求结果尚未核实')
            if source.error_code == 'chapter_request_unknown' or (source.result or {}).get('pending_request'):
                call = duplicate_call(source, accepted_task_id)
                if not call:
                    raise HTTPException(409, '整理请求结果尚未核实')
                snapshot.update(accepted_duplicate_call=call, accept_duplicate_for_task_id=accepted_task_id)
            elif accepted_task_id:
                raise HTTPException(409, '没有可核实的未决整理请求')
            if not snapshot.get('organization_limits'):
                raise HTTPException(409, '原整理额度无法核实')
            limit = snapshot['organization_limits']['requests']
            usage = (source.execution_state or {}).get('budget_usage', {})
            if organization_increment:
                from app.services.chapters.source_execution import approve_organization_requests
                root = await self._operation_root(snapshot['operation_root'])
                approve_organization_requests(source, self.db.access.principal, organization_increment, root)
            snapshot['organization_increment'] = organization_increment
            if usage.get('requests', 0) >= limit + organization_increment:
                raise HTTPException(409, '整理请求已达上限')
            snapshot.pop('await_extractions', None)
            snapshot['object_order'] = str(time_ns())
            # 停止原因不是追加授权。旧快照中的自动补额标记也不能重置重试用量。
            snapshot.pop('budget_extension', None)
            snapshot.pop('operation_extensions', None)
            snapshot.setdefault('organization_root', source.id)
            if failed := (source.result or {}).get('failed_batches'):
                snapshot['retry_batches'] = failed
                snapshot.setdefault('organization_sources', source.result['sources'])
            else:
                snapshot.setdefault('organization_sources', source.result)
        input_files = (await self.db.execute(select(TaskInput.role_path, TaskInput.ordinal, TaskInput.file_id)
                       .where(TaskInput.task_id == source.id))).all()
        try:
            child = await self.submit(
                kind=source.kind, snapshot=snapshot, title=source.title, target_type=source.target_type,
                target_id=source.target_id, project_id=source.project_id, provider_id=source.provider_id,
                expected_target_version=source.expected_target_version, execution_mode=TaskExecutionMode(source.execution_mode),
                retry_of_task_id=source.id, inputs=[tuple(row) for row in input_files],
                public_text_field=source.public_text_field,
            )
        except ValueError as error:
            raise HTTPException(409, detail="task_retry_input_unavailable") from error
        return child, False

    async def reserve_claim(self, task_id: str, worker_id: str, *, poll: bool):
        """只取授权投影。排队占位不改动原期限、进度或预算。"""
        stmt = select(Task.initiator_user_id, Task.project_id, Task.operation_source,
                      Task.target_type, Task.target_id, Task.worker_instance_id, Task.is_legacy).where(Task.id == task_id)
        if poll:
            stmt = stmt.where(Task.status == TaskStatus.running, Task.execution_mode == TaskExecutionMode.remote)
        else:
            stmt = stmt.where(Task.status == TaskStatus.queued, Task.worker_instance_id.is_(None),
                              Task.stage.not_in(WAITING_TASK_STAGES), Task.cancel_requested_at.is_(None),
                              or_(Task.deadline_at.is_(None), Task.deadline_at > utcnow()))
        owner = (await self.db.execute(stmt.with_for_update(skip_locked=True))).one_or_none()
        if owner and not poll:
            changed = await self.db.execute(update(Task).where(
                Task.id == task_id, Task.status == TaskStatus.queued, Task.worker_instance_id.is_(None),
            ).values(worker_instance_id=worker_id))
            if not changed.rowcount:
                return None
        return owner

    async def resolve_claim(self, task_id, worker_id, *, poll, previous, denied):
        """暂不可核实时释放排队占位。明确失权仅结束本次执行，不读取快照或交付成果。"""
        owned = (Task.id == task_id, Task.status == (TaskStatus.running if poll else TaskStatus.queued),
                 Task.worker_instance_id == (previous if poll else worker_id))
        if not denied:
            if not poll:
                await self.db.execute(update(Task).where(*owned).values(worker_instance_id=None))
            return
        task = await self.db.scalar(select(Task).options(
            defer(Task.input_snapshot, raiseload=True), defer(Task.result, raiseload=True),
            defer(Task.storyboard_interaction, raiseload=True),
            defer(Task.execution_progress, raiseload=True),
        ).where(*owned).with_for_update())
        if task:
            task.status, task.stage, task.finished_at = TaskStatus.failed, "finished", utcnow()
            task.error_code, task.error_message = "task_access_denied", "任务执行资格已失效"
            task.next_poll_at = None
            if task.target_type == 'canvas_node':
                # 拒绝领取也要结束对应运行并释放卡片，不能读取任务快照和成果。
                await self._sync_target(task)
            else:
                self._publish_status(task)

    async def claim_poll(self, task_id: str, worker_id: str, previous: str | None) -> bool:
        """只允许接管刚才核实的同一远端执行。"""
        taken = await self.db.execute(update(Task).where(
            Task.id == task_id, Task.status == TaskStatus.running, Task.worker_instance_id == previous,
            cast(Task.initiator_user_id, LargeBinary) == request_initiator(self.db).encode(),
            Task.execution_mode == TaskExecutionMode.remote,
        ).values(worker_instance_id=worker_id))
        return bool(taken.rowcount)

    async def claim(self, task_id: str, *, worker_id: str, timeout_seconds: int = 1800,
                    reserved: bool = False) -> bool:
        """原子领取一次；重复领取、过期和取消任务不获得执行权。"""
        # 已领取但确定未发出的画布媒体仍沿用首次执行窗口，不能靠重启延期。
        resumed_media = ((Task.target_type == 'canvas_node') & Task.kind.in_(MEDIA_KINDS)
                         & Task.started_at.is_not(None))
        now = utcnow()
        result = await self.db.execute(
            update(Task).where(
                cast(Task.initiator_user_id, LargeBinary) == request_initiator(self.db).encode(),
                Task.id == task_id, Task.status == TaskStatus.queued, Task.stage.not_in(WAITING_TASK_STAGES),
                Task.worker_instance_id == (worker_id if reserved else None),
                Task.cancel_requested_at.is_(None),
                or_(Task.deadline_at.is_(None), Task.deadline_at > now),
            ).values(status=TaskStatus.running, worker_instance_id=worker_id,
                     stage=case((Task.stage == RECOVERING_SIMPLIFICATION, Task.stage), else_="submitting"),
                     started_at=case((resumed_media, Task.started_at), else_=now), deadline_at=case(
                         (resumed_media, Task.deadline_at),
                         (Task.stage == RECOVERING_SIMPLIFICATION, Task.deadline_at),
                         else_=now + timedelta(seconds=timeout_seconds)), progress=0)
        )
        if result.rowcount:
            row = await self.db.get(Task, task_id, populate_existing=True)
            # 旧画布任务可能已在 submitting 阶段外发，只有新领取并持久化外发边界的任务可恢复。
            if row.target_type == 'canvas_node' and row.kind in ('image_generation', 'video_generation'):
                row.execution_progress = {**(row.execution_progress or {}), 'canvas_unsent_owner': worker_id}
            start_analysis(row)
            if ChapterBudget.applies(row):
                state = row.execution_state or {}
                row.execution_state = {**state, 'request_state': 'ready',
                                              'claim_start_used_seconds': state.get('used_seconds', 0)}
            await self._sync_target(row)
            await self.db.flush()
        return bool(result.rowcount)

    async def record_submission(
        self, task_id: str, *, provider_task_id: str | None, tracking_seconds: int = 86400,
        expected_stage: str | None = None,
    ) -> Task | None:
        """受理 ID 必须非空且只登记一次；缺失直接失败，不重新 create。"""
        row = await self._lock(task_id)
        if row is None or row.status != TaskStatus.running:
            return row
        if expected_stage is not None and row.stage != expected_stage:
            return row
        if row.execution_mode != TaskExecutionMode.remote:
            raise ValueError("direct task cannot record a remote submission")
        tracked_approval = row.stage in (SUBMISSION_IN_FLIGHT, SUBMISSION_UNKNOWN)
        remote_id = (provider_task_id or "").strip()
        if not remote_id:
            return await self.finish(task_id, error_code="provider_task_id_missing", error="供应商成功响应缺少任务 ID")
        if len(remote_id) > 255:
            return await self.finish(task_id, error_code="provider_task_id_invalid", error="供应商任务 ID 无效")
        if row.provider_task_id:
            if row.provider_task_id != remote_id:
                raise ValueError("provider task id is immutable")
            return row
        row.provider_task_id = remote_id
        row.remote_status = "submitted"
        row.stage = "polling"
        row.next_poll_at = utcnow()
        row.deadline_at = utcnow() + timedelta(seconds=tracking_seconds)
        if tracked_approval:
            row.error_code = row.error_message = None
        await self.db.flush()
        if tracked_approval:
            await self._sync_target(row)
        else:
            self._publish_status(row)
        return row

    async def begin_provider_submission(self, task_id: str, *, worker_id: str, lookup_supported: bool = False) -> bool:
        """对已获批媒体调用，在网络 I/O 之前记录不可自动重提的边界。"""
        row = await self._lock(task_id)
        if (row is None or row.status != TaskStatus.running or row.stage != 'submitting'
                or row.worker_instance_id != worker_id):
            return False
        if row.cancel_requested_at:
            await self.finish(task_id, cancelled=True)
            return False
        if 'canvas_unsent_owner' in (row.execution_progress or {}):
            row.execution_progress = {k: v for k, v in row.execution_progress.items() if k != 'canvas_unsent_owner'} or None
        row.stage = SUBMISSION_IN_FLIGHT
        if lookup_supported:
            row.next_poll_at = utcnow()
        await self.db.flush()
        await self._sync_target(row)
        return True

    async def mark_provider_submission_unknown(self, task_id: str) -> bool:
        """保留原提交身份，等待可信对账事实。"""
        row = await self._lock(task_id)
        if (row is None or row.status != TaskStatus.running or row.provider_task_id
                or row.stage not in (SUBMISSION_IN_FLIGHT, SUBMISSION_UNKNOWN)):
            return False
        if row.cancel_requested_at:
            await self.finish(task_id, cancelled=True)
        elif row.stage != SUBMISSION_UNKNOWN:
            row.stage = SUBMISSION_UNKNOWN
            row.deadline_at = None
            row.error_code = SUBMISSION_UNKNOWN
            row.error_message = '供应商受理结果未确定，系统会保留原任务等待核对'
            await self.db.flush()
            await self._sync_target(row)
        return True

    async def defer_submission_lookup(self, task_id: str) -> bool:
        """保留不确定任务，限制临时故障或未找到受理记录时的查询频率。"""
        row = await self._lock(task_id)
        now = utcnow()
        if (row is None or (row.status, row.stage, row.provider_task_id) != (TaskStatus.running, SUBMISSION_UNKNOWN, None)
                or row.next_poll_at is None or row.next_poll_at > now):
            return False
        row.next_poll_at = now + timedelta(seconds=30)
        return True

    async def record_poll_result(
        self, task_id: str, *, remote_status: str | None = None, error: str | None = None,
        next_poll_seconds: int = 5, failure_message: str | None = None, keep_tracking: bool = False,
    ) -> Task | None:
        """保存一次观察；远端成功仅进入收取阶段，不能直接完成本地任务。"""
        row = await self._lock(task_id)
        if row is None or row.status != TaskStatus.running:
            return row
        if not row.provider_task_id:
            return await self.finish(task_id, error_code="provider_task_id_missing", error="缺少供应商任务 ID")
        row.last_polled_at = utcnow()
        row.last_poll_error = error[:2048] if error else None
        row.next_poll_at = utcnow() + timedelta(seconds=max(1, next_poll_seconds))
        if keep_tracking and row.deadline_at and row.deadline_at <= row.last_polled_at:
            row.deadline_at = None
        if error:
            await self.db.flush()
            return row
        if remote_status != "running" or row.remote_status not in REMOTE_CANCEL_SENT:
            row.remote_status = remote_status
        if remote_status == "failed":
            return await self.finish(task_id, error_code="provider_failed", error=failure_message or "供应商生成失败")
        if remote_status == "cancelled":
            return await self.finish(task_id, cancelled=True)
        next_stage = "saving" if remote_status == "succeeded" else "polling"
        if row.stage != next_stage:
            row.stage = next_stage
            self._publish_status(row)
        await self.db.flush()
        return row

    async def resume_canvas_output(self, task_id: str, worker_id: str, step: str) -> bool:
        """收取故障只恢复同一画布成果，不改写实际查询时间或远端状态。"""
        row = await self._lock(task_id)
        if not row or row.target_type != "canvas_node" or row.stage != "saving" or row.remote_status != "succeeded":
            return False
        if row.worker_instance_id != worker_id or row.status != TaskStatus.running:
            return True
        state = row.execution_progress or {}
        attempts = state.get("canvas_output_retries", 0)
        if row.cancel_requested_at or attempts >= 3:
            await self.finish(task_id, error_code="result_failed",
                              error=f"远端生成已完成，原成果{step}失败，请核实后决定是否重做")
        else:
            row.execution_progress = {**state, "canvas_output_retries": attempts + 1, "canvas_output_step": step}
            row.next_poll_at = utcnow() + timedelta(seconds=5)
            await self._sync_target(row)
        return True

    async def begin_remote_cancel(self, task_id: str) -> bool:
        """保存取消请求发送边界，恢复时查询原任务，避免重复发送。"""
        row = await self._lock(task_id)
        if (row is None or row.status != TaskStatus.running or not row.provider_task_id
                or not row.cancel_requested_at or row.remote_status in REMOTE_CANCEL_SENT):
            return False
        row.remote_status = "cancel_sending"
        row.next_poll_at = utcnow() + timedelta(seconds=5)
        await self.db.flush()
        return True

    async def record_remote_cancel(self, task_id: str, outcome: RemoteCancellation) -> None:
        """保存供应商回执；只在供应商确认时登记远端已取消。"""
        row = await self._lock(task_id)
        if row is None or row.status != TaskStatus.running or row.remote_status != "cancel_sending":
            return
        row.remote_status = "cancelled" if outcome == "confirmed" else f"cancel_{outcome}"
        if outcome == "accepted":
            self._publish_status(row)
            await self.db.flush()
        else:
            await self.finish(task_id, cancelled=True)

    @staticmethod
    def _save_model_state(task, root, state):
        """关联重试只在首任务保存操作层，避免多份累计出现分歧。"""
        if root is not task:
            state, original = split_operation(state, root.execution_progress)
            pending = set(original.get("pending_tasks", []))
            pending.discard(task.id)
            if has_pending_dispatch(state):
                pending.add(task.id)
            root.execution_progress = {**original, "pending_tasks": sorted(pending)}
        task.execution_progress = state

    async def reserve_model_request(self, task, reserve, body, retry):
        """调用方已在本事务锁定并核对任务，预占与重试依据一并保存。"""
        if task.kind == 'canvas_check':
            from app.services.generation_canvas.check_media import require_check_inputs
            await require_check_inputs(self.db, task)
        root = await operation_owner(self.db, task)
        state, ref = reserve(task, root, self.db.access.principal, body)
        if state.get('active_since_ms'):
            state = analysis_activity(state, root)
        state["requests"][ref.call_id].update(retry)
        self._save_model_state(task, root, state)
        return ref

    async def record_model_response(self, task_id, ref, response, *, keep_text):
        """迟到只结算原调用，当前领取者的完整答复可在检查点恢复。"""
        # 同一会话可能已读过终态，持锁后必须按最新结算记录核对迟到回执。
        task = await self.db.get(Task, task_id, with_for_update=True, populate_existing=True)
        if not task:
            raise ProviderDataError("claim_expired")
        active = task.worker_instance_id == ref.owner and task.status == TaskStatus.running and not task.cancel_requested_at
        root = await operation_owner(self.db, task)
        state, reason = settle_request(task.execution_progress, ref, response, active, layers=model_layers(task, root))
        if active and state.get('active_since_ms'):
            state = analysis_activity(state, root)
        self._save_model_state(task, root, state)
        if active and (keep_text or task.kind in EDITOR_OPERATIONS) and reason == "stop":
            text = response.choices[0].text
            task.execution_progress["received"] = dict(
                call_id=ref.call_id, text=text, digest=receipt_digest(task, ref.call_id, text),
            )
        return active, reason

    async def record_model_validation(self, task_id, ref, validation, failure):
        """校验发生在事务外，写回时再次核对领取和回执。"""
        task = await self._lock(task_id)
        if not task or task.worker_instance_id != ref.owner or task.status != TaskStatus.running or task.cancel_requested_at:
            raise ProviderDataError("claim_expired")
        state = deepcopy(task.execution_progress)
        if state.get("received", {}).get("call_id") != ref.call_id:
            raise ProviderDataError("unmatched")
        state["requests"][ref.call_id]["validation"] = validation
        if failure:
            state.pop("received")
        task.execution_progress = state

    async def check_access_stage(self, task_id: str, previous: str | None = None) -> str | None:
        """临时核实时保留原进度。远端追踪依赖阶段值，不能修改。"""
        row = await self._lock(task_id)
        if row is None or row.status != TaskStatus.running or row.cancel_requested_at:
            return None
        stage = row.stage
        if row.execution_mode == TaskExecutionMode.remote:
            return stage
        if previous is not None and stage != "checking_access":
            return stage
        row.stage = previous or "checking_access"
        if stage != row.stage:
            self._publish_status(row)
        return stage

    async def report_progress(self, task_id: str, *, progress: int | None, stage: str) -> None:
        """更新活动任务进度；终态不可被迟到事件修改。"""
        if progress is not None and not 0 <= progress <= 100:
            raise ValueError("progress must be between 0 and 100")
        await self.db.execute(update(Task).where(Task.id == task_id, Task.status == TaskStatus.running)
                              .values(progress=progress, stage=stage))
        row = await self._lock(task_id)
        if row is not None and row.status == TaskStatus.running:
            await self._sync_target(row)

    async def checkpoint_storyboard_review(self, task_id: str, draft: dict, *, stage: str, repair: dict | None = None,
                                           used_seconds: float | None = None) -> bool:
        """Persist the validated draft and repair progress before calling the model."""
        row = await self._lock(task_id)
        if (row is None or row.kind not in ('directing_storyboard', 'directing_storyboard_check')
                or row.status != TaskStatus.running or row.cancel_requested_at):
            return False
        repaired = (draft.get('storyboard_structure') or {}).get('grounded_repair_details', [])
        previous = ((row.result or {}).get('storyboard_structure') or {}).get('grounded_repair_details', [])
        added = [description for description in repaired if description not in previous]
        if added:
            message = StoryboardDialogueMessage(id=uuid4().hex, role='assistant', text='已完成可核实的局部修正。', result_details=added)
            self._storyboard_event(row, 'storyboard.message', message.model_dump(mode='json'))
        row.result = deepcopy(draft)
        row.stage = stage
        if repair:
            state = row.storyboard_interaction or {}
            scopes = (state.get('repair') or {}).get('attempted_scopes', [])
            row.storyboard_interaction = {**state, 'repair': {
                **repair, 'attempted_scopes': list(dict.fromkeys([*scopes, repair['scope']])),
            }}
        if ChapterBudget.applies(row) and ('review_draft' in draft or 'storyboard_structure' in draft):
            save_usage(row)
            if budget := task_budget.active_budget.get():
                budget.responses.clear()
            row.execution_state = {**(row.execution_state or {}), 'request_state': 'ready',
                                          'unvalidated_responses': []}
        if used_seconds is not None:
            state = row.execution_state or {}
            row.execution_state = {**state, 'used_seconds': used_seconds,
                'claim_start_used_seconds': (state.get('used_seconds', 0) if state.get('claim_start_used_seconds') is None
                                            else state['claim_start_used_seconds'])}
        self._publish_status(row)
        await self.db.flush()
        return True

    @staticmethod
    def _storyboard_event(row: Task, event: str, payload: dict, **state) -> None:
        previous = row.storyboard_interaction or {}
        row.storyboard_interaction = {**previous, **state,
            'events': [*previous.get('events', []), {'type': event, 'payload': payload}]}

    def _close_storyboard_tools(self, row: Task) -> None:
        events = (row.storyboard_interaction or {}).get('events', [])
        latest = {event['payload']['id']: ChatToolCall.model_validate(event['payload'])
                  for event in events if event['type'].startswith('tool.')}
        for call in close_unconfirmed_calls(list(latest.values())):
            if call.state != latest[call.id].state:
                self._storyboard_event(row, 'tool.failed', call.model_dump(mode='json'))

    async def publish_storyboard_tool(self, task_id: str, worker_id: str, *, event: str, payload: dict) -> None:
        """Record a public lifecycle update for a tool selected in the active loop."""
        row = await self._lock(task_id)
        if row and row.status == TaskStatus.running and row.worker_instance_id == worker_id:
            self._storyboard_event(row, event, payload)
            await self.db.flush()

    async def pause_storyboard(self, task_id: str, worker_id: str, *, draft: dict, question: dict,
                               question_scope: str, used_seconds: float, alternatives: list | None = None, groups: dict | None = None,
                               budget_usage: dict | None = None, phase: str = 'review', proposal: dict | None = None, capability: dict | None = None) -> bool:
        """Release the Worker slot and keep the current draft and question in one commit."""
        row = await self._lock(task_id)
        if row is None or row.status != TaskStatus.running or row.worker_instance_id != worker_id:
            return False
        if row.cancel_requested_at is not None:
            await self.finish(task_id, cancelled=True)
            return False
        save_usage(row)
        row.stage = AWAITING_STORYBOARD_ANSWER
        row.worker_instance_id = row.deadline_at = row.progress = None
        row.result = deepcopy(draft)
        row.execution_state = dict(row.execution_state or {}, unvalidated_responses=[], budget_usage=budget_usage,
                                   used_seconds=used_seconds, claim_start_used_seconds=None)
        self._storyboard_event(row, 'storyboard.question', question, pending=question,
                               pending_scope=question_scope, pending_groups=groups, pending_alternatives=alternatives, pending_phase=phase, pending_proposal=proposal, pending_capability=capability,
                               resume=None, repair=None)
        self._publish_status(row)
        await self.db.flush()
        return True

    async def pause_source(self, task_id, worker_id, item):
        """冻结同一任务的已结算响应，解除 Worker 租约，暂停执行计时。"""
        row = await self._lock(task_id)
        if not row or row.status != TaskStatus.running or row.worker_instance_id != worker_id:
            return
        if row.cancel_requested_at:
            await self.finish(task_id, cancelled=True)
            return
        budget = task_budget.active_budget.get()
        save_usage(row, budget)
        await self._settle_operation_time(row)
        pending = dict(id=uuid4().hex, **item)
        row.stage = AWAITING_SOURCE
        row.worker_instance_id = row.deadline_at = None
        row.execution_state = dict(row.execution_state or {}, source_pending=pending,
                                          source_delivery=budget.source_delivery, used_seconds=budget.used_seconds,
                                          claim_start_used_seconds=None)
        row.result = dict(pending=pending, budget=budget.report(item['question']), decisions=budget.decisions,
                          verified=budget.verified_events, questions=budget.questions)
        self._publish_status(row)

    async def invalidate_source(self, chapter: Chapter):
        """保存已持有章节锁。待答任务没有 Worker 重验依据，须在这里解除失效占用。"""
        from app.services.chapters.analysis import matches_analysis_basis

        rows = await self.db.scalars(select(Task).where(
            Task.target_type == 'chapter_analysis', Task.target_id == chapter.id,
            Task.status == TaskStatus.running, Task.stage == AWAITING_SOURCE,
        ).with_for_update().execution_options(populate_existing=True))
        for row in rows:
            if not matches_analysis_basis(chapter, row):
                result = dict(row.result)
                result.pop('pending', None)
                await self.finish(row.id, result=result, error_code='source_invalidated',
                                  error='原文分析依据已变更，请按最新依据重新核对')

    async def answer_source(self, chapter: Chapter, command: SourceDecision, *, request_id: str) -> TaskCreatedRead:
        """章节锁与任务锁内重验依据和事项，拒绝后不可再接续。"""
        from app.services.chapters.analysis import matches_analysis_basis

        row = await self._operation_root(command.task_id)
        if not row or row.target_id != chapter.id or row.project_id != chapter.project_id:
            raise HTTPException(409, '事项已失效')
        require_task_initiator(self.db, row)
        state = row.execution_state or {}
        # 受理回执记录决定生效时的状态，后续领取和交付不改变原回执。
        stop_reasons = {'stop': '保留可用成果并结束', 'reject': '已拒绝追加，停止分析',
                        'revoke': '已撤销本次分析授权，未交付内容不生效'}
        receipt = TaskCreatedRead(task_id=row.id, reused=True,
                                  status=TaskStatus.failed if command.action in stop_reasons else TaskStatus.queued)
        decision = command.model_dump(exclude={'task_id'})
        for previous in state.get('source_decisions', []):
            if previous['question_id'] == command.question_id:
                if previous == dict(item=previous['item'], **decision):
                    if previous['item'].get('adopted'):
                        receipt.status = TaskStatus.succeeded
                    if previous['item'].get('partial'):
                        receipt.status = TaskStatus.running
                    if trace_decision:
                        trace_decision(row, request_id, True, False)
                    return receipt
                raise HTTPException(409, '事项已失效')
        if (row.stage != AWAITING_SOURCE or row.status != TaskStatus.running
                or row.cancel_requested_at or not matches_analysis_basis(chapter, row)):
            raise HTTPException(409, '事项已失效')
        item = dict(state['source_pending'])
        if item.pop('id') != command.question_id:
            raise HTTPException(409, '事项已失效')
        choices = ('extend',) if 'resource' in item else ('answer', 'deny', 'unknown', 'refuse', 'defer')
        if command.amount and command.increments:
            raise HTTPException(422, '请只选择一种追加方式')
        extending = bool(command.amount or command.increments)
        if (command.action not in (*stop_reasons, *choices)
                or (command.action == 'answer') != bool(command.answer)
                or (command.action == 'extend') != extending
                or command.amount and command.amount > task_budget.source_limits('{}')[item['scope']][item['resource']]):
            raise HTTPException(422, '请明确答复')
        record = dict(item=item, **decision)
        report = deepcopy(row.result['budget'])
        try:
            gaps = task_budget.remaining_gaps(record, report) if command.action == 'extend' else []
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        decisions = [*state.get('source_decisions', []), record]
        if gaps:
            question = '已保留批准额度，仍需补齐以下缺口才能继续。费用未知，可拒绝。'
            pending = dict(item, id=uuid4().hex, question=question, increments=gaps,
                           scope=gaps[0]['scope'], resource=gaps[0]['resource'])
            item['partial'] = True
            report['stop_reason'] = question
            row.execution_state = dict(state, source_pending=pending, source_decisions=decisions)
            row.result = dict(row.result, pending=pending, decisions=decisions, budget=report)
            receipt.status = TaskStatus.running
            self._publish_status(row)
            if trace_decision:
                trace_decision(row, request_id, False, False)
            await self.db.flush()
            return receipt
        candidate = state.get('source_delivery')
        row.execution_state = dict(state, source_pending=None, source_delivery=None, source_decisions=decisions)
        row.result = {**row.result, 'decisions': decisions, 'budget': report}
        row.result.pop('pending')
        if command.action in stop_reasons:
            from app.services.chapters.analysis import deliver_analysis

            reason = stop_reasons[command.action]
            report['stop_reason'] = reason
            if candidate and command.action != 'revoke':
                item['adopted'] = True
                receipt.status = TaskStatus.succeeded
                result = dict(row.result, **candidate, correction_stop=reason)

                async def deliver(db, current):
                    await deliver_analysis(db, current, result)

                await self.finish(row.id, result=result, deliver=deliver)
            else:
                code = 'source_revoked' if command.action == 'revoke' else 'source_rejected'
                await self.finish(row.id, error_code=code, error=reason, result=row.result)
        else:
            row.status, row.stage = TaskStatus.queued, 'queued'
            row.started_at = None
            row.deadline_at = utcnow() + timedelta(days=1)
            self._publish_status(row)
        self._trace_continuation(row, request_id, row.status == TaskStatus.queued)
        await self.db.flush()
        return receipt

    @staticmethod
    def _trace_continuation(row, request_id, queued):
        """新受理替换执行父级。关闭观测时同样不能沿用上次请求。"""
        if trace_decision:
            trace_decision(row, request_id, False, queued)
        elif queued and "_traceparent" in row.input_snapshot:
            row.input_snapshot = {k: v for k, v in row.input_snapshot.items() if k != "_traceparent"}

    async def answer_storyboard_question(self, task_id: str, command: StoryboardAnswer, *, current_scene: bool) -> tuple[int, bool]:
        """返回消息游标和本次是否首次受理，重放不能消费后续问题的暂存输入。"""
        row = await self._lock(task_id)
        if row is None:
            raise HTTPException(404, 'Chat session not found')
        require_task_initiator(self.db, row)
        state = row.storyboard_interaction or {}
        answers = state.get('answers', {})
        answer = command.model_dump(mode='json', exclude={'feedback_id'})
        if previous := answers.get(command.question_id):
            if previous['answer'] == answer:
                if trace_decision:
                    trace_decision(row, '', True, False)
                return previous['cursor'], False
            raise HTTPException(409, '此问题已收到答复，请刷新后重新核对')
        question = state.get('pending')
        matches = question and (command.question_id, command.draft_revision) == (question['id'], question['draft_revision'])
        if (not current_scene or not matches or row.cancel_requested_at
                or (row.status, row.stage) != (TaskStatus.running, AWAITING_STORYBOARD_ANSWER)):
            raise HTTPException(409, '问题或草案版本已更新，请刷新后重试')
        canvas_revision = await self.db.scalar(select(GenerationCanvas.revision).where(
            GenerationCanvas.id == row.input_snapshot['canvas_id'], GenerationCanvas.project_id == row.project_id,
            (GenerationCanvas.kind == 'creating' if row.target_type == 'storyboard_draft'
             else GenerationCanvas.sequence_id == row.target_id)).with_for_update())
        if canvas_revision != row.input_snapshot['interactive_initial_revision']:
            raise HTTPException(409, '画布版本已更新，请刷新后重新核对')
        groups = state.get('pending_groups') or {}
        extra = question.get('independent', [])
        if len(extra) != len(command.independent) or any(
                item['id'] != reply.question_id or item['draft_revision'] != reply.draft_revision
                or reply.alternative is not None or reply.feedback_id or item['id'] not in groups
                for item, reply in zip(extra, command.independent)):
            raise HTTPException(409, '问题集合已更新，请重新核对')
        cursor = len(state.get('events', []))
        label = {'agree': '同意建议', 'reject': '拒绝建议', 'opinion': '其他意见'}[command.action]
        proposal, capability = state.get('pending_proposal'), state.get('pending_capability')
        if command.alternative is not None:
            choices = state.get('pending_alternatives') or []
            labels = question.get('alternatives') or []
            if len(choices) != len(labels) or command.alternative >= len(choices):
                raise HTTPException(409, '备选方案已变化，请重新核对')
            option = choices[command.alternative]
            proposal, capability = option['proposal'], option['capability']
            question = {**question, 'suggestion': labels[command.alternative]}
            label = '同意备选方案'
        if command.action == 'agree' and (proposal or {}).get('kind') == 'change_model':
            from app.services.directing.storyboard_replan import matches_model_choice
            if not await matches_model_choice(self.db, proposal['model_id'], capability, question):
                raise HTTPException(409, '所选视频模型或能力已变化，请重新核对')
        text = f"「{question['question']}」：{label}。"
        if command.action != 'opinion':
            text += question['suggestion']
        if command.opinion:
            text = f"{text} {command.opinion}"
        message = StoryboardDialogueMessage(id=uuid4().hex, role='user', text=text, question_id=command.question_id,
                                            question_resolved=True)
        resume = {'answer': answer, 'question': question, 'scope': state['pending_scope'],
                  'phase': state.get('pending_phase', 'review'), 'cursor': cursor, 'proposal': proposal, 'capability': capability}
        if groups:
            resume['scopes'] = groups[question['id']]
        accepted = {**answers, command.question_id: resume}
        self._storyboard_event(row, 'storyboard.message', message.model_dump(mode='json'),
                               pending=None, pending_groups=None, pending_proposal=None, pending_capability=None,
                               pending_alternatives=None, resume=resume)
        for item, reply in zip(extra, command.independent):
            label = {'agree': '同意建议', 'reject': '拒绝建议', 'opinion': '其他意见'}[reply.action]
            text = f"「{item['question']}」：{label}。{reply.opinion or item['suggestion']}"
            message = StoryboardDialogueMessage(id=uuid4().hex, role='user', text=text, question_id=item['id'],
                                                question_resolved=True, answered_question=item)
            scopes = groups[item['id']]
            accepted[item['id']] = {'answer': reply.model_dump(mode='json', exclude={'feedback_id'}),
                'question': item, 'scope': scopes[0], 'scopes': scopes, 'phase': 'review', 'cursor': cursor}
            self._storyboard_event(row, 'storyboard.message', message.model_dump(mode='json'))
        row.storyboard_interaction = {**row.storyboard_interaction, 'answers': accepted}
        paused = next((event['payload'] for event in reversed(state.get('events', [])) if event['type'] == 'tool.paused'), None)
        if paused:
            self._storyboard_event(row, 'tool.completed', {**paused, 'state': 'completed'})
        row.status, row.stage = TaskStatus.queued, 'queued'
        row.started_at = None
        row.deadline_at = utcnow() + timedelta(days=1)
        self._trace_continuation(row, '', True)
        self._publish_status(row)
        await self.db.flush()
        return cursor, True

    @staticmethod
    def save_failure_feedback(task, key, state):
        """失败卡单独保存解释，不改变原任务终态时间。"""
        progress = task.execution_progress or {}
        task.execution_progress = {**progress, 'failure_feedback': {**progress.get('failure_feedback', {}), key: state}}
        flag_modified(task, 'updated_at')

    @staticmethod
    def save_feedback_receipt(task, command, cursor, turn_id=None):
        """在原卡决定或关联任务受理事务内登记重放回执。"""
        state = task.storyboard_interaction or {}
        receipt = {'command': command.model_dump(mode='json'), 'cursor': cursor}
        if turn_id:
            receipt['turn_id'] = turn_id
        task.storyboard_interaction = {**state, 'feedback_receipts': {
            **state.get('feedback_receipts', {}), command.feedback_id: receipt}}

    def bind_object_operation(self, task, root):
        """仅在同批受理事务内为新任务冻结最终操作归属。"""
        if task.input_snapshot.get('operation_root') != root:
            task.input_snapshot = {**task.input_snapshot, 'operation_root': root}
            freeze_preparation(task, self.db.access.principal, {})

    @staticmethod
    def restore_storyboard_retry(task, request, result, state):
        """为新建的关联任务保存获准的重试快照、检查点和已有答复。"""
        task.input_snapshot = {**task.input_snapshot, 'chapter_request': request}
        task.result = result
        task.storyboard_interaction = {key: value for key, value in state.items() if key in ('answers', 'resume', 'repair')}

    async def feedback_root(self, task, budget):
        """待答时复用本任务已占用的操作时段，不为关联重试重新领额。"""
        root = task if task.id == budget.operation_root else await self._operation_root(budget.operation_root)
        if not root or (root.tenant_id, root.initiator_user_id, root.project_id, root.target_id,
                        root.input_snapshot.get('operation_root')) != (
                task.tenant_id, task.initiator_user_id, task.project_id, task.target_id, root.id):
            raise HTTPException(409, '原分镜操作归属已变化')
        seconds = self._operation_usage(budget, root.execution_state)
        budget.limit_seconds = min(budget.limit_seconds, budget.previous_task_seconds + seconds.get(task.id, 0))
        return root

    @staticmethod
    def save_pending_feedback(task, root, budget, key, state, delta):
        """预占与回执均在任务和操作锁内记入同一累计。"""
        # 只把本笔增量记回当前累计，迟到回执不能覆盖已经续跑的任务。
        progress = task.execution_progress
        task.execution_progress = {**progress, 'confirmation_feedback': {
            **progress.get('confirmation_feedback', {}), key: state}}
        operation = dict(root.execution_state['operation_usage'])
        for resource, amount in delta.items():
            budget.usage[resource] += amount
            operation[resource] += amount
        # 待答保留 Worker 已预留的执行时限，解释耗时只计入任务累计。
        root.execution_state = {**root.execution_state, 'operation_usage': operation}
        task.execution_state = {**task.execution_state, 'used_seconds': budget.used_seconds}
        budget.provider = progress['receipt']['provider']
        budget.model = progress['receipt']['model']
        save_usage(task, budget)


    async def record_storyboard_feedback(self, task: Task, feedback_id: str, command: dict, reply: str,
                                         *, pending: dict | None = None, failed_suggestion: str | None = None) -> int:
        """Append read-only feedback and an optional replacement card under the task lock."""
        state = task.storyboard_interaction or {}
        cursor = len(state.get('events', []))
        self._storyboard_event(task, 'storyboard.message', StoryboardDialogueMessage(
            id=uuid4().hex, role='user', text=command.get('opinion') or '拒绝建议',
            question_id=command['question_id'], question_resolved=bool(pending or failed_suggestion)).model_dump(mode='json'))
        self._storyboard_event(task, 'storyboard.message', StoryboardDialogueMessage(
            id=uuid4().hex, role='assistant', text=reply, question_id=command['question_id'],
            question_resolved=False).model_dump(mode='json'),
            feedback_receipts={**state.get('feedback_receipts', {}), feedback_id: {'command': command, 'cursor': cursor}},
            failed_suggestion=failed_suggestion or state.get('failed_suggestion'))
        if pending:
            self._storyboard_event(task, 'storyboard.question', pending['question'], pending=pending['question'],
                                   pending_proposal=pending['proposal'], pending_capability=pending.get('capability'), pending_alternatives=None,
                                   pending_phase=pending.get('phase') or state.get('pending_phase', 'review'))
        await self.db.flush()
        return cursor

    async def record_storyboard_retry(self, task: Task, text: str) -> None:
        """Record the accepted retry decision with the new task's admission."""
        message = StoryboardDialogueMessage(id=uuid4().hex, role='user', text=text)
        self._storyboard_event(task, 'storyboard.message', message.model_dump(mode='json'))
        await self.db.flush()

    async def record_storyboard_outcome(self, task: Task, text: str, *, details: list[str] | None = None) -> None:
        """Project an actual result in the same transaction as the task outcome."""
        self._close_storyboard_tools(task)
        state = task.storyboard_interaction or {}
        question = (state.get('resume') or {}).get('question') or state.get('pending')
        message = StoryboardDialogueMessage(id=uuid4().hex, role='assistant', text=text,
                                           question_id=question['id'] if question else None,
                                           question_resolved=True if state.get('pending') else None, result_details=details or [])
        self._storyboard_event(task, 'storyboard.message', message.model_dump(mode='json'), pending=None)
        await self.db.flush()

    async def control_batch_task(self, row, pause):
        """由持锁的批次入口操作。运行中的任务收到回执后再释放执行权。"""
        state = row.execution_state or {}
        if row.status in TERMINAL_TASK_STATUSES or row.cancel_requested_at or bool(state.get('batch_pause')) == pause:
            return
        if not pause and row.stage != BATCH_PAUSED:
            raise HTTPException(409, '请先等候在途请求结算')
        row.execution_state = {**state, 'batch_pause': pause, 'batch_revision': state.get('batch_revision', 0) + 1}
        if row.status == TaskStatus.queued:
            row.stage = BATCH_PAUSED if pause else 'queued'
            row.worker_instance_id = None
            row.deadline_at = None if pause else utcnow() + timedelta(days=1)
            self._publish_status(row)
        await self.db.flush()

    async def request_cancel(self, task_id: str, *, reason: str | None = None, queued_only: bool = False) -> Task | None:
        """排队任务立即取消，执行任务只登记意图，由统一终结规则裁决。"""
        if not isinstance(self.db, TenantAsyncSession):
            raise PermissionUnavailable
        row = await self._lock(task_id)
        if row is None:
            return None
        from app.services.task_visibility import TARGET_COLUMNS, TaskRead, task_reads

        # 共享进度、历史管理核查和项目只读均不授予取消原操作的资格。
        target = (await self.db.execute(select(*TARGET_COLUMNS).where(Task.id == row.id))).one()
        if row.id != task_id or (await task_reads(self.db, [target])).get(row.id) != TaskRead.PRIVATE:
            raise HTTPException(404, "Task not found")
        await require_task_access(self.db, row.project_id, task_id=row.id, action="cancel")
        if trace_cancel:
            trace_cancel(row)
        if row.status in TERMINAL_TASK_STATUSES:
            return row
        # 接管或恢复可清空 started_at 重新排队。持任务行锁读取最新领取事件，避免误停已启动工作。
        if queued_only and (row.status != TaskStatus.queued or row.started_at or await self.db.scalar(
                select(TaskEvent.cursor).where(TaskEvent.task_id == row.id,
                                               TaskEvent.payload['status'].as_string() == TaskStatus.running)
                .limit(1).with_for_update())):
            raise HTTPException(409, "任务已经启动，请核对进度后单独停止")
        if row.cancel_requested_at is None:
            row.cancel_requested_at = utcnow()
            row.cancel_reason = (reason or "")[:255] or None
        if row.status == TaskStatus.queued or row.stage in (SUBMISSION_UNKNOWN, AWAITING_STORYBOARD_ANSWER, AWAITING_SOURCE):
            return await self.finish(task_id, cancelled=True)
        await self.db.flush()
        await self._sync_target(row)
        return row

    async def add_output(self, task_id: str, *, ordinal: int, file_id: str) -> TaskOutput | None:
        """在 Task 行锁下登记完整文件，重复收取必须指向相同文件。"""
        row = await self._lock(task_id)
        if row is None or row.status != TaskStatus.running or row.cancel_requested_at or row.target_removed:
            return None
        if ordinal < 0:
            raise ValueError("output ordinal must be non-negative")
        file = await self.db.get(FileItem, file_id, with_for_update=True, populate_existing=True)
        if file is None or file.delete_requested_at is not None or file.deleted_at is not None:
            raise ValueError("output file is unavailable")
        output = await self.db.get(TaskOutput, (task_id, ordinal))
        if output is not None:
            if output.file_id != file_id:
                raise ValueError("task output is immutable")
            return output
        output = TaskOutput(task_id=task_id, ordinal=ordinal, file_id=file_id)
        self.db.add(output)
        if row.kind in MEDIA_KINDS:
            from app.services.task_events import append_task_event
            append_task_event(self.db, row, TASK_MEDIA_OUTPUT_EVENT, {
                "ordinal": ordinal, "file_id": file_id, "media_type": file.type,
            })
        await self.db.flush()
        from app.services.studio.file_usages import upsert_file_usage
        if row.project_id and row.kind in MEDIA_KINDS:
            # 归属随完整输出登记，独立于画布历史和终态采用；项目内只保留一条空来源关系。
            await upsert_file_usage(self.db, file_id=file_id, project_id=row.project_id, chapter_id=None,
                                    usage_kind="generated")
        if row.target_type == "canvas_node":
            # 逐张登记时固定画布历史。后续失权或取消只结算已登记事实，不再新增引用。
            from app.models.generation_canvas import CanvasRunNode
            node = await self.db.get(CanvasRunNode, row.target_id)
            if node is None or node.task_id != row.id:
                raise ValueError("canvas output target changed")
            await upsert_file_usage(self.db, file_id=file_id, project_id=row.project_id, chapter_id=None,
                                    usage_kind="canvas_history", source_ref=f"{node.canvas_id}:{node.id}:{ordinal}")
        return output

    async def finish(
        self, task_id: str, *, result: dict | None = None, error_code: str | None = None,
        error: str | None = None, cancelled: bool = False, deliver: Delivery | None = None,
    ) -> Task | None:
        """唯一终态入口：锁定任务后先裁决取消，再原子发布业务结果与终态。

        deliver 只允许数据库业务写入，不能执行网络 I/O 或自行提交事务。
        交付异常回滚当前事务，由执行器在新事务报告失败。
        """
        budget = task_budget.active_budget.get()
        if budget and budget.task_id == task_id and budget.is_chapter_batch:
            # 与批次控制、外发预留同序。不能持本章锁等待项目，再持项目锁等待首章结算。
            await self.db.get(Project, budget.project_id, with_for_update=True)
            if budget.operation_root != task_id:
                await self._operation_root(budget.operation_root)
        row = await self._lock(task_id)
        if row is None or row.status in TERMINAL_TASK_STATUSES:
            return row
        # 失权后，旧执行者的异常和成功响应都不能终结已重新排队或被接管的任务。
        if budget and budget.task_id == row.id and budget.worker_id and budget.worker_id != row.worker_instance_id:
            return row
        if (row.status == TaskStatus.running and (row.execution_state or {}).get('batch_pause')
                and not (cancelled or row.cancel_requested_at or row.target_removed)
                and (error_code == 'batch_paused' or not (error_code or error))):
            # 停止优先于未交付的成功。只复用原已持久化的响应，不接受迟到成果。
            if (row.execution_state or {}).get('request_state') == 'received' and not row.execution_state.get('unvalidated_responses'):
                row.execution_state = {**row.execution_state, 'request_state': 'ready'}
            await self._settle_operation_time(row)
            if await self.requeue_storyboard(task_id, worker_id=row.worker_instance_id):
                return row
        if row.target_removed:
            result = None
            error_code, error = "task_access_denied", "原目标已删除"
        if cancelled or row.cancel_requested_at is not None:
            status = TaskStatus.cancelled
            # 终态会清除原阶段。先取消后丢回执、先丢回执后停止跟踪都不能解除输入保护。
            if (row.target_type == 'canvas_node' and not row.provider_task_id
                    and row.stage in (SUBMISSION_IN_FLIGHT, SUBMISSION_UNKNOWN)):
                row.remote_status = SUBMISSION_UNKNOWN
            if error_code != TASK_TRACKING_INTERRUPTED:
                error_code, error = "task_cancelled", row.cancel_reason or "任务已取消"
        elif error_code or error:
            status = TaskStatus.failed
            error_code = error_code or "execution_failed"
        else:
            if row.status != TaskStatus.running:
                raise ValueError("only running tasks can succeed")
            if row.kind in MEDIA_KINDS:
                outputs = list(await self.db.scalars(select(TaskOutput).where(TaskOutput.task_id == task_id)))
                expected = int((row.input_snapshot.get("operation_input") or {}).get("count", 1))
                if sorted(output.ordinal for output in outputs) != list(range(expected)):
                    raise ValueError("all media outputs must be saved before completing a task")
                if trace_media_output:
                    trace_media_output(row, outputs)
            if deliver is not None:
                await deliver(self.db, row)
            status = TaskStatus.succeeded
        if (row.execution_progress or {}).get('active_since_ms') and row.kind == 'script_simplify':
            root = await operation_owner(self.db, row)
            state = dict(row.execution_progress)
            if root is not row:
                state['layers'] = {**state.get('layers', {}), 'operation': root.execution_progress['layers']['operation']}
            state = analysis_activity(state, root)
            state.pop('active_since_ms')
            self._save_model_state(row, root, state)
        if row.kind in EDITOR_OPERATIONS and "received" in (row.execution_progress or {}):
            row.execution_progress = {key: value for key, value in row.execution_progress.items() if key != "received"}
        save_usage(row)
        if editor_usage := active_editor_usage.get():
            if receipt := editor_usage.receipt(row.id, row.kind, row.execution_progress):
                _save_receipt(row, row.id, receipt.model_dump(mode='json'))
        await self._settle_operation_time(row)
        if (row.execution_progress or {}).get("source_basis"):
            owner = row.input_snapshot["operation_root"]
            root = row if owner == row.id else await self._operation_root(owner)
            save_review(root, row.id, None)
            if error_code != 'execution_progress_invalid':
                finish_source(root, row, result)
        state = row.execution_progress or {}
        if chapter_entry(row) and state.get("receipt"):
            # 结束时固定方案累计，后续重试只调整操作余额和自己的回执。
            await self.db.flush()
            receipt = {**state["receipt"], "plan": await plan_usage(self.db, row.id)}
            row.execution_progress = {**state, "receipt": receipt}
        if status in (TaskStatus.cancelled, TaskStatus.succeeded) and (row.execution_state or {}).get('organization'):
            row.execution_state = {key: value for key, value in row.execution_state.items() if key != 'organization'}
        if error_code != 'execution_progress_invalid' and (row.execution_state or {}).get('unvalidated_responses'):
            row.execution_state = {k: v for k, v in row.execution_state.items() if k != 'unvalidated_responses'}
        was_waiting = row.stage == AWAITING_SOURCE
        if was_waiting and (error_code == "task_access_denied" or status == TaskStatus.cancelled):
            result = {k: v for k, v in (row.result or {}).items() if k != "pending"}
            row.execution_state = {k: v for k, v in (row.execution_state or {}).items()
                                          if k not in ("source_pending", "source_delivery")}
        if error_code != "task_access_denied" and (analysis := (row.execution_state or {}).get('analysis')):
            if status == TaskStatus.failed and 'unprocessed' in analysis:
                result = {**(result or {}), 'unprocessed': analysis['unprocessed'], 'review_pending': True}
            elif status != TaskStatus.failed:
                row.execution_state = {k: v for k, v in row.execution_state.items() if k != 'analysis'}
        if budget and budget.task_id == row.id and budget.source_basis:
            result = {**(result or {}), 'budget': budget.report(error)}
            if budget.questions:
                result['questions'] = budget.questions
            if budget.decisions:
                result['decisions'] = budget.decisions
        row.status = status
        row.stage = "finished"
        row.finished_at = utcnow()
        row.next_poll_at = None
        row.error_code = error_code
        row.error_message = error
        if status == TaskStatus.cancelled and chapter_entry(row):
            # 重启后可能直接终结，按已落盘的计量回执报告，取消时不发布候选。
            if not budget or budget.task_id != row.id:
                budget = ChapterBudget.for_task(row, row.input_snapshot['source_limits']['task']['seconds'])
                root = row if budget.operation_root == row.id else await self.db.get(Task, budget.operation_root)
                self._operation_usage(budget, root.execution_state or {})
            # 取消待答只保留先前已展示的核验记录，不发布迟到的候选。
            row.result = {'budget': budget.report(error)}
            if was_waiting and result and not row.target_removed and 'verified' in result:
                row.result['verified'] = result['verified']
        elif status == TaskStatus.succeeded or status == TaskStatus.failed and result is not None:
            row.result = deepcopy(result)
        if status == TaskStatus.succeeded:
            row.progress = 100
        await self.db.flush()
        if not row.target_removed and status != TaskStatus.succeeded and 'interactive_initial_revision' in row.input_snapshot:
            await self.record_storyboard_outcome(row, error or '分镜生成失败。')
        await self._sync_target(row)
        return row

    async def record_storyboard_application_error(self, task: Task, reason: str) -> None:
        """Attach a save rejection to the completed draft in its terminal transaction."""
        task.result = {**task.result, 'application_error': reason}
        await self.db.flush()

    async def _operation_root(self, task_id):
        # SQLite 不支持 FOR UPDATE，先获取写锁再读共享用量。
        if self.db.get_bind().dialect.name == 'sqlite':
            await self.db.execute(update(Task).where(Task.id == task_id).values(stage=Task.stage))
        return await self._lock(task_id)

    @staticmethod
    def _operation_usage(budget, state):
        """报告和预留均排除当前任务自行计量的时间。"""
        seconds = dict(state.get('operation_seconds', {}))
        budget.operation_used = dict(state.get('operation_usage', {}))
        budget.operation_used['seconds'] = sum(seconds.values()) - seconds.get(budget.task_id, 0)
        return seconds

    async def reserve_operation_time(self, budget, task):
        """先占用当前执行段，恢复同一任务时沿用已预留的截止点。"""
        root = await self._operation_root(budget.operation_root)
        state = root.execution_state or {}
        seconds = self._operation_usage(budget, state)
        available = budget.operation_limits['seconds'] - sum(seconds.values())
        if budget.source_basis:
            # 等待不占用尚未执行的秒数。接续时从操作余量重新划出执行段。
            limit = min(budget.limit_seconds, budget.operation_limits['seconds']
                        - budget.operation_used['seconds'] + budget.previous_task_seconds)
            seconds[task.id] = max(0, limit - budget.previous_task_seconds)
            root.execution_state = {**state, 'operation_seconds': seconds}
            if limit <= budget.previously_used:
                scope = 'operation' if limit < budget.limit_seconds else 'task'
                reason = '操作总预算：执行时间已达上限' if scope == 'operation' else budget.time_error
                raise task_budget.BudgetExceeded(reason, scope, 'seconds')
        elif task.id in seconds:
            limit = seconds[task.id] + (task.execution_state or {}).get('previous_task_seconds', 0)
        else:
            # 同批提取并发时给其他场次留出执行时间。
            if task.target_type == 'storyboard_objects':
                available /= 2
            limit = min(budget.limit_seconds, budget.previously_used + available)
            seconds[task.id] = limit - budget.previously_used
            root.execution_state = {**state, 'operation_seconds': seconds}
        if limit < budget.limit_seconds:
            budget.time_error = '操作总预算：执行时间已达上限'
            if limit <= budget.used_seconds:
                raise task_budget.BudgetExceeded(budget.time_error, 'operation', 'seconds')
            budget.limit_seconds = limit

    async def _recover_claim_time(self, row, boundary):
        """检查点与领取时段取并集。进程中断只能计至最后一次可信更新。"""
        state = row.execution_state or {}
        saved = state.get('used_seconds', 0)
        start = state.get('claim_start_used_seconds')
        elapsed = max(0, (boundary - row.started_at).total_seconds()) if row.started_at else 0
        recovered = max(saved, (saved if start is None else start) + elapsed)
        if chapter_entry(row) and start is not None:
            owner = row.input_snapshot['operation_root']
            root = row if row.id == owner else await self._operation_root(owner)
            shared = root.execution_state or {}
            seconds = dict(shared.get('operation_seconds', {}))
            if row.id in seconds:
                previous = state.get('previous_task_seconds', 0)
                recovered = max(saved, min(recovered, previous + seconds[row.id]))
                seconds[row.id] = recovered - previous
                root.execution_state = {**shared, 'operation_seconds': seconds}
        row.execution_state = {**(row.execution_state or {}), 'used_seconds': recovered,
                                      'claim_start_used_seconds': None}

    async def _settle_operation_time(self, row):
        budget = task_budget.active_budget.get()
        running = budget and budget.task_id == row.id and budget.operation_root
        root_id = budget.operation_root if running else (row.input_snapshot or {}).get('operation_root')
        if not running:
            if chapter_entry(row) and (row.execution_state or {}).get('claim_start_used_seconds') is not None:
                await self._recover_claim_time(row, row.updated_at)
            # 接管或取消没有活跃预算，仍须释放没有发送的后续复查，不注销已发请求。
            if not root_id or not row.input_snapshot.get('plan_storyboard_limits'):
                return
        root = row if row.id == root_id else await self._operation_root(root_id)
        if root is None:
            return
        state = root.execution_state or {}
        if row.target_type == "storyboard_draft":
            save_review(root, row.id, None)
        if row.id in state.get('storyboard_holds', {}):
            holds = dict(state['storyboard_holds'])
            holds.pop(row.id)
            state = dict(state, storyboard_holds=holds)
            root.execution_state = state
        if not running:
            return
        # 同批冻结同一提供方。仅服务级故障阻止后续预留，已发请求仍按原回执结算。
        if budget.provider_unavailable and row.input_snapshot.get('chapter_batch'):
            state = {**state, 'batch_outage': True}
            root.execution_state = state
        # 竞争失败的任务没有写入用量，终态仍须显示其他任务已取得的额度。
        seconds = self._operation_usage(budget, state)
        if row.id in seconds:
            seconds[row.id] = budget.used_seconds - (row.execution_state or {}).get('previous_task_seconds', 0)
            root.execution_state = {**state, 'operation_seconds': seconds}

    async def approve_chapter_dispatch(self, budget, body, output):
        """与原章节预占相同的锁顺序，在提交后才允许真实外发。"""
        root = await self._operation_root(budget.operation_root)
        row = await self._lock(budget.task_id)
        if not root or not row or row.worker_instance_id != budget.worker_id:
            raise HTTPException(409, "章节任务领取已失效")
        if (row.cancel_requested_at or row.status != TaskStatus.running or row.target_removed
                or row.deadline_at and row.deadline_at <= utcnow()):
            raise HTTPException(409, "章节执行权已失效")
        reserve_source(root, row, self.db.access.principal, budget, body, output)

    async def record_chapter_request(self, budget, worker_id, pending, *, organization=None):
        """先提交调用占用，再允许外部请求。迟到响应不得覆盖接管后的任务。"""
        root = await self._operation_root(budget.operation_root) if budget.operation_root else None
        row = await self._lock(budget.task_id)
        inactive = not row or row.worker_instance_id != worker_id or row.status != TaskStatus.running or row.cancel_requested_at
        if inactive and budget.supports_late_usage and pending is False and organization is None:
            if not budget.current_response:
                return False
            # 普通任务锁按当前领取过滤。失权后仅在原租户内锁定调用，禁止走业务保存。
            root = root or await self.db.get(Task, budget.operation_root, with_for_update=True)
            row = row or await self.db.get(Task, budget.task_id, with_for_update=True)
            if root and row:
                settle_late_source(root, row, budget, worker_id)
            return False
        # 原 Worker 在接管后返回时只结算匹配的在途请求。终态和业务写入保持冻结。
        if not row or row.worker_instance_id != worker_id:
            raise ValueError('章节任务已停止')
        if row.status != TaskStatus.running or row.cancel_requested_at:
            # 只补原调用的实耗，终态回执和业务内容不变。授权重试也不得复用迟到内容。
            if (pending is False and budget.current_response and organization is None
                    and (row.execution_state or {}).get('request_state') == 'pending'):
                if root:
                    task_budget.account_operation(root, row, budget, False)
                save_usage(row, budget)
                row.execution_state.update(request_state='received')
                row.execution_state.pop('dispatch_budget', None)
                return False
            raise ValueError('章节任务已停止')
        if budget.tool_value and (budget.source_basis or row.target_type in ("storyboard_organization", "shooting_direction")):
            if row.target_removed or (row.deadline_at and row.deadline_at <= utcnow()):
                raise task_budget.BudgetExceeded("章节执行权已失效")
            # 工具预检不持有事务。提交时与人工决定、改稿及删除串行核实。
            from app.services.chapters.analysis import matches_analysis_basis
            from app.services.directing.errors import AnalysisBasisChanged
            from app.services.studio.project_access import require_chapter

            if row.kind == "shooting_direction":
                from app.services.chapters.plan_direction import verify_direction
                await verify_direction(self.db, row.project_id, row.target_id, row.input_snapshot["task_public_metadata"],
                                       task_id=row.id)
            elif row.target_type == "storyboard_organization":
                from app.services.chapters.source_execution import verify_organization_read
                await verify_organization_read(self.db, row, budget)
            elif row.target_type == "chapter_draft_analysis":
                from app.services.chapters.source_execution import verify_draft_access
                await verify_draft_access(self.db, row, lock=True)
            else:
                chapter = await require_chapter(self.db, row.target_id, "execute", lock=True)
                if not matches_analysis_basis(chapter, row):
                    raise AnalysisBasisChanged("原文分析依据已变化，请核对后重新提交")
            approval, capacity = source_tool_decision(root, row, self.db.access.principal, budget)
            if approval.reason == "exhausted":
                for scope, message in (("task", "任务工具次数已达上限"), ("operation", "操作总预算：工具次数已达上限")):
                    if capacity.checks[scope, "tools"].gap:
                        raise task_budget.BudgetExceeded(message, scope, "tools")
            if approval.reason == "no_followup":
                resources = {"requests": "请求", "input": "输入", "output": "输出"}
                reasons = {"exhausted": "缺口", "protected": "必要复核预留", "verify": "占用待核实"}
                details = "、".join(
                    f"{'任务' if scope == 'task' else '操作'}{resources[key]}{reasons[check.reason]}{check.gap}"
                    for (scope, key), check in sorted(capacity.checks.items()) if check.gap
                )
                raise task_budget.BudgetExceeded(f"工具结果没有后续读取额度：{details}")
            if approval.action != "continue":
                raise task_budget.BudgetExceeded(f"章节工具未获准：{approval.reason}")
            if budget.tool_value == "candidate" and budget.event_progress:
                plan_review(root, row, budget.event_progress)
        if pending is None and root and budget.fact_plan and not budget.tool_value:
            save_review(root, row.id, budget.fact_plan)
        if root and row.target_type == "storyboard_draft" and (pending or budget.tool_value):
            guard_storyboard(root, row, budget, tool=budget.tool_value)
        elif pending and root:
            reserve_review(root, row, budget)
        if pending is False and (row.execution_progress or {}).get("pending_review"):
            state = dict(row.execution_progress)
            step = state.pop("pending_review")
            row.execution_progress = state
            save_review(root, row.id, step)
        if pending is False and budget.source_call:
            settle_source(root, row, budget)
        elif budget.source_basis and organization is None and pending is not None:
            track_source(root, row, "reserved" if pending else None)
        if root and organization is None:
            task_budget.account_operation(root, row, budget, pending)
        if pending and (budget.source_basis or budget.division_input):
            # 仅保存本轮临时估算的增量。最终发送事务写入调用号后不能再据此退款。
            stage = next(k for k, v in budget.usage['stages'].items() if v is budget.stage)
            row.execution_state = {**row.execution_state, 'provisional_request': dict(
                owner=worker_id, stage=stage, estimate=budget.estimate, output=budget.options[budget.output_key])}
        save_usage(row, budget)
        row.execution_state = {**row.execution_state, 'request_state': 'pending' if pending else 'received',
                                      'used_seconds': budget.used_seconds,
                                      'claim_start_used_seconds': budget.previously_used}
        if budget.source_basis or budget.division_input or row.input_snapshot.get("storyboard_limits"):
            # 进程被杀时接管者没有原 Worker 的计量上下文，保留发送事务的两层占用。
            if pending:
                row.execution_state['dispatch_budget'] = budget.report()
            else:
                row.execution_state.pop('provisional_request', None)
                row.execution_state.pop('dispatch_budget', None)
        if organization is not None:
            budget.responses.clear()
            row.execution_state.update(organization=organization, request_state='ready')
        if budget.event_progress:
            row.execution_state['event_progress'] = budget.event_progress
            if pending is None:
                row.execution_state['request_state'] = 'ready'
        if budget.analysis:
            if not budget.event_progress:
                row.execution_state.pop('event_progress', None)
            row.execution_state['analysis'] = deepcopy(budget.analysis)
            if pending is None:
                row.execution_state['request_state'] = 'ready'
        row.execution_state['unvalidated_responses'] = list(budget.responses)
        return True

    async def requeue_unsent_canvas_media(self, task_id: str, worker_id: str | None) -> bool:
        """与外发共用行锁。仅退回仍由旧进程持有的未发送任务，重新领取时复核资格。"""
        row = await self._lock(task_id)
        if not worker_id or not row or row.worker_instance_id != worker_id:
            return False
        if (row.status != TaskStatus.running or row.stage != 'submitting'
                or row.target_type != 'canvas_node' or row.kind not in ('image_generation', 'video_generation')):
            return False
        if row.provider_task_id or (row.execution_progress or {}).get('canvas_unsent_owner') != worker_id:
            return False
        if row.cancel_requested_at:
            await self.finish(task_id, cancelled=True)
        else:
            row.status, row.stage = TaskStatus.queued, 'queued'
            row.worker_instance_id = None
            await self.db.flush()
            await self._sync_target(row)
        return True

    async def interrupt_previous_workers(self, *, worker_id: str) -> int:
        """单 Worker 启动时中断旧本地请求；有远端 ID 的媒体继续查询。"""
        await self.db.execute(update(Task).where(
            Task.status == TaskStatus.queued, Task.worker_instance_id.is_not(None),
            Task.worker_instance_id != worker_id,
        ).values(worker_instance_id=None))
        rows = list(await self.db.scalars(select(Task).where(
            Task.status == TaskStatus.running, Task.stage.not_in((AWAITING_STORYBOARD_ANSWER, AWAITING_SOURCE)),
            or_(Task.worker_instance_id.is_(None), Task.worker_instance_id != worker_id),
            or_(Task.execution_mode == TaskExecutionMode.direct, Task.provider_task_id.is_(None)),
        )))
        for row in rows:
            if row.target_type == 'canvas_node' and row.stage == 'submitting':
                if await self.requeue_unsent_canvas_media(row.id, row.worker_instance_id):
                    continue
            if recoverable_editor(row):
                await self.requeue_simplification(row.id, worker_id=row.worker_instance_id)
                continue
            if await self.requeue_storyboard(row.id, worker_id=row.worker_instance_id, stopped=False):
                continue
            if row.stage in (SUBMISSION_IN_FLIGHT, SUBMISSION_UNKNOWN) and await self.mark_provider_submission_unknown(row.id):
                continue
            await self.finish(row.id, error_code="submission_interrupted" if row.execution_mode == "remote" else "execution_interrupted",
                              error="服务重启，任务已中断，请重新提交")
        return len(rows)

    async def requeue_simplification(self, task_id: str, *, worker_id: str | None) -> None:
        """停机和接管使用相同的恢复检查，禁止从头再次发送编辑请求。"""
        current = await self._lock(task_id)
        if not current or not recoverable_editor(current) or current.status != TaskStatus.running:
            return
        if current.worker_instance_id != worker_id:
            return
        if (current.execution_progress or {}).get('active_since_ms'):
            # 只沿用停机前已持久化的预占或回执时间。
            current.execution_progress = {k: v for k, v in current.execution_progress.items() if k != 'active_since_ms'}
        if current.cancel_requested_at:
            await self.finish(task_id, cancelled=True)
            return
        current.status, current.stage = TaskStatus.queued, RECOVERING_SIMPLIFICATION
        current.worker_instance_id = None
        self._publish_status(current)

    async def _release_unsent_source(self, row):
        """只有本次领取的临时估算仍未通过最终发送核准，才按原增量释放两层占用。"""
        state = row.execution_state
        provisional = state.get('provisional_request')
        if not provisional or provisional['owner'] != row.worker_instance_id:
            return False
        owner = row.input_snapshot['operation_root']
        root = row if owner == row.id else await self._operation_root(owner)
        division = row.target_type == 'storyboard_division' and row.kind == 'directing_divide'
        if division:
            # 最终核准和移除 provisional_request 同事务。已有外发占用时保守停止。
            if any(call['status'] == 'reserved' for call in row.execution_progress.get('calls', {}).values()):
                return False
        else:
            current = root.execution_progress.get('source_pending', {}).get(row.id)
            if not current or current['status'] != 'reserved' or current['call_id'] is not None:
                return False
        budget = ChapterBudget.for_task(row, row.input_snapshot['division_limits']['seconds']
                                        if division else row.input_snapshot['source_limits']['task']['seconds'])
        budget.estimate = provisional['estimate']
        budget.options[budget.output_key] = provisional['output']
        budget.usage = deepcopy(budget.usage)
        budget.stage = budget.usage['stages'][provisional['stage']]
        for usage in (budget.usage, (root.execution_state or {}).get('operation_usage', {})):
            if (usage.get('pending_requests', 0) < 1 or usage.get('pending_input', 0) < budget.estimate
                    or usage.get('pending_output', 0) < provisional['output']):
                return False
        await budget.unsent()
        task_budget.account_operation(root, row, budget, False)
        if not division:
            track_source(root, row, None)
        if (step := row.execution_progress.get('pending_review')):
            row.execution_progress = {k: v for k, v in row.execution_progress.items() if k != 'pending_review'}
            save_review(root, row.id, step)
        save_usage(row, budget)
        row.execution_state = {**row.execution_state, 'request_state': 'ready'}
        row.execution_state.pop('provisional_request')
        row.execution_state.pop('dispatch_budget', None)
        return True

    async def requeue_storyboard(self, task_id: str, *, worker_id: str | None, stopped: bool = True) -> bool:
        """仅在章节任务明确未发或已保存检查点时重新排队。未决调用保留现场，等待用户重试。"""
        row = await self._lock(task_id)
        if row is None or (row.status, row.worker_instance_id) != (TaskStatus.running, worker_id):
            return False
        request_state = (row.execution_state or {}).get('request_state')
        if (row.execution_progress or {}).get('source_basis') and not row.cancel_requested_at:
            owner = row.input_snapshot['operation_root']
            root = row if row.id == owner else await self._operation_root(owner)
            if not root or not consistent_source_usage(root, row):
                await self.finish(row.id, error_code='execution_progress_invalid', error='章节回执与执行累计不一致，已停止恢复')
                return True
        # 原执行者报告传输异常时仍按未知处理，只有启动接管才从持久化核准状态还原。
        if not stopped and request_state == 'pending' and await self._release_unsent_source(row):
            request_state = 'ready'
        if row.cancel_requested_at:
            return False
        if request_state == 'pending':
            if chapter_entry(row):
                await self._recover_claim_time(row, utcnow() if stopped else row.updated_at)
            reason = '模型请求结果未核实，重试可能重复计费，请确认后再重试'
            reserved = row.execution_state.get('dispatch_budget')
            result = dict(budget=dict(reserved, stop_reason=reason)) if reserved else None
            if storyboard_entry(row) and row.result:
                result = {**row.result, **(result or {})}
            await self.finish(task_id, error_code='chapter_request_unknown', error=reason, result=result)
            return True
        interactive_checkpoint = (not ChapterBudget.applies(row) and row.kind == 'directing_storyboard'
                                  and 'interactive_initial_revision' in row.input_snapshot
                                  and (set(row.result or {}) & {'review_draft', 'storyboard_structure'}))
        received = request_state == 'received' and (row.execution_state or {}).get('unvalidated_responses')
        if row.stage == AWAITING_STORYBOARD_ANSWER or (request_state != 'ready' and not interactive_checkpoint and not received):
            return False
        now = utcnow()
        state = row.execution_state or {}
        save_usage(row)
        await self._recover_claim_time(row, now if stopped else row.updated_at)
        self._close_storyboard_tools(row)
        row.status, row.stage = TaskStatus.queued, 'queued'
        row.worker_instance_id = row.started_at = None
        row.deadline_at = now + timedelta(days=1)
        if state.get('batch_pause'):
            row.stage, row.deadline_at = BATCH_PAUSED, None
        self._publish_status(row)
        await self.db.flush()
        return True

    async def expire_tasks(self) -> int:
        """结束超期排队/本地执行，远端跟踪期限由 Poller 最后核对后结束。"""
        rows = list(await self.db.scalars(select(Task).where(
            Task.status.in_([TaskStatus.queued, TaskStatus.running]), Task.deadline_at <= utcnow(),
            or_(Task.status == TaskStatus.queued, Task.execution_mode == TaskExecutionMode.direct,
                Task.provider_task_id.is_(None)),
        )))
        for row in rows:
            if row.stage == SUBMISSION_IN_FLIGHT and await self.mark_provider_submission_unknown(row.id):
                continue
            await self.finish(row.id, error_code="queue_expired" if row.status == TaskStatus.queued else "execution_timeout",
                              error="任务等待或执行超时")
        return len(rows)

    async def _lock(self, task_id: str) -> Task | None:
        """统一取得最新任务行，先 flush 同事务事实，避免覆盖未提交的取消/受理信息。"""
        await self.db.flush()
        stmt = select(Task).where(Task.id == task_id)
        if isinstance(self.db, TenantAsyncSession) and (execution := self.db.access.execution):
            claimed_id, worker_id = execution
            if claimed_id == task_id:
                stmt = stmt.where(Task.worker_instance_id == worker_id)
        return await self.db.scalar(stmt.with_for_update().execution_options(populate_existing=True))


    def _publish_status(self, row: Task) -> None:
        """Save a public status projection in the same transaction as the change."""
        from app.services.task_events import append_task_status
        append_task_status(self.db, row)

    async def _sync_target(self, row: Task, *, delta: str | None = None) -> None:
        """Publish task status and domain updates in the transaction that changes the task."""
        if delta is None:
            self._publish_status(row)
        if row.target_removed:
            return
        if (row.kind == "shooting_direction" and row.status in (TaskStatus.failed, TaskStatus.cancelled)
                and row.input_snapshot.get("agent_input", {}).get("storyboard")):
            # 同一方案前场失败或停止时，后场授权失效。只终结仍在等待的任务。
            metadata = row.input_snapshot["task_public_metadata"]
            # 尚未取得前场镜头的等待不允许串接。避免并发撤回时再互锁扫描其他排队任务。
            if metadata.get("wait_for_scene") and not row.input_snapshot["agent_input"]["storyboard"].get("predecessor"):
                return
            reference = Task.input_snapshot["task_public_metadata"]
            waiting = await self.db.scalars(select(Task).where(
                Task.project_id == row.project_id, Task.target_id == row.target_id, Task.kind == row.kind,
                Task.status == TaskStatus.queued, Task.stage == WAITING_PLAN_STORYBOARD,
                reference["chapter_id"].as_string() == metadata["chapter_id"],
                reference["wait_for_scene"].as_string() == metadata["target"]).with_for_update())
            for child in waiting:
                await self.finish(child.id, error_code="previous_scene_stopped",
                                  error="前场任务失败或停止，请手动补齐后重新授权")
        elif row.target_type == 'storyboard_clues' and row.status in TERMINAL_TASK_STATUSES:
            # 分析失败也释放逐场提取，保留各自冻结的本场原文。
            waiting = await self.db.scalars(select(Task).where(
                Task.project_id == row.project_id, Task.status == TaskStatus.queued, Task.stage == WAITING_CLUES,
                Task.input_snapshot['clue_task'].as_string() == row.id).with_for_update())
            for child in waiting:
                child.stage = 'queued'
                self._publish_status(child)
        elif row.target_type == 'storyboard_objects' and row.status in TERMINAL_TASK_STATUSES:
            if parent_id := row.input_snapshot.get('organization_task'):
                parent = await self._lock(parent_id)
                if parent and parent.stage == WAITING_EXTRACTIONS:
                    scene = row.input_snapshot['agent_input']['sequence_id']
                    parent.result = {**(parent.result or {}), scene: row.id}
                    if set(parent.result) == set(parent.input_snapshot['agent_input']['scenes']):
                        parent.stage = 'queued'
                        self._publish_status(parent)
        elif row.target_type == 'canvas_node':
            from app.services.generation_canvas.settlement import sync_task_fact
            await sync_task_fact(self.db, row, delta=delta)
        elif row.kind == CANVAS_MEDIA_PROCESSING and row.status in TERMINAL_TASK_STATUSES:
            from app.services.generation_canvas.events import append_event, event_head, lock_event_canvas
            from app.models.generation_canvas import CanvasEventHead
            canvas_id = row.input_snapshot['canvas_id']
            if await self.db.get(CanvasEventHead, canvas_id):
                await lock_event_canvas(self.db, canvas_id)
                await append_event(self.db, await event_head(self.db, canvas_id), 'processor.updated',
                                   payload={'card_id': row.input_snapshot['card_id']})
        elif row.target_type == "experiment_session" and row.kind in MEDIA_KINDS:
            from app.services.studio.media_receipts import publish_media_fact
            await publish_media_fact(self.db, row.id, row.target_id)
        elif row.target_type == "experiment_session" and row.input_snapshot.get("agent_output_version") is not None:
            from app.services.studio.experiment_messages import publish_analysis_task_message
            await publish_analysis_task_message(self.db, row.id, row.target_id)

    async def append_canvas_text(self, task_id: str, delta: str, *, field: str = TEXT_CHAT_PUBLIC_FIELD) -> bool:
        """Commit a canvas text batch and its canvas projection under the task lock."""
        return await self.append_public_text(task_id, delta, field=field, canvas=True)

    async def append_public_text(self, task_id: str, delta: str, *, field: str, canvas: bool = False) -> bool:
        """Write a batch only for the admitted public text field."""
        row = await self._lock(task_id)
        if row is None or row.status != TaskStatus.running or row.cancel_requested_at is not None:
            if row is not None and row.status == TaskStatus.running and row.cancel_requested_at is not None:
                await self.finish(task_id, cancelled=True)
            return False
        if canvas and row.target_type != 'canvas_node':
            raise ValueError('stream target is not a canvas node')
        if not canvas and row.public_text_field != field:
            raise ValueError('stream field was not admitted for public output')
        if row.stage != 'generating':
            row.stage = 'generating'
            self._publish_status(row)
        if row.public_text_field == field:
            from app.services.task_events import append_task_event
            append_task_event(self.db, row, TASK_TEXT_DELTA_EVENT, {"field": field, "delta": delta})
        await self.db.flush()
        if canvas:
            await self._sync_target(row, delta=delta)
        return True
