"""任务只读查询：生命周期只取 tasks，媒体结果只取 task_outputs 与 files。"""

from __future__ import annotations

from collections import defaultdict
from base64 import urlsafe_b64decode, urlsafe_b64encode
from datetime import UTC, datetime, timedelta
import json

from fastapi import HTTPException
from sqlalchemy import and_, case, or_, select
from sqlalchemy.orm import aliased

from app.core.permissions import PermissionUnavailable
from app.core.tenant_access import TenantAsyncSession
from app.core.contracts.generation import APPEARANCE_IMAGE_TARGETS
from app.core.contracts.task import TASK_MEDIA_OUTPUT_EVENT, TASK_STATUS_EVENT, TASK_TEXT_DELTA_EVENT, TASK_TRACKING_INTERRUPTED, TERMINAL_TASK_STATUSES
from app.core.contracts.task_presentation import default_task_presentation
from app.core.contracts.generation_delivery import DeliveredArtifact, GenerationDeliveryResult
from app.models.studio import Character
from app.models.task import Task, TaskEvent, TaskInput, TaskOutput
from app.schemas.studio.files import FileTaskLocation
from app.services.chapters.analysis_order import analysis_order
from app.services.studio.asset_access import require_asset_scope
from app.services.task_visibility import PORTRAIT_SLOTS, TARGET_COLUMNS, TaskRead, task_reads
from app.models.approval import ApprovalDecision
from app.models.canvas_generation_approval import CanvasGenerationApproval
from app.services.task_sources import resolve_task_sources
from app.services.task_service import AUTO_CHECK_DISPATCH, MEDIA_KINDS, SUBMISSION_UNKNOWN, plan_usage, usage_projection
from app.models.studio_prompts_files_timeline import FileItem
from app.schemas.task import StageUsage, RemoteCancellationStatus, TaskListItemRead, TaskOutputRead, TaskPageRead, TaskResultRead, TaskStatusRead, TaskOutputHistoryRead, TaskOutputPageRead, ActorImageParametersRead, TaskPartialResultRead


# 列表不加载大输入、文本结果、供应商响应或错误正文。
_VIEW_COLUMNS = (
    Task.id, Task.kind, Task.title, Task.target_type, Task.target_id, Task.project_id,
    Task.status, Task.stage, Task.progress, Task.cancel_requested_at,
    Task.provider_task_id, Task.remote_status,
    Task.started_at, Task.finished_at, Task.created_at, Task.updated_at, Task.public_text_field, Task.retry_of_task_id,
)


def timestamp(value: datetime | None) -> float | None:
    """数据库无时区值统一按 UTC 解释，避免随服务器时区改变耗时。"""
    return value.replace(tzinfo=UTC).timestamp() if value is not None else None


def remote_cancellation_view(row) -> RemoteCancellationStatus | None:
    """区分本地取消和供应商回执，仅暴露公开状态。"""
    if row.remote_status == "cancelled":
        return "confirmed"
    if row.remote_status == "cancel_accepted" and row.status == "running":
        return "accepted"
    if row.remote_status == "cancel_unsupported":
        return "unsupported"
    if row.remote_status == "cancel_rejected":
        return "rejected"
    if row.cancel_requested_at and row.provider_task_id:
        return "requested" if row.status == "running" else "unconfirmed"
    return None


def status_view(row) -> TaskStatusRead:
    """从任务行或轻量投影生成状态，不维护独立缓存状态。"""
    start = timestamp(row.started_at)
    end = timestamp(row.finished_at) or datetime.now(UTC).timestamp()
    supported_events = [TASK_STATUS_EVENT]
    if row.kind in MEDIA_KINDS:
        supported_events.append(TASK_MEDIA_OUTPUT_EVENT)
    if row.public_text_field:
        supported_events.append(TASK_TEXT_DELTA_EVENT)
    return TaskStatusRead(
        supported_events=supported_events,
        task_id=row.id, status=row.status, stage=row.stage, progress=row.progress,
        cancel_requested=row.cancel_requested_at is not None,
        remote_cancellation=remote_cancellation_view(row),
        cancel_requested_at_ts=timestamp(row.cancel_requested_at),
        started_at_ts=start, finished_at_ts=timestamp(row.finished_at),
        retry_of_task_id=row.retry_of_task_id,
        elapsed_ms=max(0, int((end - start) * 1000)) if start is not None else None,
    )


def _utc_naive(value: datetime) -> datetime:
    """查询时间统一到数据库的 UTC 无时区表示。"""
    return value.astimezone(UTC).replace(tzinfo=None) if value.tzinfo else value


def _decode_cursor(cursor: str) -> tuple[datetime, str]:
    """拒绝损坏或过大的游标，不把游标内容拼接为 SQL。"""
    try:
        if len(cursor) > 512:
            raise ValueError("cursor too long")
        date, task_id = json.loads(urlsafe_b64decode(cursor.encode()).decode())
        if not isinstance(task_id, str) or not 0 < len(task_id) <= 64:
            raise ValueError("invalid task id")
        return _utc_naive(datetime.fromisoformat(date)), task_id
    except (ValueError, TypeError, UnicodeError) as error:
        raise HTTPException(status_code=422, detail="invalid_task_cursor") from error


def _appearance_input_state():
    """补交仍须读取输入。取回或重试受理后，原输入由带有同一引用的后继任务接管。"""
    output = select(TaskOutput.task_id).where(TaskOutput.task_id == Task.id)
    child = aliased(Task)
    # 外层也是 TaskInput，后继的引用必须由不同记录证明。
    child_input = aliased(TaskInput)
    transferred = select(child.id).join(child_input, child_input.task_id == child.id).where(
        child.retry_of_task_id == Task.id, child_input.file_id == TaskInput.file_id,
    ).exists()
    return case(
        (output.where(TaskOutput.delivery_status.is_(None)).exists(), "unknown"),
        (output.where(TaskOutput.delivery_status == "conflicted").exists(), "recoverable"),
        (or_(output.exists(), Task.status == "cancelled", transferred), "history"),
        (Task.error_code.in_(("archive_expired", "archive_missing")), "history"),
        (or_(Task.remote_status == "succeeded",
             Task.input_snapshot["archive_source"].as_string().is_not(None),
             select(TaskEvent.task_id).where(
                 TaskEvent.task_id == Task.id, TaskEvent.type == TASK_STATUS_EVENT,
                 TaskEvent.payload["stage"].as_string() == "saving",
             ).exists()), "recoverable"),
        (and_(Task.error_code.in_(("generation_rejected", "provider_failed")),
              Task.input_snapshot["candidate_view"]["edit_source"].as_string().is_not(None)), "history"),
        (Task.error_code.in_(("generation_rejected", "provider_failed")), "recoverable"),
        else_="unknown",
    )


def task_file_state(relation=None):
    """查询和释放保护共用的文件依赖状态。执行中断不证明外部调用已结束。"""
    uncertain = or_(
        Task.stage == SUBMISSION_UNKNOWN,
        Task.remote_status == SUBMISSION_UNKNOWN,
        Task.error_code.in_([TASK_TRACKING_INTERRUPTED, SUBMISSION_UNKNOWN, "execution_interrupted",
                             "execution_timeout", "submission_interrupted", "chapter_request_unknown"]),
        and_(Task.status == "cancelled", Task.provider_task_id.is_not(None),
             or_(Task.remote_status.is_(None), Task.remote_status.not_in(["cancelled", "failed", "succeeded"]))),
    )
    # 候选归档后仍能按原任务重新采用，正式成员另按图片位置计数。
    retained = []
    candidate = and_(Task.target_type.in_(APPEARANCE_IMAGE_TARGETS), Task.status.in_(TERMINAL_TASK_STATUSES))
    if relation is TaskOutput:
        retained = [
            (and_(candidate, TaskOutput.delivery_status.is_(None)), "unknown"),
            (and_(candidate, TaskOutput.delivery_status != "published"), "recoverable"),
        ]
    elif relation is TaskInput:
        retained = [(candidate, _appearance_input_state())]
    return case(
        (uncertain, "unknown"),
        *retained,
        (Task.status.in_(TERMINAL_TASK_STATUSES), "history"),
        (Task.stage == "saving", "pending"),
        else_=Task.status,
    )


class TaskQueries:
    """统一的只读投影；调用方不能通过此对象改变任务状态。"""

    def __init__(self, db: TenantAsyncSession):
        """使用当前短查询会话。"""
        if not isinstance(db, TenantAsyncSession):
            raise PermissionUnavailable
        self.db = db

    async def file_locations(self, file_id: str) -> tuple[list[FileTaskLocation], str | None]:
        """按实际任务目标授权。共享进度不授予查看输入或未发布成果的资格。"""
        locations, generated, _ = await self.files_locations({file_id})
        return locations[file_id], generated.get(file_id)

    async def files_locations(self, file_ids):
        """批量按任务授权，未能完整读取的关联只能用于阻止错误的闲置判断。"""
        links = defaultdict(dict)
        for relation, role in ((TaskInput, "input"), (TaskOutput, "output")):
            query = select(relation.task_id, relation.file_id, task_file_state(relation).label("state")).outerjoin(
                Task, Task.id == relation.task_id,
            ).where(relation.file_id.in_(file_ids))
            if role == "output":
                query = query.add_columns(TaskOutput.delivery_status)
            for row in await self.db.execute(query):
                key = (row.file_id, role)
                published = role == "output" and row.delivery_status == "published"
                previous = links[row.task_id].get(key)
                # 同一原件有多个输出登记时保留已发布的可见性，依赖状态冲突时不能降为历史。
                state = "unknown" if previous and previous[1] != row.state else row.state
                links[row.task_id][key] = (published or bool(previous and previous[0]), state)
        locations, generated = defaultdict(list), defaultdict(list)
        incomplete = set()
        if links:
            rows = (await self.db.execute(select(
                *TARGET_COLUMNS, Task.kind,
            ).where(Task.id.in_(links.keys())).order_by(Task.created_at.desc(), Task.id))).all()
            reads = await task_reads(self.db, rows)
            for row in rows:
                access = reads.get(row.id)
                for (file_id, role), (published, state) in links.pop(row.id).items():
                    if access != TaskRead.PRIVATE and not (access == TaskRead.SHARED and published):
                        incomplete.add(file_id)
                        continue
                    locations[file_id].append(FileTaskLocation(task_id=row.id, role=role, state=state))
                    if role == "output" and row.kind in MEDIA_KINDS:
                        generated[file_id].append(row.id)
            incomplete.update(key for missing in links.values() for key, _ in missing)
        return locations, {key: tasks[0] for key, tasks in generated.items() if len(tasks) == 1}, incomplete

    async def list(
        self, *, statuses: list[str] | None = None, task_kind: str | None = None,
        target_type: str | None = None, target_id: str | None = None, project_id: str | None = None,
        created_from: datetime | None = None, created_before: datetime | None = None,
        recent_seconds: int | None = None, cursor: str | None = None, limit: int = 50,
    ) -> TaskPageRead:
        """历史默认不截断时间；活动面板可显式请求活动任务加最近终态。"""
        if not 1 <= limit <= 100:
            raise HTTPException(status_code=422, detail="invalid_task_page_size")
        if created_from is not None and created_before is not None and _utc_naive(created_from) >= _utc_naive(created_before):
            raise HTTPException(status_code=422, detail="invalid_task_date_range")
        stmt = select(
            *_VIEW_COLUMNS, Task.target_removed, Task.input_snapshot["target_parent_id"].as_string().label("target_parent_id"),
        ).where(Task.kind != AUTO_CHECK_DISPATCH)
        for column, value in ((Task.kind, task_kind), (Task.target_type, target_type),
                              (Task.target_id, target_id), (Task.project_id, project_id)):
            if value is not None:
                stmt = stmt.where(column == value)
        if statuses is not None:
            stmt = stmt.where(Task.status.in_(statuses))
        if created_from is not None:
            stmt = stmt.where(Task.created_at >= _utc_naive(created_from))
        if created_before is not None:
            stmt = stmt.where(Task.created_at < _utc_naive(created_before))
        if recent_seconds is not None:
            cutoff = datetime.now(UTC).replace(tzinfo=None) - timedelta(seconds=recent_seconds)
            stmt = stmt.where(or_(Task.status.in_(["queued", "running"]), Task.finished_at >= cutoff))
        order = None
        if target_type in ('chapter_analysis', 'chapter_draft_analysis') and target_id:
            order = await analysis_order(self.db, target_type, target_id, project_id)
        if cursor is not None:
            created_at, task_id = _decode_cursor(cursor)
            earlier = Task.id < task_id
            if order is not None:
                # 继续接受原来的时间与 ID 游标，按同一目标重新取得边界序号。
                boundary = select(order).where(
                    Task.id == task_id, Task.created_at == created_at,
                    Task.target_type == target_type, Task.target_id == target_id)
                if project_id is not None:
                    boundary = boundary.where(Task.project_id == project_id)
                allowed = await self._reads(boundary)
                if allowed is None or task_id in allowed:
                    position = await self.db.scalar(boundary)
                    if position is not None:
                        earlier = or_(order < position, and_(order == position, earlier))
            stmt = stmt.where(or_(Task.created_at < created_at, and_(Task.created_at == created_at, earlier)))
        reads = await self._reads(stmt, portrait_history=True)
        stmt = stmt.where(Task.id.in_(reads))
        stmt = stmt.order_by(Task.created_at.desc())
        if order is not None:
            stmt = stmt.order_by(order.desc())
        rows = (await self.db.execute(stmt.order_by(Task.id.desc()).limit(limit + 1))).all()
        sources = await resolve_task_sources(self.db, [
            row for row in rows[:limit] if not row.target_removed and reads[row.id] != TaskRead.LEGACY
        ])
        items = [TaskListItemRead(
            source=sources.get(row.id),
            **self._status(row, reads).model_dump(), task_kind=row.kind,
            title=row.title if reads[row.id] == TaskRead.PRIVATE else row.kind,
            target_type=row.target_type, target_id=row.target_id, project_id=row.project_id,
            created_at_ts=timestamp(row.created_at), updated_at_ts=timestamp(row.updated_at),
        ) for row in rows[:limit]]
        next_cursor = None
        if len(rows) > limit:
            last = rows[limit - 1]
            next_cursor = urlsafe_b64encode(json.dumps([last.created_at.isoformat(), last.id]).encode()).decode()
        return TaskPageRead(items=items, next_cursor=next_cursor)

    async def _reads(self, stmt, *, portrait_history=False):
        """在分页和投影前按真实目标核实可见范围。"""
        candidates = stmt.with_only_columns(*TARGET_COLUMNS, maintain_column_froms=True)
        return await task_reads(self.db, (await self.db.execute(candidates)).unique().all(), portrait_history=portrait_history)

    @staticmethod
    def _status(row, reads):
        view = status_view(row)
        if reads[row.id] != TaskRead.PRIVATE:
            view.retry_of_task_id = None
            view.supported_events = []
        return view

    async def asset_image_parameters(self, entity_type: str, entity_id: str, image_id: int) -> ActorImageParametersRead | None:
        """只读匹配同类别、同对象的当前文件来源，不补齐历史参数。"""
        from app.services.studio.entity_specs import entity_spec  # pylint: disable=import-outside-toplevel

        if entity_type not in {"actor", "character", "scene", "prop", "costume"}:
            raise HTTPException(status_code=422, detail="Unsupported asset type")
        spec = entity_spec(entity_type)
        asset = await self.db.get(spec.model, entity_id)
        if asset is None or asset.id != entity_id:
            raise HTTPException(404, "Asset image not found")
        try:
            await require_asset_scope(self.db, asset.project_id, "read")
        except HTTPException as exc:
            if exc.status_code not in {403, 404}:
                raise
            raise HTTPException(404, "Asset image not found") from exc
        image = await self.db.get(spec.image_model, image_id)
        if image is None or getattr(image, spec.id_field) != entity_id:
            raise HTTPException(status_code=404, detail="Asset image not found")
        if not image.file_id:
            return None
        source = and_(Task.target_type == f"{entity_type}_image_slot",
                      Task.input_snapshot["target_parent_id"].as_string() == entity_id)
        if entity_type == "actor":
            # 候选可早于演员存在，补图也可另行采用。按当前成员的原件及范围查回，再核原任务私有读取权。
            candidate_type = "appearance_candidate" if asset.project_id else "library_appearance_candidate"
            source = or_(source, and_(Task.project_id == asset.project_id, or_(
                and_(Task.target_type == "actor_portrait", Task.status.in_(TERMINAL_TASK_STATUSES)),
                Task.target_type == candidate_type,
            )))
        task = await self.db.scalar(select(Task).join(TaskOutput, TaskOutput.task_id == Task.id).where(
            TaskOutput.file_id == image.file_id, Task.kind == "image_generation", source,
        ).order_by(Task.created_at.desc(), Task.id.desc()).limit(1))
        if task is None:
            return None
        reads = await self._reads(select(Task.id).where(Task.id == task.id))
        if reads.get(task.id) != TaskRead.PRIVATE:
            return None
        snapshot = task.input_snapshot or {}
        if task.target_type in APPEARANCE_IMAGE_TARGETS:
            view = snapshot.get("candidate_view") or {}
            prompt = snapshot["execution_prompt"]
            return ActorImageParametersRead(
                task_id=task.id, created_at_ts=timestamp(task.created_at), model_name=snapshot.get("model_name"),
                view_angle=view.get("angle"), reference_count=len(snapshot.get("candidate_purposes") or []),
                execution_prompt=prompt, parameters={"edit_instruction": prompt} if view.get("edit_source") else {},
            )
        audit = snapshot.get("asset_prompt_audit")
        audit = audit if isinstance(audit, dict) else {}
        variables = audit.get("variables")
        variables = variables if isinstance(variables, dict) else {}
        keys = {"framing_instruction", "background_instruction", "lighting_instruction", "visible_detail_instruction",
                "negative_prompt", "additional_instruction", "edit_instruction", "preserve_instruction"}
        parameters = {key: value for key, value in variables.items() if key in keys and isinstance(value, str) and value}
        references = audit.get("reference_file_ids")
        return ActorImageParametersRead(
            task_id=task.id, created_at_ts=timestamp(task.created_at),
            model_name=snapshot.get("model_name") if isinstance(snapshot.get("model_name"), str) else None,
            view_angle=variables.get("view_angle") if isinstance(variables.get("view_angle"), str) else None,
            reference_count=len(references) if isinstance(references, list) else None,
            execution_prompt=snapshot.get("execution_prompt") if isinstance(snapshot.get("execution_prompt"), str) else None,
            parameters=parameters,
        )

    async def outputs(
        self, *, target_type: str, target_id: str, cursor: str | None = None, limit: int = 100,
    ) -> TaskOutputPageRead:
        """查询业务目标的可用媒体候选，不载入任务输入或复制采用状态。"""
        if not 1 <= limit <= 100:
            raise HTTPException(status_code=422, detail="invalid_task_page_size")
        stmt = select(TaskOutput, FileItem.type, Task.created_at).join(
            Task, Task.id == TaskOutput.task_id,
        ).join(FileItem, FileItem.id == TaskOutput.file_id).where(
            Task.target_type == target_type, Task.target_id == target_id,
            Task.status.in_(TERMINAL_TASK_STATUSES),
            FileItem.delete_requested_at.is_(None), FileItem.deleted_at.is_(None),
        )
        if cursor:
            try:
                if len(cursor) > 512:
                    raise ValueError("cursor too long")
                date, task_id, ordinal = json.loads(urlsafe_b64decode(cursor.encode()).decode())
                if (not isinstance(task_id, str) or not 0 < len(task_id) <= 64
                        or not isinstance(ordinal, int) or isinstance(ordinal, bool) or ordinal < 0):
                    raise ValueError("invalid output cursor")
                date = _utc_naive(datetime.fromisoformat(date))
            except (ValueError, TypeError, UnicodeError) as error:
                raise HTTPException(status_code=422, detail="invalid_task_cursor") from error
            stmt = stmt.where(or_(
                Task.created_at < date,
                and_(Task.created_at == date, Task.id < task_id),
                and_(Task.created_at == date, Task.id == task_id, TaskOutput.ordinal > ordinal),
            ))
        reads = await self._reads(stmt)
        stmt = stmt.where(or_(
            Task.id.in_([key for key, level in reads.items() if level == TaskRead.PRIVATE]),
            and_(Task.id.in_([key for key, level in reads.items() if level == TaskRead.SHARED]),
                 TaskOutput.delivery_status == "published"),
        ))
        rows = (await self.db.execute(stmt.order_by(
            Task.created_at.desc(), Task.id.desc(), TaskOutput.ordinal,
        ).limit(limit + 1))).all()
        items = [TaskOutputHistoryRead(
            task_id=output.task_id, ordinal=output.ordinal, file_id=output.file_id, media_type=media_type,
            created_at_ts=timestamp(created_at), delivery_status=output.delivery_status,
            delivery_reason=output.delivery_reason if reads[output.task_id] == TaskRead.PRIVATE else None,
        ) for output, media_type, created_at in rows[:limit]]
        next_cursor = None
        if len(rows) > limit:
            output, _, created_at = rows[limit - 1]
            next_cursor = urlsafe_b64encode(json.dumps([created_at.isoformat(), output.task_id, output.ordinal]).encode()).decode()
        return TaskOutputPageRead(items=items, next_cursor=next_cursor)

    async def status(self, task_id: str) -> TaskStatusRead:
        """共享进度不授予事件订阅权。"""
        status, _ = await self.event_head(task_id, progress_only=True)
        return status

    async def event_head(self, task_id: str, *, progress_only=False) -> tuple[TaskStatusRead, int]:
        """文本和媒体事件可能包含未采用内容，限原发起人。"""
        stmt = select(*_VIEW_COLUMNS, Task.event_cursor).where(Task.id == task_id)
        reads = await self._reads(stmt)
        if (task_id not in reads or not progress_only and reads[task_id] != TaskRead.PRIVATE):
            raise HTTPException(404, "Task not found")
        row = (await self.db.execute(stmt)).first()
        if row is None or row.id != task_id:
            raise HTTPException(404, "Task not found")
        return self._status(row, reads), row.event_cursor

    async def result(self, task_id: str) -> TaskResultRead:
        """返回文本结果及已保存媒体；失败或取消也能查看部分输出。"""
        results = await self.results([task_id])
        if task_id not in results:
            raise HTTPException(status_code=404, detail="Task not found")
        result = results[task_id]
        if result.operation_key == 'shooting_direction' and (result.metadata or {}).get('plan_id'):
            from app.services.chapters.plan_direction import review_direction
            await review_direction(self.db, task_id, result.metadata)
        if result.usage and result.usage.plan is None:
            result.usage.plan = StageUsage(**await plan_usage(self.db, task_id))
        return result

    async def results(self, task_ids: list[str]) -> dict[str, TaskResultRead]:
        """批量投影消息关联任务，查询次数不随消息数增加。"""
        if not task_ids:
            return {}
        candidates = (await self.db.execute(select(
            *TARGET_COLUMNS, Task.operation_source,
            Task.status, Task.stage, Task.progress, Task.cancel_requested_at,
            Task.started_at, Task.finished_at, Task.kind, Task.result, Task.provider_task_id, Task.remote_status,
            Task.error_code, Task.error_message, Task.public_text_field, Task.retry_of_task_id,
            Task.input_snapshot["agent_output_version"].as_integer().label("agent_output_version"),
            usage_projection().label("usage"),
            Task.input_snapshot["analysis_basis"].as_string().label("analysis_basis"),
            Task.input_snapshot["task_public_metadata"].label("public_metadata"),
            Task.input_snapshot["task_result_presentation"].label("presentation"),
        ).where(Task.id.in_(task_ids)))).all()
        reads = await task_reads(self.db, candidates, portrait_history=True)
        tasks = [row for row in candidates if row.id in task_ids and reads.get(row.id) == TaskRead.PRIVATE]
        summaries = [row for row in candidates if row.id in task_ids and reads.get(row.id) in {TaskRead.SHARED, TaskRead.LEGACY}]
        private = [row.id for row in tasks]
        shared = [row.id for row in summaries if reads[row.id] == TaskRead.SHARED]
        rows = (await self.db.execute(select(
            TaskOutput.task_id, TaskOutput.ordinal, FileItem.id.label("file_id"), FileItem.type,
            FileItem.deleted_at, TaskOutput.delivery_status, TaskOutput.delivery_reason,
        ).join(
            FileItem, FileItem.id == TaskOutput.file_id,
        ).where(or_(
            TaskOutput.task_id.in_(private),
            and_(TaskOutput.task_id.in_(shared), TaskOutput.delivery_status == "published"),
        )).order_by(TaskOutput.ordinal))).all()
        grouped: dict[str, list] = {}
        for row in rows:
            grouped.setdefault(row.task_id, []).append(row)
        interrupted = {task.id: task.public_text_field for task in tasks if task.public_text_field
                       and task.status in {"failed", "cancelled"}}
        partial = {}
        if interrupted:
            deltas = await self.db.execute(select(TaskEvent.task_id, TaskEvent.payload).where(
                TaskEvent.task_id.in_(interrupted), TaskEvent.type == TASK_TEXT_DELTA_EVENT,
            ).order_by(TaskEvent.task_id, TaskEvent.cursor))
            pieces: dict[str, list[str]] = {}
            for task_id, payload in deltas:
                pieces.setdefault(task_id, []).append(payload["delta"])
            partial = {task_id: TaskPartialResultRead(field=interrupted[task_id], text="".join(text))
                       for task_id, text in pieces.items()}
        results = {task.id: _result_view(task, grouped.get(task.id, []), partial.get(task.id)) for task in tasks}
        # 只为获准查看原输入的发起人投影业务字段，不返回执行配置或凭据。
        from app.services.studio.asset_task_access import mark_changed_analysis
        await mark_changed_analysis(self.db, tasks, results)
        portraits = {task.id: task for task in tasks if task.target_type in PORTRAIT_SLOTS}
        if portraits:
            await _portrait_history(self.db, portraits, results)
        look_ids = [task.id for task in tasks if task.target_type == "character_look_image_slot"]
        if look_ids:
            from app.services.studio.look_generation import private_look_bases
            async for task_id, basis in private_look_bases(self.db, look_ids):
                results[task_id].look_basis = basis
        candidate_ids = [task.id for task in tasks if task.target_type in APPEARANCE_IMAGE_TARGETS]
        if candidate_ids:
            # 同步图片在收到生成结果后才进入 saving。终态会覆盖 stage，失败码也可能与提交失败共用。
            missing = [key for key in candidate_ids if not grouped.get(key) and results[key].status in TERMINAL_TASK_STATUSES]
            saving, children = await _image_recovery(self.db, missing)
            candidate_inputs: dict[str, list] = {}
            for item in await self.db.execute(select(TaskInput.task_id, TaskInput.ordinal, TaskInput.file_id).where(
                    TaskInput.task_id.in_(candidate_ids), TaskInput.role_path == "references").order_by(TaskInput.ordinal)):
                candidate_inputs.setdefault(item.task_id, []).append(item)
            basis = (await self.db.execute(select(
                Task.provider_task_id, Task.remote_status, Task.input_snapshot["archive_source"].as_string().label("archive_source"),
                Task.input_snapshot["portrait_basis"].label("portrait_basis"),
                Task.input_snapshot["model_id"].as_string().label("model_id"),
                Task.input_snapshot["candidate_actor"].label("candidate_actor"),
                Task.input_snapshot["candidate_view"].label("candidate_view"),
                Task.input_snapshot["candidate_purposes"].label("purposes"),
                Task.id, Task.project_id, Task.target_type, Task.target_id, Task.input_snapshot["execution_prompt"].as_string().label("prompt"),
                Task.input_snapshot["model_name"].as_string().label("model_name"),
                Task.input_snapshot["operation_input"].label("parameters"),
                Task.input_snapshot["candidate_appearance"].as_string().label("appearance"),
                Task.input_snapshot["source_character_id"].as_string().label("source_id"), Task.created_at,
            ).where(Task.id.in_(candidate_ids)))).all()
            # 仅向可查看原输入的用户提示仍属于本项目、且在任务创建时已存在的角色。
            source_ids = {row.source_id for row in basis if row.source_id}
            sources = {item.id: item for item in await self.db.execute(select(
                Character.id, Character.project_id, Character.created_at, Character.name,
            ).where(Character.id.in_(source_ids)))} if source_ids else {}
            from app.services.studio.portrait_comparison import portrait_changes
            changes = await portrait_changes(self.db, basis)
            for row in basis:
                source = sources.get(row.source_id)
                available = source and source.project_id == row.project_id and source.created_at <= row.created_at
                view = dict(row.candidate_view or {})
                direction = view.pop("direction", None)
                edit_source = view.pop("edit_source", None)
                creation = view.pop("creation_id", None)
                view.pop("submitted_ns", None)
                portrait = {}
                if row.target_type == "actor_portrait":
                    from app.services.studio.portrait_delivery import portrait_request_id
                    portrait["portrait_actor_id"] = row.target_id
                    if row.id in changes:
                        portrait["portrait_changes"] = changes[row.id]
                    for output in results[row.id].outputs:
                        if output.delivery_status == "published":
                            portrait["portrait_request_id"] = str(portrait_request_id(row.id, output.ordinal))
                external = None
                if row.archive_source:
                    external = "succeeded"
                elif row.remote_status in {"succeeded", "failed"}:
                    external = row.remote_status
                elif row.id in saving:
                    external = "succeeded"
                elif row.provider_task_id:
                    external = "accepted"
                results[row.id].metadata = {"appearance_candidate": {
                    **({"external_status": external} if external else {}),
                    **({"archive_source": row.archive_source} if row.archive_source else {}),
                    **({"can_retrieve": True} if row.archive_source or row.provider_task_id and external == "succeeded" else {}),
                    **({"retry_task_id": children[row.id]} if row.id in children else {}),
                    **portrait,
                    **({"direction": direction, "model_id": row.model_id} if direction else {}),
                    **({"edit_source": edit_source} if edit_source else {}),
                    **({"creation_id": creation, "batch_id": view["batch_id"]} if creation else {}),
                    **({"actor": row.candidate_actor} if row.candidate_actor else {}),
                    **({"view": view} if view and (view["total"] > 1 or view["angle"] != "UNKNOWN") else {}),
                    "source_character_id": row.source_id, "source_character_name": source.name if available else None,
                    "project_id": row.project_id, "appearance": row.appearance or row.prompt,
                    "execution_prompt": row.prompt, "model_name": row.model_name,
                    "references": [{"file_id": item.file_id, "purpose": row.purposes[item.ordinal]}
                                   for item in candidate_inputs.get(row.id, []) if row.purposes and item.ordinal < len(row.purposes)],
                    "target_ratio": row.parameters.get("target_ratio"), "count": row.parameters["count"],
                }}
        for row in summaries:
            results[row.id] = TaskResultRead(
                **self._status(row, reads).model_dump(), initiator_user_id=row.initiator_user_id,
                operation_source=row.operation_source, outputs=[TaskOutputRead(
                    ordinal=item.ordinal, file_id=item.file_id, media_type=item.type, deleted=item.deleted_at is not None,
                    delivery_status=item.delivery_status,
                ) for item in grouped.get(row.id, [])],
            )
        canvas_tasks = [row.id for row in [*tasks, *summaries] if row.target_type == "canvas_node"]
        if canvas_tasks:
            decisions = await self.db.execute(select(CanvasGenerationApproval.task_id, ApprovalDecision.actor_id).join(
                ApprovalDecision, and_(ApprovalDecision.id == CanvasGenerationApproval.decision_id,
                                       ApprovalDecision.request_id == CanvasGenerationApproval.request_id),
            ).where(CanvasGenerationApproval.task_id.in_(canvas_tasks)))
            for task_id, actor in decisions:
                results[task_id].decision_user_id = actor
        return results


async def _image_recovery(db, missing):
    """同步生成的保存阶段与可见后继仅按无输出任务批量查询。"""
    retained = set(await db.scalars(select(TaskEvent.task_id).where(
        TaskEvent.task_id.in_(missing), TaskEvent.type == TASK_STATUS_EVENT,
        TaskEvent.payload["stage"].as_string() == "saving",
    ))) if missing else set()
    retries = (await db.execute(select(*TARGET_COLUMNS, Task.retry_of_task_id).where(
        Task.retry_of_task_id.in_(missing),
    ))).all() if missing else []
    reads = await task_reads(db, retries) if retries else {}
    children = {child.retry_of_task_id: child.id for child in retries if reads.get(child.id) == TaskRead.PRIVATE}
    return retained, children


async def _portrait_history(db, tasks, results):
    """旧槽位只展示提交时的业务字段和原始顺序，不能借历史输入取得失权文件。"""
    from app.services.studio.file_access import file_condition

    missing = [key for key, task in tasks.items() if task.status == "failed" and not task.target_removed
               and not task.cancel_requested_at and not results[key].outputs]
    retained, children = await _image_recovery(db, missing)
    references = defaultdict(list)
    for item in await db.execute(select(
        TaskInput.task_id, TaskInput.ordinal, FileItem.id.label("file_id"),
    ).outerjoin(FileItem, and_(FileItem.id == TaskInput.file_id, await file_condition(db))).where(
        TaskInput.task_id.in_(tasks), TaskInput.role_path == "references",
    ).order_by(TaskInput.ordinal)):
        references[item.task_id].append({"ordinal": item.ordinal, "file_id": item.file_id})
    for row in await db.execute(select(
        Task.id, Task.input_snapshot["execution_prompt"].as_string().label("prompt"),
        Task.input_snapshot["model_id"].as_string().label("model_id"),
        Task.input_snapshot["model_name"].as_string().label("model_name"),
        Task.input_snapshot["operation_input"].label("parameters"),
        Task.input_snapshot["archive_source"].as_string().label("archive_source"),
    ).where(Task.id.in_(tasks))):
        task = tasks[row.id]
        result = results[row.id]
        operation = row.parameters or {}
        retrieval = bool(row.archive_source or task.provider_task_id and task.remote_status == "succeeded")
        result.metadata = {**(result.metadata or {}), "legacy_portrait": {
            "project_id": task.project_id,
            **({"archive_task_id": children[row.id]} if row.id in children else {}),
            **({"can_retrieve": retrieval} if row.id in missing and operation.get("count") == 1
               and (retrieval or row.id in retained) and task.error_code not in {"archive_expired", "archive_missing"} else {}),
            "asset_type": task.target_type.removesuffix("_image_slot"), "entity_id": task.target_parent_id,
            "slot_id": task.target_id, "target_removed": task.target_removed,
            "execution_prompt": row.prompt, "model_id": row.model_id, "model_name": row.model_name,
            "parameters": {key: value for key, value in (row.parameters or {}).items()
                           if value is not None and key in {"target_ratio", "resolution_profile", "count", "size", "seed", "watermark"}},
            "references": references[row.id],
        }}


def _result_view(task, rows: list, partial: TaskPartialResultRead | None) -> TaskResultRead:
    """将数据库事实组成响应；不会回写消息或其他业务表。"""
    outputs = [TaskOutputRead(
        ordinal=output.ordinal, file_id=output.file_id, media_type=output.type,
        delivery_status=output.delivery_status, delivery_reason=output.delivery_reason,
        deleted=output.deleted_at is not None,
    ) for output in rows]
    delivery = None
    if task.kind in {"image_generation", "video_generation"} and task.status in TERMINAL_TASK_STATUSES:
        delivery = GenerationDeliveryResult(
            outcome=task.status, provider_task_id=task.provider_task_id,
            error_code=task.error_code, error_message=task.error_message,
            primary_file_id=outputs[0].file_id if outputs and outputs[0].ordinal == 0 else None,
            artifacts=[DeliveredArtifact(
                artifact_id=f"{task.id}:{output.ordinal}", modality=output.media_type,
                ordinal=output.ordinal, file_id=output.file_id,
                publish_state=output.delivery_status or "skipped", publish_error=output.delivery_reason,
            ) for output in outputs],
        )
    result = task.result
    # 通用任务详情只发拒绝回执。两稿需在原章按本次提交凭据另行读取。
    if task.kind == "script_optimize":
        partial = None
        if task.status != "succeeded":
            result = None
        elif result and result.get("rejection_reason") == "outside_selection":
            result = {"rejection_reason": "outside_selection", "applicable": False}
        elif not result or result.get("rejection_reason") or result.get("rejected_text") or not result.get("optimized_script_text"):
            result = {"applicable": False}
    return TaskResultRead(
        **status_view(task).model_dump(), initiator_user_id=task.initiator_user_id,
        operation_source=task.operation_source, result=result, partial_result=partial, outputs=outputs,
        operation_key=task.kind if task.agent_output_version is not None else None,
        usage=task.usage, output_version=task.agent_output_version, metadata=task.public_metadata,
        presentation=task.presentation if task.presentation is not None else default_task_presentation(task.kind),
        generation_delivery=delivery, error=task.error_message or "", error_code=task.error_code,
    )
