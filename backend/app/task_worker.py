"""独立异步任务 Worker：数据库排队、单次提交、周期查询与有界结果收取。"""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, aclosing
from copy import copy
from dataclasses import dataclass
from functools import partial
import logging
import os
import signal
from threading import Event
from time import monotonic
from uuid import uuid4

import httpx
from fastapi import HTTPException
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langchain_core.language_models.chat_models import BaseChatModel
from openai import APIStatusError, APITimeoutError
from sqlalchemy import func, or_, select
from sqlalchemy.exc import OperationalError

from app.core.identity import IdentityProvider, SingleUserIdentityProvider
from app.core.permissions import PermissionPolicy, SingleUserPermissionPolicy
from app.services.task_claim import TaskClaim, maintain_queue, recheck_waiting

from app.services.chat.turn_recovery import abandoned, restore_access
from app.services.chat.lab_access import reply_reservation
from app.services.chat.laboratory import recover_turn
from app.core.db import async_session_maker, close_db
from app.core.dev_runtime import process_identity
from app.core.contracts.generation import TRACKED_IMAGE_TARGETS
from app.core.contracts.provider_media import REMOTE_TASK_ACCESS_STATUSES, RemoteTaskReference
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.contracts.model_execution import ModelExecutionBasis
from app.core.integrations.langchain_chat import build_langchain_chat
from app.core.integrations.model_capabilities import describe_operation
from app.core.contracts.model_provider import UnsupportedModelInput
from app.core.contracts.media import VideoMediaInput
from app.core.integrations.kling.omni import uses_omni
from app.core.integrations.kling.video_capabilities import KLING_4_MODELS
from app.core.integrations.media_provider import bind_media_provider, ProviderDataError
from app.core.contracts.directing.scene_storyboard import SceneStoryboard, StoryboardApplication, StoryboardOrganization, StoryboardReviewReport
from app.core.contracts.directing.storyboard_interaction import StoryboardQuestion
from app.core.contracts.storage import StorageFailure
from app.core.contracts.task import TASK_TRACKING_INTERRUPTED, TaskExecutionMode, TaskStatus
from app.models.llm import Model, ModelCategoryKey, Provider
from app.models.generation_canvas import CanvasRunNode
from app.models.task import Task
from app.services.file_cleanup import FileCleaner, ORPHAN_AUDIT_LOGGER
from app.services.directing.errors import DirectingOutputError, InterruptedDirection
from app.services.chapters.editor_usage import APPEARANCE_TEXT_TARGETS, EDITOR_OPERATIONS, METERED_OPERATIONS, EditorUsage, active_editor_usage
from app.services.directing.task_budget import BudgetedModel, BudgetExceeded, ChapterBudget, SourceQuestion, active_budget, workbench_chapter_text
from app.services.directing.review_revision import ReviewRevisionService
from app.services.chapters.storyboard_delivery import advance_delivery
from app.services.directing.storyboard_assembly import validate_storyboard
from app.services.directing.storyboard_design_subjects import repair_design_subjects, apply_subject_answer
from app.services.directing.storyboard_pending_notes import pending_paths, prepare_pending_notes
from app.services.directing.storyboard_harness import StoryboardDecision, StoryboardHarness, draft_storyboard
from app.services.directing.storyboard_identity import identity_bases, identity_history, resolve_identity
from app.services.directing.storyboard_production import plan_storyboard_production
from app.services.directing.storyboard_prompt import prompt_units
from app.services.directing.storyboard_replan import (
    approved_draft_revision, approved_production_args, carry_approved_production_references, matches_model_choice,
    replan_storyboard, shared_scope_for_replan, storyboard_run_args,
)
from app.services.directing.storyboard_repair import apply_repair, merge_recheck, repair_fields, repair_storyboard
from app.services.directing.storyboard_review import check_fixed_camera, review_storyboard
from app.services.directing.storyboard_review_basis import affected_shots, canvas_review_evidence, canvas_review_fingerprint
from app.services.directing.storyboard_structure import diagnose_retained_structure, retained_draft_checks_available, shared_subject_scope_choice
from app.services.directing.existing_storyboard_check import (
    STORYBOARD_CHECK_KIND, patch_saved_design, saved_repair_fields, saved_review_inputs,
)
from app.schemas.generation_canvas import CanvasDocument
from app.schemas.interaction import ChatToolCall
from app.services.directing.store import DirectingStore, ContinuityNotReady, RevisionConflict
from app.services.generation.media_execution import (
    MediaPreparationFailed, MediaSourceRequired, MediaTrackingInterrupted, build_media_input, deliver_media, load_media_inputs, prepare_portrait_delivery, restore_media_config, retained_appearance, store_media_output,
)
from app.services.generation_canvas.approved_edits import advance_approved_canvas_edits
from app.services.generation_canvas.approved_generation import advance_approved_canvas_generations
from app.services.generation_canvas.assistant_generation import publish_generation_changes
from app.services.generation_canvas.assistant_review import advance_assistant_reviews
from app.services.generation_canvas.model_options import get_canvas_model_option, list_canvas_model_options
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.task_dispatch import DispatchDenied, text_dispatch, verify_execution
from app.services.llm.task_execution import freeze_model_execution, ChapterModelChanged, resolve_chapter_model, frozen_model_basis, resolve_task_model_execution, runtime_text_parameters
from app.services.one_shot_agents import ONE_SHOT_AGENTS, SCRIPT_SIMPLIFICATION
from app.services.chapters.source_execution import chapter_entry, source_admission
from app.services.chapters.simplification import (
    deliver_simplification, recover_simplification, editor_admission, editor_reservation, validate_simplification,
)
from app.services.script_processing_worker import generate_script_result
from app.services.studio.appearance_receipts import archive_basis
from app.services.studio.experiment_messages import ExperimentMessageDraft, append_experiment_messages
from app.core.contracts.text_generation import TEXT_CHAT_PUBLIC_FIELD, TextChatOutput
from app.services.task_text import public_text_batches
from app.services.task_service import (
    RECOVERING_SIMPLIFICATION, REMOTE_CANCEL_SENT, recoverable_editor,
    CANVAS_MEDIA_PROCESSING, MEDIA_KINDS, SUBMISSION_UNKNOWN, TASK_KINDS, WAITING_TASK_STAGES, TaskService, utcnow,
)

logger = logging.getLogger(__name__)


class ScriptStopHandler(BaseCallbackHandler):
    """脚本停止或超期后拒绝下一次模型请求，已发出的请求依靠网络超时结束。"""

    raise_error = True

    def __init__(self, stopped: Event, deadline: float):
        """跨线程共享停止信号，截止时间使用单调时钟。"""
        self.stopped = stopped
        self.deadline = deadline

    def on_chat_model_start(self, serialized, messages, **kwargs):
        """在实际发送模型请求前检查，防止超时任务继续执行后续模型步骤。"""
        if self.stopped.is_set() or monotonic() >= self.deadline:
            raise TimeoutError("script execution stopped")


@dataclass(frozen=True)
class WorkerLimits:
    """本地请求并发与远端运行配额独立，避免长媒体任务耗尽文本容量。"""

    text: int = 4
    submit: int = 4
    poll: int = 8
    download: int = 4
    remote: int = 32
    request_seconds: int = 120
    execution_seconds: int = 1800
    tracking_seconds: int = 86400


async def _budgeted_text_model(db, task, basis):
    """工作台纯文本任务核实原模型，其他章节任务仍需工具能力。"""
    if workbench_chapter_text(task):
        return await resolve_task_model_execution(db, basis, ModelCategoryKey.text, for_dispatch=True)
    return await resolve_chapter_model(db, basis)


def _tracks_kling_external_id(task: Task) -> bool:
    snapshot = task.input_snapshot
    return (task.kind == "video_generation" and snapshot.get("provider_key") == "kling"
            and (snapshot.get("model_name") or "").strip().lower() in KLING_4_MODELS)


def _kling_omni(task: Task) -> bool:
    snapshot = task.input_snapshot or {}
    layout = snapshot.get("media_layout") or {}
    return uses_omni(snapshot.get("provider_key"), snapshot.get("model_name"), layout.get("subjects"),
                     has_reference_images=bool(layout.get("has_reference_images")))


class TaskWorker:
    """部署一个 Worker 调度进程；进程内部按资源类型并发执行，不恢复本地步骤。"""

    def __init__(self, sessions=async_session_maker, *, limits: WorkerLimits | None = None, client: httpx.AsyncClient | None = None,
                 identity_provider: IdentityProvider | None = None, policy: PermissionPolicy | None = None):
        """注入数据库和 HTTP 客户端，便于使用真实事务与模拟供应商验证。"""
        self.tracing = None
        self.sessions = sessions
        self.identity_provider = identity_provider if identity_provider is not None else SingleUserIdentityProvider()
        self.policy = policy if policy is not None else SingleUserPermissionPolicy()
        self.limits = limits or WorkerLimits()
        self.worker_id = uuid4().hex
        self.client = client
        self.wait_cursor = None
        self.chat_jobs: dict[tuple[str, str, str, str, str], asyncio.Task] = {}
        self.jobs: dict[str, asyncio.Task] = {}
        self.phases: dict[str, str] = {}
        self.download_slots = asyncio.Semaphore(self.limits.download)
        self.text_pool = ThreadPoolExecutor(max_workers=self.limits.text, thread_name_prefix="task-text")
        self.text_threads: dict[str, asyncio.Future] = {}
        self.stopping = asyncio.Event()
        self.cleaner = FileCleaner(self.sessions, worker_id=self.worker_id)
        self.maintenance: asyncio.Task | None = None
        self.assistant_review: asyncio.Task | None = None
        self.next_cleanup_at = 0.0

    async def run(self) -> None:
        """启动时中断旧本地执行，有远端 ID 的任务保留并继续查询。"""
        owns_client = self.client is None
        if owns_client:
            self.client = httpx.AsyncClient(timeout=self.limits.request_seconds,
                limits=httpx.Limits(max_connections=self.limits.submit + self.limits.poll + self.limits.download))
        try:
            await maintain_queue(self.sessions, restart=self.worker_id)
            while not self.stopping.is_set():
                try:
                    await self.tick()
                    self._schedule_cleanup()
                    self._schedule_assistant_review()
                except Exception as error:
                    logger.error("task scheduler iteration failed: %s", type(error).__name__)
                try:
                    await asyncio.wait_for(self.stopping.wait(), timeout=1)
                except TimeoutError:
                    pass
        finally:
            for job in (*self.chat_jobs.values(), *self.jobs.values()):
                job.cancel()
            await asyncio.gather(*self.chat_jobs.values(), *self.jobs.values(), return_exceptions=True)
            if self.maintenance is not None:
                self.maintenance.cancel()
                await asyncio.gather(self.maintenance, return_exceptions=True)
            if self.assistant_review is not None:
                self.assistant_review.cancel()
                await asyncio.gather(self.assistant_review, return_exceptions=True)
            self.text_pool.shutdown(wait=False, cancel_futures=True)
            if owns_client:
                await self.client.aclose()

    def _schedule_cleanup(self) -> None:
        """每三十秒最多启动一轮独立清理，不占用生成任务的并发名额。"""
        now = asyncio.get_running_loop().time()
        if now < self.next_cleanup_at or (self.maintenance is not None and not self.maintenance.done()):
            return
        self.next_cleanup_at = now + 30

        async def clean():
            """记录清理异常，下轮继续扫描，不影响任务调度。"""
            try:
                await self.cleaner.run_once()
            except Exception as error:
                logger.warning("file maintenance failed: %s", type(error).__name__)

        self.maintenance = asyncio.create_task(clean())

    def _schedule_assistant_review(self) -> None:
        """Keep model review outside the scheduling loop for existing generation tasks."""
        if self.assistant_review is not None and not self.assistant_review.done():
            return

        async def review():
            try:
                await advance_assistant_reviews(self.sessions, identities=self.identity_provider, policy=self.policy)
            except Exception as error:
                logger.warning("canvas assistant review failed: %s", type(error).__name__)

        self.assistant_review = asyncio.create_task(review())

    async def tick(self) -> None:
        """只在资源有空位时领取任务；远端任务只读取状态，不重新入队。"""
        await advance_delivery(self.sessions, identities=self.identity_provider, policy=self.policy)
        # 只对同一次过期领取去重。旧协程仍在等模型时，本进程也能接管下一次到期。
        for key in await abandoned(self.sessions):
            key = tuple(key)
            if key not in self.chat_jobs:
                job = asyncio.create_task(self._recover_chat(key))
                self.chat_jobs[key] = job
        try:
            await advance_approved_canvas_edits(self.sessions, identities=self.identity_provider, policy=self.policy)
        except Exception as error:
            logger.warning("canvas edit approval processing failed: %s", type(error).__name__)
        try:
            await advance_approved_canvas_generations(self.sessions, identities=self.identity_provider, policy=self.policy)
        except Exception as error:
            logger.warning("canvas generation approval processing failed: %s", type(error).__name__)
        try:
            await publish_generation_changes(self.sessions, identities=self.identity_provider, policy=self.policy)
        except Exception as error:
            logger.warning("canvas assistant generation projection failed: %s", type(error).__name__)
        await maintain_queue(self.sessions)
        self.wait_cursor = await recheck_waiting(self, self.wait_cursor)
        async with self.sessions() as db:
            engine = db.bind
            remote_count = await db.scalar(select(func.count()).select_from(Task).where(
                Task.status == "running", Task.execution_mode == "remote", Task.stage != SUBMISSION_UNKNOWN,
            )) or 0
            for phase, kinds, capacity in (("text", TASK_KINDS - MEDIA_KINDS, self.limits.text),
                                           ("submit", MEDIA_KINDS, self.limits.submit)):
                occupied = {task_id for task_id, current in self.phases.items() if current == phase}
                if phase == "text":
                    occupied.update(self.text_threads)
                available = capacity - len(occupied)
                for _ in range(max(0, available)):
                    stmt = select(Task.id, Task.tenant_id, Task.execution_mode).where(
                        Task.tenant_id.is_not(None), Task.worker_instance_id.is_(None), Task.status == "queued",
                        Task.stage.not_in(WAITING_TASK_STAGES), Task.kind.in_(kinds),
                        or_(Task.deadline_at.is_(None), Task.deadline_at > utcnow()), Task.cancel_requested_at.is_(None))
                    if occupied:
                        stmt = stmt.where(Task.id.not_in(occupied))
                    if remote_count >= self.limits.remote:
                        stmt = stmt.where(Task.execution_mode == "direct")
                    task = (await db.execute(stmt.order_by(Task.created_at, Task.id).limit(1))).one_or_none()
                    if task is None:
                        break
                    occupied.add(task.id)
                    if task.execution_mode == "remote":
                        remote_count += 1
                    self._start(task.id, phase, self._dispatch(TaskClaim(
                        engine, task.tenant_id, task.id, uuid4().hex, False)))
            available = self.limits.poll - list(self.phases.values()).count("poll")
            due = list(await db.execute(select(Task.id, Task.tenant_id).where(Task.tenant_id.is_not(None),
                Task.status == "running", Task.execution_mode == "remote", Task.id.not_in(list(self.jobs)),
                or_(
                    (Task.provider_task_id.is_(None) & (Task.stage == SUBMISSION_UNKNOWN)
                     & (Task.next_poll_at <= utcnow())),
                    Task.provider_task_id.is_not(None) & or_(
                        Task.next_poll_at <= utcnow(), Task.deadline_at <= utcnow(),
                        Task.cancel_requested_at.is_not(None) & or_(
                            Task.remote_status.is_(None), Task.remote_status.not_in(REMOTE_CANCEL_SENT),
                        ),
                    ),
                ),
            ).order_by(Task.next_poll_at, Task.id).limit(max(0, available))))
            await db.commit()
        for task_id, tenant_id in due:
            self._start(task_id, "poll", self._dispatch(TaskClaim(engine, tenant_id, task_id, self.worker_id, True)))

    async def _dispatch(self, claim: TaskClaim) -> None:
        """每个执行者固定自己的会话工厂。只共享进程容量、线程池和客户端。"""
        access = await claim.recover(self.identity_provider, self.policy, self.limits.execution_seconds)
        if access is None:
            return
        executor = copy(self)
        # 进程标识不能用作领取资格，同一进程重新领取也必须隔离旧响应。
        executor.worker_id = claim.worker_id
        executor.sessions = access.sessions()
        if claim.poll:
            await executor._poll(claim.task_id)
        else:
            await executor._execute(claim.task_id)

    async def _recover_chat(self, key):
        session_id, turn_id, _, _, previous_owner = key
        try:
            access = await restore_access(self, *key)
            if access:
                await recover_turn(access.sessions(), session_id, turn_id, previous_owner)
        except Exception as error:
            logger.warning("laboratory turn recovery failed: %s", type(error).__name__)
        finally:
            self.chat_jobs.pop(key, None)

    def _start(self, task_id: str, phase: str, operation) -> None:
        """同进程每个任务最多一个活动操作；结束时释放调度名额。"""
        self.phases[task_id] = phase
        job = asyncio.create_task(operation)
        self.jobs[task_id] = job

        def done(completed):
            """消费异常并释放任务引用，不把异常或取消伪装为成功。"""
            self.jobs.pop(task_id, None)
            self.phases.pop(task_id, None)
            if not completed.cancelled() and completed.exception() is not None:
                logger.error("task operation failed before persistence: task=%s error=%s", task_id, type(completed.exception()).__name__)

        job.add_done_callback(done)

    async def _load(self, task_id: str, *, handle_remote_cancel: bool = False):
        """读取最新活动任务并裁决取消，返回脱离数据库会话的任务数据。"""
        async with self.sessions() as db:
            task = await db.get(Task, task_id)
            if task is None or task.status != TaskStatus.running or task.worker_instance_id != self.worker_id:
                return None
            if task.cancel_requested_at and not (handle_remote_cancel and task.provider_task_id):
                await TaskService(db).finish(task_id, cancelled=True)
                await db.commit()
                return None
            return task

    async def _execute(self, task_id: str) -> None:
        """本地执行一次；图片同步结果收取，远端 ID 持久化后释放提交名额。"""
        token = None
        tracing = ExitStack() if self.tracing else None
        usage_token = active_editor_usage.set(None)
        try:
            async with asyncio.timeout(self.limits.execution_seconds) as timeout:
                task = await self._load(task_id)
                if task is None:
                    return
                if task.target_type == "canvas_node" and task.kind in MEDIA_KINDS and task.deadline_at:
                    remaining = (task.deadline_at - utcnow()).total_seconds()
                    if remaining <= 0:
                        raise TimeoutError
                    timeout.reschedule(min(timeout.when(), asyncio.get_running_loop().time() + remaining))
                if tracing:
                    from app.observability import task_execution
                    tracing.enter_context(task_execution(self.tracing, task))
                if task.kind == "chapter_analysis" or (isinstance(task.execution_progress, dict) and task.execution_progress.get("source_basis")):
                    async with self.sessions() as db:
                        source_admission(task, db.access.principal)
                if task.kind not in MEDIA_KINDS:
                    if task.kind in EDITOR_OPERATIONS and task.stage == RECOVERING_SIMPLIFICATION:
                        await self._recover_simplification(task)
                    elif task.kind == CANVAS_MEDIA_PROCESSING:
                        from app.services.generation_canvas.media_processing import execute_processing
                        await execute_processing(self, task)
                    elif budget := ChapterBudget.for_task(task, self.limits.execution_seconds):
                        async def persist(pending):
                            async with self.sessions.begin() as db:
                                try:
                                    active = await TaskService(db).record_chapter_request(budget, self.worker_id, pending)
                                except HTTPException as error:
                                    if error.status_code == 403 and budget.source_basis and budget.tool_value:
                                        raise DispatchDenied(message="无权继续本章工具操作") from error
                                    raise
                            if active is False:
                                raise ValueError('迟到回执已结算，原执行已停止')

                        async def verify(read=None, *, recording_result=False):
                            """返回当前执行范围。指定补查时只重试该次读取，避免重跑模型。"""
                            async def check(db):
                                await _budgeted_text_model(db, task, ModelExecutionBasis.model_validate(task.input_snapshot["model_execution_basis"]))
                                if budget.source_basis:
                                    from app.services.chapters.analysis import verify_analysis_basis
                                    await verify_analysis_basis(db, task)
                                return db.access if read is None else await read(db)

                            return await verify_execution(self, task, check, recording_result=recording_result)

                        budget.worker_id = self.worker_id
                        budget.verify = verify
                        budget.persist = persist
                        token = active_budget.set(budget)
                        if budget.operation_root:
                            async with self.sessions.begin() as db:
                                await TaskService(db).reserve_operation_time(budget, task)
                        if task.kind == 'directing_object_organize':
                            # 截止后仍需核对并交付已完成批次，期限在分批执行处生效。
                            await self._text(task, budget)
                        else:
                            async with budget.timeout():
                                await self._text(task, budget)
                    else:
                        await self._text(task)
                    return
                if "archive_source" in task.input_snapshot:
                    await self._recover_appearance(task)
                    return
                if task.target_type == "character_image_slot":
                    raise DispatchDenied("character_profile_retired", "角色档案照已停写，未提交生成")
                await restore_media_config(self.sessions, task)
                async def read_inputs(db):
                    # 文件用途核权也可能暂不可用。只重读原任务依据，不重新提交生成。
                    return db.access, await load_media_inputs(db, task)

                access, (snapshot, files) = await verify_execution(self, task, read_inputs)

                async def compare_inputs(db):
                    await restore_media_config(db.access.sessions(), task)
                    if task.target_type == "directing_unit":
                        await DirectingStore(db, task.project_id).validate_task_continuity(task)
                    actual, current_files = await load_media_inputs(db, task)
                    if actual != snapshot or current_files.keys() != files.keys() or any(
                        (current_files[key].storage_key, current_files[key].content_hash)
                        != (file.storage_key, file.content_hash) for key, file in files.items()
                    ):
                        raise DispatchDenied("task_basis_changed", "原始素材已变化")

                async def verify_media():
                    """传输副本和签名可能耗时，每次都按本次用途重读原输入。"""
                    await verify_execution(self, task, compare_inputs)

                inp = await build_media_input(task, snapshot, files, access=access, authorize=verify_media)
                if await self._load(task_id) is None:
                    return
                if self.tracing:
                    from app.observability import media_references
                    media_references(task, snapshot)
                tracks_external_id = _tracks_kling_external_id(task)
                if task.target_type == 'canvas_node' or task.execution_mode == "remote":
                    async with self.sessions.begin() as db:
                        if not await TaskService(db).begin_provider_submission(
                            task_id, worker_id=self.worker_id, lookup_supported=tracks_external_id):
                            return
                await verify_media()
                cfg = await restore_media_config(self.sessions, task)
                provider = bind_media_provider(cfg, client=self.client)
                result = await self._invoke_media(task, provider, inp, tracks_external_id)
                if isinstance(result, RemoteTaskReference):
                    async with self.sessions() as db:
                        if result.omni and task.target_type == "canvas_node":
                            await db.get(Task, task_id, with_for_update=True)
                            node = await db.get(CanvasRunNode, task.target_id, with_for_update=True)
                            if node and isinstance(snapshot.media, VideoMediaInput):
                                references = sorted(snapshot.media.reference_images, key=lambda ref: ref.ordinal)
                                references.extend(ref for group in snapshot.media.subjects
                                                  for ref in sorted(group.media, key=lambda ref: ref.ordinal))
                                receipt = {"model_name": "kling-v3-omni", "task_id": result.task_id, "request_id": result.request_id,
                                           "images": [{"ordinal": index, "file_id": ref.file_id, "sha256": digest}
                                                      for index, (ref, digest) in enumerate(zip(references, result.image_sha256, strict=True), 1)]}
                                node.execution_snapshot = {**(node.execution_snapshot or {}), "provider_receipt": receipt}
                        await TaskService(db).record_submission(task_id, provider_task_id=result.task_id, tracking_seconds=self.limits.tracking_seconds)
                        await db.commit()
                elif result is not None:
                    await self._save(task, result)
        except asyncio.CancelledError:
            async with self.sessions() as db:
                current = await db.get(Task, task_id)
                detached_storyboard = (current and 'interactive_initial_revision' in current.input_snapshot and
                                       current.worker_instance_id != self.worker_id)
                if current is not None and not detached_storyboard and not (
                        current.execution_mode == "remote" and current.provider_task_id):
                    service = TaskService(db)
                    if recoverable_editor(current):
                        await service.requeue_simplification(task_id, worker_id=self.worker_id)
                    elif (not (current.target_type == 'canvas_node' and
                               await service.requeue_unsent_canvas_media(task_id, self.worker_id))
                          and not await service.requeue_storyboard(task_id, worker_id=self.worker_id)
                          and not await service.mark_provider_submission_unknown(task_id)):
                        await service.finish(task_id, error_code="execution_interrupted", error="执行进程已停止，请重新提交")
                    await db.commit()
            raise
        except DispatchDenied as error:
            await self._fail(task_id, error.code, str(error))
        except SourceQuestion as error:
            async with self.sessions.begin() as db:
                await TaskService(db).pause_source(task_id, self.worker_id, error.args[0])
        except ChapterModelChanged as error:
            await self._fail(task_id, 'chapter_model_changed', f'{error}，已停止后续请求。请核对模型后再继续。')
        except BudgetExceeded as error:
            budget = active_budget.get()
            interactive = budget and budget.source_basis and budget.interactive
            if error.resource and interactive and not budget.usage.get('pending_output'):
                item = dict(question=str(error), scope=error.scope, resource=error.resource)
                async with self.sessions.begin() as db:
                    await TaskService(db).pause_source(task_id, self.worker_id, item)
            else:
                await self._stop_chapter_budget(task_id, str(error))
                if (self.tracing and task.target_type == 'chapter_analysis'
                        and task.input_snapshot.get('agent_input', {}).get('facts_only')
                        and error.scope == 'task' and error.resource == 'requests'):
                    from app.output_tracing import fact_request_limit
                    fact_request_limit()
        except TimeoutError:
            if token and not active_budget.get().remaining_seconds:
                await self._stop_chapter_budget(task_id, active_budget.get().time_error)
            elif not await self._preserve_unknown_submission(task_id):
                await self._fail(task_id, "execution_timeout", "任务执行超时")
        except InterruptedDirection as error:
            try:
                access = await verify_execution(self, task, recording_result=True)
            except DispatchDenied as denied:
                await self._fail(task_id, denied.code, str(denied))
            else:
                async with access.session() as db, db.begin():
                    current = await db.get(Task, task_id, with_for_update=True)
                    if current and current.worker_instance_id == self.worker_id and current.status == TaskStatus.running:
                        await TaskService(db).finish(task_id, error_code=error.code, error=str(error), result=error.result)
        except ContinuityNotReady as error:
            await self._fail(task_id, "continuity_changed", str(error))
        except DirectingOutputError as error:
            await self._fail(task_id, 'directing_output_invalid', str(error),
                result=({'storyboard_structure': error.storyboard_structure} if error.storyboard_structure else
                        {'design_diagnostics': error.diagnostics.model_dump(mode='json')} if error.diagnostics else None))
        except MediaPreparationFailed as error:
            await self._fail(task_id, "media_preparation_failed", str(error))
        except ProviderDataError as error:
            await self._fail(task_id, "submission_failed", self._error_message(error))
        except httpx.HTTPStatusError as error:
            status_code = error.response.status_code
            rejected = 400 <= status_code < 500 and status_code != 408
            if rejected or not await self._preserve_unknown_submission(task_id):
                await self._fail(task_id, "submission_failed", self._error_message(error))
        except Exception as error:
            if not await self._preserve_unknown_submission(task_id):
                await self._fail(task_id, "submission_failed", self._error_message(error))
        finally:
            if token is not None:
                active_budget.reset(token)
            active_editor_usage.reset(usage_token)
            if tracing:
                tracing.close()

    async def _recover_simplification(self, task: Task) -> None:
        access = await verify_execution(self, task)
        try:
            result, validation = recover_simplification(task, access.principal)
        except DispatchDenied as error:
            if self.tracing and error.code == "dispatch_unknown":
                from app.output_tracing import recovery
                recovery("dispatch_unknown", task.execution_progress)
            raise
        if self.tracing:
            from app.output_tracing import recovery
            recovery("reused", task.execution_progress)
        basis = ModelExecutionBasis.model_validate(task.input_snapshot["model_execution_basis"])
        active_editor_usage.set(EditorUsage(task.id, basis.provider_key, basis.model_name))
        deliver = deliver_simplification(result, self.worker_id, validation=validation, checkpoint=task.execution_progress)
        async with access.session() as db, db.begin():
            await TaskService(db).finish(task.id, result=result, deliver=deliver)

    async def _recover_appearance(self, task: Task) -> None:
        """只向原提供方查询已完成的一张图。查询和取回失败均不得回落到创建。"""
        try:
            original = await verify_execution(self, task, lambda db: archive_basis(db, task))
            access = await verify_execution(self, task)
            # 已上传未登记的字节优先复用。上一次归档自身也可能在上传回执处中断。
            for key in dict.fromkeys((task.retry_of_task_id, original.id)):
                if retained := await retained_appearance(access.storage, key):
                    await self._save(task, [retained])
                    return
            if not original.provider_task_id:
                await self._fail(task.id, "archive_missing", "没有可用的留存图片或远端编号。未重新生成。")
                return
            config = await restore_media_config(self.sessions, original, tracking=True)
            provider = bind_media_provider(config, client=self.client)
            await verify_execution(self, task, lambda db: archive_basis(db, task))
            observed = await provider.poll(RemoteTaskReference(original.kind, original.provider_task_id, strict_task_id=True))
            if observed.status != "succeeded" or len(observed.outputs) != 1:
                raise ProviderDataError("无法取回原图，请核实提供方是否仍保留这张图片")
            await self._save(task, observed.outputs)
        except httpx.HTTPStatusError as error:
            if error.response.status_code == 410:
                await self._fail(task.id, "archive_expired", "原图已过期，无法取回。未重新生成。")
            else:
                await self._fail(task.id, "result_failed", self._error_message(error))
        except (httpx.HTTPError, ProviderDataError, StorageFailure, HTTPException) as error:
            await self._fail(task.id, "result_failed", self._error_message(error))

    async def _invoke_media(self, task, provider, inp, tracks_external_id):
        """仅在创建调用处区分明确拒绝和回执不明，后续下载、保存错误仍按对应阶段处理。"""
        appearance = task.target_type in TRACKED_IMAGE_TARGETS
        # 同步图片没有远端号。外发前持久化边界，断线或进程退出后不能推断为未提交。
        if appearance and task.execution_mode == TaskExecutionMode.direct:
            async with self.sessions.begin() as db:
                if not await TaskService(db).begin_provider_submission(task.id, worker_id=self.worker_id):
                    return None
        try:
            result = (await provider.invoke(inp, external_task_id=task.id) if tracks_external_id
                      else await provider.invoke(inp))
        except (ProviderDataError, httpx.HTTPStatusError) as error:
            if not appearance:
                raise
            if isinstance(error, httpx.HTTPStatusError) and error.response.status_code in {400, 401, 403, 404, 405, 413, 415, 422}:
                await self._fail(task.id, "generation_rejected", self._error_message(error))
            else:
                await self._preserve_unknown_submission(task.id)
            return None
        if appearance and isinstance(result, RemoteTaskReference) and len(result.task_id) > 255:
            # 超出统一任务可持久化的长度，不能截断后按另一个编号查询。
            await self._preserve_unknown_submission(task.id)
            return None
        return result

    async def _stop_chapter_budget(self, task_id, reason):
        """保留最近一次已提交的阶段成果，追加执行前不开放交付。"""
        async with self.sessions.begin() as db:
            budget = active_budget.get()
            if budget.is_chapter_batch:
                # 批次没有交互追加，统一交给终态事务按项目、批次首章、本章顺序加锁。
                await TaskService(db).finish(task_id, error_code='chapter_budget_exhausted', error=reason)
                return
            task = await db.get(Task, task_id, with_for_update=True)
            if (budget.source_basis and budget.interactive and reason == budget.time_error
                    and (task.execution_state or {}).get('request_state') != 'pending'):
                scope = 'operation' if reason.startswith('操作总预算') else 'task'
                await TaskService(db).pause_source(task_id, self.worker_id,
                    dict(question=reason, scope=scope, resource='seconds'))
                return
            result = dict(task.result or {})
            if task.target_type == 'storyboard_draft':
                result.update(stop_reason=reason, request_limit=budget.requests, seconds_limit=budget.limit_seconds,
                              pending_request=(task.execution_state or {}).get('request_state') == 'pending')
            await TaskService(db).finish(task_id, error_code='chapter_budget_exhausted', error=reason, result=result)

    async def _preserve_unknown_submission(self, task_id: str) -> bool:
        async with self.sessions.begin() as db:
            task = await db.get(Task, task_id, with_for_update=True, populate_existing=True)
            if task and (task.execution_state or {}).get('request_state') == 'pending':
                return await TaskService(db).requeue_storyboard(task_id, worker_id=self.worker_id)
            if task is None or (task.execution_mode != "remote" and task.target_type != 'canvas_node'
                                and task.target_type not in TRACKED_IMAGE_TARGETS):
                return False
            return bool(task.provider_task_id) or await TaskService(db).mark_provider_submission_unknown(task_id)

    async def _lookup_submission(self, task: Task) -> None:
        """Try to recover the original submission without issuing another create request."""
        async with self.sessions.begin() as db:
            if not await TaskService(db).defer_submission_lookup(task.id):
                return
        try:
            cfg = await restore_media_config(self.sessions, task, tracking=True)
            provider = bind_media_provider(cfg, client=self.client)
            reference = await provider.lookup_submission(task.id)
        except (httpx.HTTPError, ProviderDataError):
            return  # Missing or temporarily unavailable receipt does not establish failure.
        if reference is not None:
            async with self.sessions.begin() as db:
                await TaskService(db).record_submission(
                    task.id, provider_task_id=reference.task_id, tracking_seconds=self.limits.tracking_seconds,
                    expected_stage=SUBMISSION_UNKNOWN,
                )

    async def _poll(self, task_id: str) -> None:
        """单次查询失败可延后再查；跟踪截止后最终查询仍未完成则结束本地任务。"""
        # CancelledError must escape so shutdown can resume polling on restart.
        # pylint: disable=try-except-raise
        try:
            async with asyncio.timeout(self.limits.execution_seconds):
                task = await self._load(task_id, handle_remote_cancel=True)
                if task is None:
                    return
                if task.provider_task_id is None:
                    await self._lookup_submission(task)
                    return
                if (task.target_type == "canvas_node" and task.stage == "saving"
                        and task.remote_status == "succeeded" and not task.cancel_requested_at):
                    # 先按任务和位置复用已保存的原件。仅缺字节时查询原任务刷新下载地址。
                    try:
                        await self._save(task, None)
                        return
                    except MediaSourceRequired:
                        pass
                keep_tracking = _tracks_kling_external_id(task)
                cfg = await restore_media_config(self.sessions, task, tracking=True)
                provider = bind_media_provider(cfg, client=self.client)
                reference = RemoteTaskReference(task.kind, task.provider_task_id, _kling_omni(task), strict_task_id=keep_tracking)
                try:
                    if task.cancel_requested_at and task.remote_status not in REMOTE_CANCEL_SENT:
                        async with self.sessions.begin() as db:
                            sending = await TaskService(db).begin_remote_cancel(task_id)
                        if not sending:
                            return
                        profile = ModelCapabilityProfile.model_validate(
                            (task.input_snapshot.get("execution_config") or {}).get("capability_profile") or {},
                        )
                        outcome = ("unsupported" if "remote_cancel" in profile.model_fields_set and not profile.remote_cancel
                                   else await provider.cancel(reference))
                        async with self.sessions.begin() as db:
                            await TaskService(db).record_remote_cancel(task_id, outcome)
                        return
                    observed = await provider.poll(reference)
                except (httpx.TransportError, httpx.HTTPStatusError, ProviderDataError) as error:
                    if isinstance(error, ProviderDataError) and not keep_tracking:
                        raise
                    if isinstance(error, httpx.HTTPStatusError) and error.response.status_code in REMOTE_TASK_ACCESS_STATUSES:
                        raise MediaTrackingInterrupted("当前供应商账号无法访问此远端任务") from error
                    if not keep_tracking and task.deadline_at and task.deadline_at <= utcnow():
                        await self._fail(task_id, "tracking_timeout", "供应商状态跟踪超时")
                    else:
                        async with self.sessions() as db:
                            await TaskService(db).record_poll_result(task_id, error=self._error_message(error),
                                next_poll_seconds=15, keep_tracking=keep_tracking)
                            await db.commit()
                    return
                async with self.sessions() as db:
                    await TaskService(db).record_poll_result(
                        task_id, remote_status=observed.status, failure_message=observed.failure_message,
                        keep_tracking=keep_tracking,
                    )
                    await db.commit()
                if observed.status == "succeeded":
                    await self._save(task, observed.outputs)
                elif observed.status == "running" and not keep_tracking and task.deadline_at and task.deadline_at <= utcnow():
                    await self._fail(task_id, "tracking_timeout", "供应商状态跟踪超时")
        except asyncio.CancelledError:
            # 已有远端 ID 的任务不因本地退出而失败，下次启动继续查询同一 ID。
            raise
        except TimeoutError as error:
            if not await self._resume_canvas_output(task_id, error):
                await self._handle_poll_timeout(task_id, error)
        except (httpx.HTTPError, StorageFailure, OperationalError) as error:
            if not await self._resume_canvas_output(task_id, error):
                await self._fail(task_id, "result_failed", self._error_message(error))
        except DispatchDenied as error:
            await self._fail(task_id, error.code, str(error))
        except MediaTrackingInterrupted as error:
            await self._fail(task_id, TASK_TRACKING_INTERRUPTED, str(error))
        except Exception as error:
            await self._fail(task_id, "result_failed", self._error_message(error))
        # pylint: enable=try-except-raise

    async def _resume_canvas_output(self, task_id, error):
        """仅对远端已成功的画布任务有限次续收，保留原任务号和已登记文件。"""
        async with self.sessions.begin() as db:
            step = ("下载" if isinstance(error, httpx.HTTPError) else
                    "保存" if isinstance(error, StorageFailure) else "收取或发布")
            return await TaskService(db).resume_canvas_output(task_id, self.worker_id, step)

    async def _handle_poll_timeout(self, task_id: str, error: TimeoutError) -> None:
        async with self.sessions.begin() as db:
            task = await db.get(Task, task_id)
            if task and _tracks_kling_external_id(task):
                if task.provider_task_id:
                    await TaskService(db).record_poll_result(task_id, error=self._error_message(error),
                                                            next_poll_seconds=15, keep_tracking=True)
                return
            await TaskService(db).finish(task_id, error_code="result_failed", error=self._error_message(error))

    async def _save(self, task: Task, outputs) -> None:
        """独立限制下载并发，逐个保存部分结果，全部完成后原子交付终态。"""
        expected = int((task.input_snapshot.get("operation_input") or {}).get("count", 1))
        if outputs is None:
            outputs = [None] * expected
        if len(outputs) != expected:
            raise ProviderDataError("provider_output_count_mismatch")
        async def current_inputs(db):
            # 远端成功只证明生成完成，仍需核实当前可用的输入依据。
            if "archive_source" in task.input_snapshot:
                await archive_basis(db, task)
            await load_media_inputs(db, task, archiving=True)
            return db.access

        async def authorize():
            await verify_execution(self, task, current_inputs)

        async with self.download_slots:
            self.phases[task.id] = "download"
            if task.execution_mode == TaskExecutionMode.direct:
                async with self.sessions.begin() as db:
                    await TaskService(db).report_progress(task.id, progress=None, stage="saving")
            for ordinal, output in enumerate(outputs):
                if await self._load(task.id) is None:
                    return
                access = await verify_execution(self, task)
                await store_media_output(access.sessions(), self.client, task_id=task.id, ordinal=ordinal,
                                         kind=task.kind, output=output, authorize=authorize,
                                         verify_image=task.target_type == 'canvas_node' and
                                         task.kind == 'image_generation')
            deliver = deliver_media
            if task.target_type in {"character_look_image_slot", "actor_portrait"}:
                access = await verify_execution(self, task, current_inputs)
                deliver = await prepare_portrait_delivery(access, task.id)
        access = await verify_execution(self, task, current_inputs)
        async with access.session() as db:
            await TaskService(db).finish(task.id, deliver=deliver)
            await db.commit()

    async def _text(self, task: Task, budget=None) -> None:
        """先解析模型后释放事务；同步 Agent 在有界线程池执行，结果统一交付。"""
        if task.kind == "canvas_check":
            await self._canvas_check(task)
            return
        if task.target_type == "canvas_node" or task.target_type in APPEARANCE_TEXT_TARGETS:
            await self._generated_text(task)
            return
        stopped = Event()
        interactive = (task.kind == 'directing_storyboard' and
                       task.input_snapshot.get('storyboard_request', {}).get('interactive', False))
        version = task.input_snapshot.get("agent_output_version")
        operation = ONE_SHOT_AGENTS.get((task.kind, version))
        # 已迁移的一次性任务及分镜检查要求版本化快照。
        if version is None and (task.kind.startswith("script_") or task.kind == STORYBOARD_CHECK_KIND):
            raise ProviderDataError("旧任务快照已退役，请从业务入口重新提交")
        if version is not None and operation is None:
            raise ProviderDataError("task_agent_version_unavailable")
        async with self.sessions() as db:
            if task.kind in METERED_OPERATIONS:
                editor_admission(task, db.access.principal)
            agent_input = task.input_snapshot.get('agent_input', {})
            if task.input_snapshot.get('prior_members'):
                agent_input = {**agent_input, 'prior_members': task.input_snapshot['prior_members']}
            known = []
            if clue_id := task.input_snapshot.get('clue_task'):
                context = await db.get(Task, clue_id)
                if context:
                    known = context.result['clues'] if context.status == 'succeeded' else context.input_snapshot.get('retained_clues', [])
                if 'sequence_id' in agent_input:
                    clues = [clue for clue in known
                             if any(item['scene_id'] == agent_input['sequence_id'] for item in clue['evidence'])]
                    agent_input = {**agent_input, 'chapter_clues': agent_input['chapter_clues'] + clues}
            if operation or task.kind == "directing_storyboard":
                basis = ModelExecutionBasis.model_validate(task.input_snapshot["model_execution_basis"])
                cfg = (await _budgeted_text_model(db, task, basis) if budget else
                       await resolve_task_model_execution(db, basis, ModelCategoryKey.text))
                params, model_name, profile = runtime_text_parameters(basis.model_params, cfg), basis.model_name, basis.capability_profile
                if production := task.input_snapshot.get('production_execution_basis'):
                    await resolve_task_model_execution(
                        db, ModelExecutionBasis.model_validate(production['model']), ModelCategoryKey(production['category']),
                    )
            else:
                model = await db.get(Model, task.input_snapshot.get("model_id"))
                provider = await db.get(Provider, task.provider_id) if task.provider_id else None
                if model is None or provider is None or model.category != ModelCategoryKey.text or model.provider_id != provider.id:
                    raise ProviderDataError("text_model_unavailable")
                cfg = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
                if cfg.provider_key != task.input_snapshot.get("provider_key"):
                    raise ProviderDataError("provider_route_changed")
                basis = freeze_model_execution(model, provider, cfg)
                params, model_name, profile = dict(model.params or {}), task.input_snapshot["model_name"], model.capability_profile
            params.update(model=model_name, api_key=cfg.api_key, base_url=cfg.base_url,
                          max_retries=0, timeout=self.limits.request_seconds)
            if task.kind == "text_chat" or interactive or (operation and task.public_text_field):
                params["http_async_client"] = self.client
            if task.kind != "text_chat":
                params["callbacks"] = [ScriptStopHandler(stopped, monotonic() + self.limits.execution_seconds)]
            if task.kind in METERED_OPERATIONS:
                usage = EditorUsage(task.id, cfg.provider_key, model_name)
                active_editor_usage.set(usage)
            directing = task.kind in {"directing_storyboard", STORYBOARD_CHECK_KIND, "directing_object_extract", "directing_shooting_check", "directing_divide", "directing_design", "directing_review", "directing_review_revision"}
            if directing:
                # 长工作单持续接收分片，避免非流式等待完整响应触发读取超时。
                params["streaming"] = True
            if (directing or task.kind == "text_chat") and not params.get("use_responses_api"):
                params["extra_body"] = {**params.get("extra_body", {}), "enable_thinking": False}
            declaration = ModelCapabilityProfile.model_validate(profile or {})
            capability = describe_operation(cfg.provider_key, model_name, declaration, operation="chat").features
            reserve = None
            if task.kind in METERED_OPERATIONS:
                def reservation_control(current):
                    state = {**current.execution_progress, "model": current.input_snapshot["model_execution_basis"]}
                    return reply_reservation(state, basis)

                reserve = editor_reservation(params, declaration, self.worker_id, reservation_control=reservation_control)
            llm = build_langchain_chat(provider_key=cfg.provider_key, tools_available=capability.tool_results,
                                       authorize=text_dispatch(
                                           self, task, basis, cfg, budget, reserve=reserve,
                                           validate=validate_simplification if operation is SCRIPT_SIMPLIFICATION else None,
                                       ), **params)
            if budget:
                budget.provider, budget.model = cfg.provider_key, model_name
                budget.configure_output(params, capability)
            if budget and not interactive:
                llm = BudgetedModel(llm, budget)
            stage = {"directing_storyboard": "extracting_storyboard", STORYBOARD_CHECK_KIND: 'reviewing_storyboard',
                     "directing_object_extract": "extracting_objects"}.get(task.kind)
            if task.input_snapshot.get('review_retry_from'):
                stage = task.input_snapshot.get('review_retry_stage', 'reviewing_storyboard')
            elif interactive and (task.result or {}).get('document'):
                stage = 'rechecking_storyboard' if task.result.get('review_repair') else 'reviewing_storyboard'
            if stage:
                await TaskService(db).report_progress(task.id, progress=None, stage=stage)
                await db.commit()
        if task.kind == 'directing_storyboard':
            harness = StoryboardHarness(llm, self.limits.execution_seconds, budget=budget,
                used_seconds=(task.execution_state or {}).get('used_seconds', 0),
                tools_available=capability.tool_results, max_input_tokens=capability.max_input_tokens) if interactive else None
            await self._storyboard_task(task, harness or llm, stopped, harness=harness)
            return
        if task.kind == 'directing_object_organize':
            from app.services.chapters import storyboard_batches, storyboard_organization as organization
            async with self.sessions() as db:
                positions, reviewed = {}, []
                row, original = await organization.members(db, task, positions=positions, reviewed=reviewed)
                previous = await db.get(Task, task.retry_of_task_id) if task.retry_of_task_id else None
                receipts = (previous.result or {}).get('organization_batches', []) if previous else []
            candidates = organization.proposals(original)
            context = [{**item, 'clues': list(item['clues'])} for item in task.input_snapshot['scene_context']]
            for item in context:
                item['clues'].extend(dict(id=f'supplement:{index}', **clue) for index, clue in enumerate(known)
                                     if any(source['scene_id'] == item['scene'] for source in clue['evidence']))
            def preview(groups, result):
                return organization.preview(row, task, original, groups, result, context, positions, reviewed)
            loop = asyncio.get_running_loop()

            async def save_batch(saved):
                async with self.sessions.begin() as db:
                    await TaskService(db).record_chapter_request(budget, self.worker_id, False, organization=saved)

            def checkpoint_batch(saved):
                asyncio.run_coroutine_threadsafe(save_batch(saved), loop).result()

            payload = dict(candidates=candidates, context=context, receipts=receipts,
                           checkpoint=checkpoint_batch if budget else None,
                           saved=(task.execution_state or {}).get('organization'),
                           guards={key: item['guard'] for key, item in original.items()}, max_tokens=capability.max_input_tokens, preview=preview,
                           invoke=operation.invoke, stopped=stopped, retry=task.input_snapshot.get('retry_batches'))
            try:
                async with asyncio.timeout(budget.remaining_seconds if budget else None):
                    groups, result = await self._run_script(task, llm, payload, stopped, execute=storyboard_batches.organize)
            except TimeoutError:
                if not budget or budget.remaining_seconds:
                    raise
                groups, result = storyboard_batches.timeout_result(payload, budget)

            if budget:
                added = task.input_snapshot.get('organization_increment', 0)
                result['organization_budget'] = dict(
                    original=budget.requests - added, added=added, limit=budget.requests,
                    used=budget.usage['requests'], remaining=max(0, budget.requests - budget.usage['requests']),
                    approved_by_task=task.retry_of_task_id if added else None)
            if result.get('failed_batches'):
                result['sources'] = task.input_snapshot.get('organization_sources') or task.result or {}

            async def publish_groups(db, current):
                await organization.deliver(db, current, original, groups, result, context)

            access = await verify_execution(self, task)
            async with access.session() as db, db.begin():
                await TaskService(db).finish(task.id, result=result, deliver=publish_groups)
            return
        if task.kind == STORYBOARD_CHECK_KIND:
            assert operation is not None
            await self._run_saved_storyboard_review(task, llm, stopped, execute=operation.invoke)
            return
        if task.kind == "text_chat":
            roles = {"system": SystemMessage, "user": HumanMessage, "assistant": AIMessage}
            messages = task.input_snapshot["operation_input"]["messages"]
            response = await llm.ainvoke([roles[item["role"]](content=item["content"]) for item in sorted(messages, key=lambda item: item["sequence"])])
            text = response.content
            if not isinstance(text, str) or not text.strip():
                raise ProviderDataError("text_result_empty")
            result = {"text": text, "model_id": task.input_snapshot["model_id"]}

            async def deliver(db, current):
                """任务成功事务中追加助手消息；重复终结不会再次调用。"""
                messages = await append_experiment_messages(db, session_id=current.target_id,
                    drafts=[ExperimentMessageDraft(role="assistant", content=text)])
                result["assistant_message_id"] = messages[0].id
        else:
            if operation and task.public_text_field:
                async def publish(delta: str) -> bool:
                    access = await verify_execution(self, task)
                    async with access.session() as db, db.begin():
                        return await TaskService(db).append_public_text(task.id, delta, field=task.public_text_field)

                generated = await operation.invoke_streaming(llm, task.input_snapshot["agent_input"], publish)
                if generated is None:
                    return
            elif operation:
                generated = await self._run_script(task, llm, agent_input, stopped, execute=operation.invoke)
            else:
                generated = await self._run_script(task, llm, task.input_snapshot["run_args"], stopped)
            result = generated.model_dump()
            if task.target_type == 'storyboard_clues':
                result['clues'].extend(task.input_snapshot.get('retained_clues', []))

            deliver = None
            if operation is SCRIPT_SIMPLIFICATION:
                deliver = deliver_simplification(result, self.worker_id)
            elif task.kind == "directing_object_extract" and task.target_type == "storyboard_objects":
                from app.services.directing.scene_objects import match_reextraction, storyboard_extraction
                result = storyboard_extraction(generated, task.input_snapshot["agent_input"])
                match_reextraction(result, task.input_snapshot.get("prior_members", []))

                async def deliver(db, current):
                    from app.services.chapters.storyboard_objects import supplement_manual_sources
                    await supplement_manual_sources(db, current, result)

            elif task.kind == "directing_object_extract":
                from app.services.directing.scene_objects import SceneObjectService

                async def deliver(db, current):
                    """成功任务与候选准备在同一事务交付。"""
                    try:
                        candidate = await SceneObjectService(db, current.project_id).complete_extraction(current, generated)
                    except RevisionConflict as error:
                        raise DirectingOutputError(str(error)) from error
                    result.clear()
                    result.update(candidate.model_dump(mode="json"))

            elif task.kind == "chapter_analysis":
                from app.services.chapters.analysis import deliver_analysis

                async def deliver(db, current):
                    try:
                        await deliver_analysis(db, current, result)
                    except HTTPException as error:
                        if error.status_code == 403 and chapter_entry(current):
                            raise DispatchDenied(message="无权采用本章分析结果") from error
                        raise

            elif task.kind == "directing_review_revision":
                async def deliver(db, current):
                    """候选和服务端预览同时完成，展示历史无需重读模型配置。"""
                    candidate = await ReviewRevisionService(db, current.project_id).complete_candidate(current, result)
                    result.clear()
                    result.update(candidate.model_dump(mode="json"))
        access = await verify_execution(self, task, recording_result=True)
        async with access.session() as db:
            if task.target_type == 'storyboard_division':
                from app.services.chapters.storyboard_generation import finish_analysis
                await finish_analysis(db, task, result)
            else:
                await TaskService(db).finish(task.id, result=result, deliver=deliver)
            await db.commit()
            if self.tracing and task.target_type == 'chapter_analysis':
                from app.output_tracing import adoption, fact_outcome
                adoption(result.get('applied'))
                if task.input_snapshot.get('agent_input', {}).get('facts_only'):
                    fact_outcome(result)
                elif task.input_snapshot.get('agent_input', {}).get('outline_only') and result.get('applied'):
                    from app.output_tracing import pending_outline
                    pending_outline()

    async def _storyboard_task(self, task: Task, llm, stopped: Event, *, harness: StoryboardHarness | None = None) -> None:
        """Review the frozen draft, optionally repair once, then publish only the verified candidate."""
        args = task.input_snapshot['run_args']
        targeted = task.input_snapshot.get('review_targeted_repair')
        repair = None
        if harness:
            await harness.load_design_guidance()
        source_id = task.input_snapshot.get('review_retry_from')
        prior = task.result or {}
        resume = (task.storyboard_interaction or {}).get('resume') or {}
        if harness and resume.get('proposal') and resume['answer']['action'] == 'agree':
            prior = await self._resume_storyboard_replan(task, harness, stopped, prior, resume)
        if harness and prior and prior.get('document') and prior.get('production_conflicts'):
            await self._decide_storyboard_production_conflict(task, harness, stopped, prior)
            prior = None
        if prior is None:
            return
        recovered_repair = (task.storyboard_interaction or {}).get('repair') or {}
        guidance = recovered_repair.get('guidance')
        interrupted_attempt = False
        if harness and 'document' in prior:
            checkpoint = dict(prior)
            repair = checkpoint.get('review_repair')
            if saved_review := checkpoint.pop('review', None):
                review = StoryboardReviewReport.model_validate(saved_review)
            elif (checkpoint.get('repair_details') or {}).get('status') == 'attempted':
                review = StoryboardReviewReport.model_validate(checkpoint['review_repair']['report'])
                interrupted_attempt = True
            else:
                checkpoint = await self._write_storyboard_prompts(task, llm, stopped, checkpoint, prior,
                    repair_guidance=dict.fromkeys(recovered_repair.get('prompt_ids', []), guidance))
                review = await self._review_storyboard_checkpoint(task, llm, stopped, checkpoint, guidance=guidance)
        else:
            if source_id:
                async with self.sessions() as db:
                    source = await db.get(Task, source_id)
                    saved = source.result
                generated = SceneStoryboard.model_validate(saved['review_draft'])
                if saved['review_production']:
                    generated.attach_production(StoryboardOrganization.model_validate({'shots': saved['review_production']}))
                repair = None if targeted else saved.get('review_repair')
            else:
                if harness:
                    generated = await self._prepare_interactive_draft(task, harness, stopped)
                    if generated is None:
                        return
                else:
                    generated = await self._run_script(task, llm, args, stopped)
                async with self.sessions() as db:
                    await TaskService(db).report_progress(task.id, progress=None, stage='assembling_storyboard')
                    await db.commit()
            # 补漏只替换对象引用。沿用原制作计划，按输入指纹复用未受影响的片段提示词。
            backfill = task.input_snapshot.get('chapter_backfill')
            if backfill:
                async with self.sessions() as db:
                    saved = (await db.get(Task, task.input_snapshot['chapter_revision_from'])).result
                if saved.get('review_production'):
                    generated.attach_production(StoryboardOrganization.model_validate({'shots': saved['review_production']}))
            elif harness and args.get('model_aware_production') and args.get('production_capability') and not source_id:
                async with self.sessions() as db:
                    latest = (await db.get(Task, task.id)).result or {}
                    if not await self._save_storyboard_checkpoint(db, task, {**latest, **self._storyboard_draft_data(generated)},
                                                                   'assembling_storyboard'):
                        return
                stopped.clear()
                generated = await self._run_script(task, harness, {**args, 'draft': generated}, stopped,
                                                   execute=plan_storyboard_production)
            async with self.sessions() as db:
                checkpoint = await self._prepare_storyboard_checkpoint(db, task, generated, repair)
                prior = saved if source_id or backfill else (await db.get(Task, task.id)).result or {}
                structure_history = prior.get('structure_history') or prior.get('storyboard_structure')
                if structure_history:
                    checkpoint['structure_history'] = structure_history
                if source_id and not targeted and saved.get('repair_details'):
                    checkpoint['repair_details'] = saved['repair_details']
                if harness:
                    checkpoint['skills'] = harness.skills
                stage = 'rechecking_storyboard' if repair else 'repairing_storyboard' if targeted else 'reviewing_storyboard'
                if not await self._save_storyboard_checkpoint(db, task, checkpoint, stage):
                    return
            if harness and checkpoint.get('production_conflicts'):
                await self._decide_storyboard_production_conflict(task, harness, stopped, checkpoint)
                return
            checkpoint['prompt_repair'] = prior.get('prompt_repair', {})
            checkpoint = await self._write_storyboard_prompts(task, llm, stopped, checkpoint, prior)
            review = (StoryboardReviewReport.model_validate(targeted['report']) if targeted and not repair
                      else await self._review_storyboard_checkpoint(task, llm, stopped, checkpoint))
        if interrupted_attempt:
            checkpoint['decision_reason'] = '分镜修正已中断，已保留草案与最近一次审查结果。'
        elif harness and review.state != 'passed' and not (targeted or task.input_snapshot.get('review_exact_plan')):
            checkpoint, review = await self._decide_storyboard_issues(
                task, harness, stopped, checkpoint, review, attempted=recovered_repair.get('attempted_scopes', ()))
        else:
            may_repair = (not source_id or targeted) and (targeted or not task.input_snapshot.get('review_exact_plan'))
            if not repair and may_repair and review.state == 'conflict' and (args['mode'] == 'complete' or any(issue.prompt_unit_ids for issue in review.issues)):
                selected = StoryboardReviewReport.model_validate({'issues': [targeted['issue']]}) if targeted else review
                checkpoint, review = await self._repair_storyboard_checkpoint(task, llm, stopped, generated, checkpoint, review, selected)
        if checkpoint is None:
            return
        if args.get('original_shots'):
            check_fixed_camera(args, checkpoint['review_draft'], review)
        details = checkpoint.get('repair_details')
        if details and details['status'] == 'applied':
            details['reason'] = ('修正已完成并通过复查。' if review.state == 'passed' else
                                 '修正已完成，复查仍存在设计冲突。' if review.state == 'conflict' else
                                 '修正已完成，复查仍有依据不足的提示。')
        access = await verify_execution(self, task)
        async with access.session() as db:
            candidate = {key: checkpoint[key] for key in ('base_revision', 'document')}
            if harness or review.state == 'conflict' or task.input_snapshot.get('reextract_canvas_id'):
                candidate.update({key: checkpoint[key] for key in (
                    'review_draft', 'review_production', 'production_notes', 'prompt_drafts') if key in checkpoint})
            for key in ('reviewed_plan_fingerprint', 'approved_change_question', 'approved_production', 'unresolved_replan'):
                if key in checkpoint:
                    candidate[key] = checkpoint[key]
            result = {**candidate, 'review_state': review.state,
                'review': review.model_dump(mode='json'),
                **({'review_state': 'incomplete'} if checkpoint.get('unresolved_replan') else {}),
                'prompt_inputs': checkpoint.get('prompt_inputs', {}), 'prompt_state': checkpoint.get('prompt_state'),
                'prompt_repair': checkpoint.get('prompt_repair', {}),
                'review_repair': checkpoint.get('review_repair'),
                'repair_details': checkpoint.get('repair_details'),
                'rechecked_storyboard_shots': checkpoint.get('rechecked_storyboard_shots', []),
                'structure_history': checkpoint.get('structure_history')}
            if self.tracing:
                from app.output_tracing import storyboard_result
                storyboard_result(result)
            if checkpoint.get('decision_reason'):
                result['decision_reason'] = checkpoint['decision_reason']
            if task.target_type == 'storyboard_draft':
                from app.services.chapters.storyboard_generation import finish_draft_task
                await finish_draft_task(db, task, result)
            elif harness:
                from app.services.directing.scene_storyboard import SceneStoryboardService
                await SceneStoryboardService(db, task.project_id).finish_interactive_storyboard(
                    task, {**result, 'skills': harness.skills})
            else:
                await TaskService(db).finish(task.id, result=result)
            await db.commit()

    async def _resume_storyboard_replan(self, task, harness, stopped, prior, resume):
        """Execute the exact approved operation before returning to ordinary review."""
        from app.services.directing.scene_storyboard import SceneStoryboardService

        question = resume['question']
        if prior.get('approved_change_question') == question['id']:
            return prior
        args = approved_production_args(storyboard_run_args(task, prior), resume)
        stopped.clear()
        try:
            if resume.get('phase') == 'structure_replan':
                structure = shared_scope_for_replan(task, prior, question['draft_revision'])
                if not structure or not structure.candidate:
                    raise DirectingOutputError('确认时所见的范围修正无法核实，已保留草案。')
                prior = {**prior, **self._storyboard_draft_data(structure.candidate),
                         'structure_history': prior['storyboard_structure']}
            elif approved_draft_revision(prior) != question['draft_revision']:
                raise DirectingOutputError('确认时所见的草案已更新，已保留草案。')
            async with self.sessions() as db:
                await SceneStoryboardService(db, task.project_id).validate_replan_basis(task)
                if capability := resume.get('capability'):
                    if not await matches_model_choice(db, args['production_model_id'], capability, question):
                        raise DirectingOutputError('已同意的视频模型或能力已变化，已保留草案。')
                if not await self._save_storyboard_checkpoint(db, task, prior, 'replanning_storyboard'):
                    return None
            generated = await self._run_script(task, harness, {
                **args, 'prior_draft': prior['review_draft'], 'approved_change': resume['proposal'],
            }, stopped, execute=replan_storyboard)
            args = carry_approved_production_references(args, prior['review_draft'], generated, resume['proposal'])
            approved = {key: args[key] for key in ('production_capability', 'production_model_id', 'allow_shot_reorder',
                                                   'excluded_production_references')
                        if args.get(key) != task.input_snapshot['run_args'].get(key)}
            if args.get('production_capability'):
                stopped.clear()
                generated = await self._run_script(task, harness, {**args, 'draft': generated}, stopped,
                                                   execute=plan_storyboard_production)
            async with self.sessions() as db:
                checkpoint = await self._prepare_storyboard_checkpoint(db, task, generated, None, args=args)
                checkpoint.update(approved_change_question=question['id'], skills=harness.skills, approved_production=approved)
                if prior.get('structure_history'):
                    checkpoint['structure_history'] = prior['structure_history']
                if not await self._save_storyboard_checkpoint(db, task, checkpoint, 'reviewing_storyboard',
                                                               used_seconds=harness.budget.used_seconds):
                    return None
        except (DirectingOutputError, TimeoutError, HTTPException, RevisionConflict) as error:
            reason = ('已确认方案未能在预算内完成，已保留草案。' if isinstance(error, TimeoutError) else
                      '已同意的视频模型不可用，已保留草案。' if isinstance(error, HTTPException) else str(error))
            access = await verify_execution(self, task)
            async with access.session() as db, db.begin():
                result = {**prior, 'review_state': 'incomplete', 'decision_reason': reason,
                          'approved_change_question': question['id'], 'unresolved_replan': True}
                if task.target_type == 'storyboard_draft':
                    from app.services.chapters.storyboard_generation import finish_draft_task
                    await finish_draft_task(db, task, result)
                else:
                    await SceneStoryboardService(db, task.project_id).finish_interactive_storyboard(task, result)
            return None
        return checkpoint

    async def _decide_storyboard_production_conflict(self, task, harness, stopped, checkpoint):
        """Keep hard production conflicts outside the separately acceptable semantic risks."""
        from app.services.directing.scene_storyboard import SceneStoryboardService

        report = StoryboardReviewReport(issues=[{
            'kind': 'conflict', 'shot_ids': [conflict['shot_id']],
            'requirements': conflict['requirements'][:1200], 'suggestion': '核对制作时长、参考和镜头安排',
        } for conflict in checkpoint['production_conflicts']])
        if task.target_type == 'storyboard_draft':
            # 章节草稿没有场次工作台的交互会话，保留本场候选并禁止交付或承接。
            from app.services.chapters.storyboard_generation import finish_draft_task
            access = await verify_execution(self, task)
            async with access.session() as db, db.begin():
                await finish_draft_task(db, task, {**checkpoint, 'review_state': 'incomplete',
                    'review': report.model_dump(mode='json')})
            return
        options = await self._storyboard_replan_models(task, checkpoint) if harness.tools_available else {}
        _, pending = await self._run_storyboard_decision(task, harness, stopped, checkpoint, report, None, models=options)
        if pending:
            await self._pause_storyboard_decision(task, harness, checkpoint, pending, phase='production')
            return
        async with self.sessions.begin() as db:
            await SceneStoryboardService(db, task.project_id).finish_interactive_storyboard(
                task, {**checkpoint, 'review_state': 'incomplete',
                       'decision_reason': '已保留分镜草案。' + checkpoint['production_conflicts'][0]['requirements']})

    async def _storyboard_replan_models(self, task, checkpoint):
        """Provide only real selectable alternatives to the production decision loop."""
        current = storyboard_run_args(task, checkpoint).get('production_model_id')
        async with self.sessions() as db:
            result = await list_canvas_model_options(db, category=ModelCategoryKey.video, purpose=None,
                                                     q='', cursor=None, page_size=12)
            alternatives = {}
            for entry in result.items:
                if entry.id == current:
                    continue
                detail = await get_canvas_model_option(db, entry.id)
                if detail.capability:
                    alternatives[entry.id] = {'name': entry.name, 'capability': detail.capability.model_dump(mode='json')}
            return alternatives

    async def _prepare_interactive_draft(self, task, harness, stopped):
        """Reuse bounded association repair for a schema-readable retained draft."""
        args = task.input_snapshot['run_args']
        prior = task.result or {}
        if 'review_draft' in prior:
            generated = SceneStoryboard.model_validate(prior['review_draft'])
            if prior.get('review_production'):
                generated.attach_production(StoryboardOrganization.model_validate({'shots': prior['review_production']}))
            return generated
        if candidate := task.input_snapshot.get('chapter_candidate'):
            if change := task.input_snapshot.get('chapter_change'):
                generated = await self._run_script(task, harness, {
                    **args, 'prior_draft': candidate, 'approved_change': change,
                }, stopped, execute=replan_storyboard)
            else:
                # 已验证的局部修订直接复用结构，仅重新建卡、检查和核对制作依据。
                generated = SceneStoryboard.model_validate(candidate)
            return generated
        if source_task_id := task.input_snapshot.get('production_plan_source'):
            async with self.sessions() as db:
                source = await db.get(Task, source_task_id)
                return SceneStoryboard.model_validate(source.result['review_draft'])
        if 'storyboard_structure' in prior:
            saved = prior['storyboard_structure']
        elif (resume := args.get('structure_resume')) and (
                not resume.get('correction_notes') and not resume.get('selected_option')
                and retained_draft_checks_available(resume, args)):
            saved = resume
        else:
            try:
                generated = await self._run_script(task, harness, args, stopped, execute=draft_storyboard)
            except DirectingOutputError as error:
                saved = error.storyboard_structure
                if not saved or not saved.get('draft') or saved.get('format_issues'):
                    raise
            else:
                return await self._check_source_named_identity(task, harness, stopped, generated)
        if saved.get('source_named_identity'):
            return await self._check_source_named_identity(task, harness, stopped, SceneStoryboard.model_validate(saved['draft']), saved)
        return await self._process_retained_draft(task, harness, stopped, args, saved)

    async def _process_retained_draft(self, task, harness, stopped, args, saved):
        """Preserve independently verified edits while resolving outstanding findings."""
        retained = diagnose_retained_structure(saved, args)
        subjects = repair_design_subjects(retained['draft'], args)
        revision = approved_draft_revision({'review_draft': retained['draft']})
        resume = (task.storyboard_interaction or {}).get('resume') or {}
        subjects = apply_subject_answer(subjects, retained['draft'], args, resume, revision)
        if subjects.details:
            saved = {**retained, 'draft': subjects.candidate.model_dump(mode='json'), 'grounded_repair_details': [
                *retained.get('grounded_repair_details', []), *subjects.details]}
            retained = diagnose_retained_structure(saved, args)
            saved = retained
        # Resolve an ungrounded shared role before asking about individual design subjects.
        identity_first = subjects.choice and any(
            basis[0]['name'] != basis[2] and basis[0]['id'] not in saved.get('resolved_identity_ids', [])
            for basis in identity_bases(saved['draft'], args))
        narrative_card = None
        if not identity_first:
            saved, narrative_card = await self._process_pending_notes(task, harness, stopped, saved, args)
        retained = diagnose_retained_structure(saved, args)
        if not retained['issues'] and not saved.get('grounded_repair_details'):
            failure = DirectingOutputError('分镜校验未完成，已保留草案。')
            failure.storyboard_structure = saved
            raise failure
        if retained['issues'] and saved.get('grounded_repair_details'):
            async with self.sessions() as db:
                if not await self._save_storyboard_checkpoint(db, task, {'storyboard_structure': saved}, 'repairing_structure'):
                    return None
        history = saved
        if not retained['issues'] or identity_first:
            if identity_first:
                saved = {**saved, 'remaining_checks': True}
            return await self._check_source_named_identity(task, harness, stopped, SceneStoryboard.model_validate(saved['draft']), saved)
        elif narrative_card:
            repair, pending, reason = None, narrative_card, None
        elif subjects.choice:
            choice = subjects.choice
            question = StoryboardQuestion(id=uuid4().hex, draft_revision=approved_draft_revision({'review_draft': saved['draft']}),
                **{key: choice[key] for key in ('question', 'impact', 'suggestion', 'shot_ids')})
            repair, pending, reason = None, {'question': question.model_dump(mode='json'), 'scope': choice['scope']}, None
        elif subjects.blocker:
            repair, pending, reason = None, None, subjects.blocker
        elif identity_bases(retained['draft'], args) and all('补漏对象名称必须来自原文' in issue for issue in retained['issues']):
            return await self._check_source_named_identity(task, harness, stopped, SceneStoryboard.model_validate(saved['draft']), saved)
        else:
            repair, pending, reason = await self._decide_storyboard_structure(task, harness, stopped, retained, args)
        if repair:
            return await self._save_repaired_draft(task, history, repair)
        if pending:
            await self._pause_storyboard_decision(task, harness, {'storyboard_structure': saved}, pending, phase='structure')
            return None
        failure = DirectingOutputError(reason)
        failure.storyboard_structure = {**saved, 'decision_reason': reason}
        raise failure

    async def _check_source_named_identity(self, task, harness, stopped, generated, history=None):
        """Resolve each grounded owning relationship against the current revision before writing."""
        args = task.input_snapshot['run_args']
        saved = dict(history or {})
        resolved = list(saved.get('resolved_identity_ids', []))
        for basis in identity_bases(generated.model_dump(mode='json'), args):
            if basis[0]['id'] in resolved:
                continue
            draft = generated.model_dump(mode='json')
            saved.update(source_named_identity=True, draft=draft, resolved_identity_ids=resolved)
            saved.setdefault('output', generated.model_dump_json())
            for key in ('issues', 'draft_issues', 'attempt_issues'):
                saved.setdefault(key, [])
            inputs = {'draft': draft, 'args': args, 'basis': basis, 'state': task.storyboard_interaction or {},
                      'remaining_checks': saved.get('remaining_checks', False)}
            stopped.clear()
            try:
                resolution = await self._run_script(task, harness, inputs, stopped, execute=resolve_identity)
            except DirectingOutputError as error:
                error.storyboard_structure = saved
                raise
            if resolution:
                candidate, pending, reason = resolution
                if pending:
                    await self._pause_storyboard_decision(task, harness, {'storyboard_structure': saved}, pending, phase='structure')
                    return None
                if reason:
                    failure = DirectingOutputError(reason)
                    failure.storyboard_structure = {**saved, 'decision_reason': reason}
                    raise failure
                generated = candidate
                saved = identity_history(saved, basis, candidate)
            resolved.append(basis[0]['id'])
        if saved.pop('remaining_checks', False):
            saved.pop('source_named_identity', None)
            saved.update(draft=generated.model_dump(mode='json'), resolved_identity_ids=resolved)
            return await self._process_retained_draft(task, harness, stopped, args, saved)
        if saved:
            validate_storyboard(generated, args)
            return await self._save_repaired_draft(task, saved, generated)
        return generated

    async def _process_pending_notes(self, task, harness, stopped, saved, args):
        if paths := pending_paths(saved, args):
            try:
                stopped.clear()
                saved, pending = await self._run_script(task, harness, {
                    'saved': saved, 'paths': paths, 'script_text': args['script_text'],
                    'state': task.storyboard_interaction or {}, 'source_explanations': args.get('source_explanations', []),
                    'shooting_notes': args.get('shooting_notes', []),
                }, stopped, execute=prepare_pending_notes)
            except DirectingOutputError as error:
                error.storyboard_structure = saved
                raise
            return saved, pending
        return saved, None

    async def _save_repaired_draft(self, task, history, repair):
        async with self.sessions() as db:
            saved = await self._save_storyboard_checkpoint(db, task, {
                'structure_history': history, **self._storyboard_draft_data(repair),
            }, 'assembling_storyboard')
        return repair if saved else None

    async def _decide_storyboard_structure(self, task, harness, stopped, retained, args):
        """Process remaining structural choices through the shared decision loop."""
        if resolution := self._resolve_shared_subject_scope(task, retained, args):
            return resolution
        repair = None

        async def correct(draft, report, _selected, approach, opinion, rejected, _scope):
            nonlocal repair
            guidance = {'selected_option': {'instruction': approach}, 'correction_notes': opinion or '',
                        'rejected_approaches': rejected}
            stopped.clear()
            try:
                repair = await self._run_script(task, harness, {**args, 'structure_resume': {**retained, **guidance}},
                                               stopped, execute=draft_storyboard)
            except DirectingOutputError:
                return draft, report
            finally:
                stopped.clear()
            return {**draft, 'review_draft': repair.model_dump(mode='json')}, StoryboardReviewReport(issues=[])

        scope = [shot['id'] for shot in retained['draft']['shots'] if any(
            f"设计 shot:{shot['id']}:" in issue for issue in retained['issues'])]
        report = StoryboardReviewReport.model_validate({'issues': [{
            'kind': 'conflict', 'shot_ids': (scope or [shot['id'] for shot in retained['draft']['shots']])[:30],
            'requirements': '；'.join(retained['issues'])[:1200], 'suggestion': '核对关联范围及原文依据',
        }]})
        decision, pending = await self._run_storyboard_decision(task, harness, stopped, {'review_draft': retained['draft']}, report, correct)
        return repair, pending, decision.reason

    @staticmethod
    def _resolve_shared_subject_scope(task, retained, args):
        """Wait for an answer before applying an independently verified scope proposal."""
        scope = 'structure:shared-subject-scope'
        state = task.storyboard_interaction or {}
        resume = state.get('resume') or {}
        choice = shared_subject_scope_choice(retained, args)
        answered = any(entry['scope'] == scope for entry in state.get('answers', {}).values())
        if choice is None or (answered and (resume.get('scope') != scope or resume['answer']['action'] == 'opinion')):
            return None
        if choice.candidate is None:
            return None, None, f'{choice.reason}目前无法核实可执行的范围修正，请明确角色身份或适用镜头。已保留分镜草案。'
        revision = approved_draft_revision({'review_draft': retained['draft']})
        if resume.get('scope') == scope and resume.get('phase') != 'structure_replan':
            if (resume['question']['draft_revision'], resume['question']['suggestion']) != (revision, choice.suggestion):
                return None, None, '草案已变更，请重新核对共享设计的适用范围。'
            if resume['answer']['action'] == 'agree':
                return choice.candidate, None, None
            return None, None, '已拒绝缩小共享设计的适用范围。请明确同名角色是否为同一身份，已保留分镜草案。'
        question = StoryboardQuestion(id=uuid4().hex, draft_revision=revision, question=choice.reason,
            impact=choice.impact, suggestion=choice.suggestion, shot_ids=choice.shot_ids)
        return None, {'question': question.model_dump(mode='json'), 'scope': scope}, None

    async def _decide_storyboard_issues(self, task, harness, stopped, checkpoint, review, *, attempted=()):
        """Bind the shared model tools to the current draft and the existing Worker validators."""
        async def repair(draft, report, selected, approach, opinion, rejected, scope):
            generated = SceneStoryboard.model_validate(draft['review_draft'])
            if draft['review_production']:
                generated.attach_production(StoryboardOrganization.model_validate({'shots': draft['review_production']}))
            try:
                candidate, checked = await self._repair_storyboard_checkpoint(task, harness, stopped, generated, draft, report, selected,
                    guidance={'repair_approach': approach, 'creator_opinion': opinion, 'rejected_approaches': rejected},
                    scope=scope)
                if candidate and (candidate.get('repair_details') or {}).get('status') == 'applied':
                    remaining = [issue for issue in report.issues if issue not in selected.issues]
                    added = [issue for issue in checked.issues if issue not in remaining]
                    blocking = next((issue for issue in added if issue.kind != 'suggestion'), None)
                    if blocking:
                        return {**draft, 'repair_details': {'status': 'rejected',
                            'reason': f'修正未消除原问题或产生新问题，已保留上次草案。复查发现：{blocking.requirements}',
                            'before_review': report.model_dump(mode='json'), 'changes': []}}, report
                    # 相邻镜头参与复查仅用于核对衔接，不能据此撤销未选中的问题。
                    checked = StoryboardReviewReport(issues=remaining + added)
                    async with self.sessions() as db:
                        if not await self._save_storyboard_checkpoint(db, task, {
                                **candidate, 'review': checked.model_dump(mode='json')}, 'reviewing_storyboard'):
                            raise DirectingOutputError('任务已取消')
                return candidate, checked
            finally:
                stopped.clear()

        if task.target_type == 'storyboard_draft':
            async with self.sessions() as db:
                if not await self._save_storyboard_checkpoint(db, task, {
                        **checkpoint, 'review': review.model_dump(mode='json')}, 'reviewing_storyboard'):
                    return None, review
        decision, pending = await self._run_storyboard_decision(
            task, harness, stopped, checkpoint, review, repair, attempted=attempted)
        checkpoint, review = decision.checkpoint, decision.review
        if pending:
            await self._pause_storyboard_decision(task, harness,
                {**checkpoint, 'review': review.model_dump(mode='json')}, pending)
            return None, review
        if review.state != 'passed':
            checkpoint['decision_reason'] = decision.reason
            if decision.requires_structure_decision():
                checkpoint['unresolved_replan'] = True
        return checkpoint, review

    async def _run_storyboard_decision(self, task, harness, stopped, checkpoint, review, repair, *, attempted=(), models=None):
        """Publish shared call identities and timings for each uninterrupted segment."""
        resume = (task.storyboard_interaction or {}).get('resume')
        segment = resume['question']['id'] if resume else 'initial'
        phase = 'review' if 'document' in checkpoint else 'structure'
        event_lock = asyncio.Lock()

        async def observe(**values):
            call = ChatToolCall(**{**values, 'id': f"{phase}:{segment}:{values['id']}"})
            async with event_lock, self.sessions.begin() as db:
                budget = harness.budget
                if values['state'] == 'started' and isinstance(budget, ChapterBudget):
                    budget.tool()
                    if task.target_type == 'storyboard_draft' and budget.operation_root:
                        budget.tool_value = values['name']
                        try:
                            await TaskService(db).record_chapter_request(budget, self.worker_id, None)
                        except BudgetExceeded:
                            budget.usage['tools'] -= 1
                            budget.stage['tools'] -= 1
                            raise
                        finally:
                            budget.tool_value = None
                await TaskService(db).publish_storyboard_tool(task.id, self.worker_id,
                    event=f'tool.{call.state}', payload=call.model_dump(mode='json'))

        stopped.clear()
        decision = StoryboardDecision(harness, task, checkpoint, review, repair, observe, models=models)
        decision.attempted.update(attempted)
        return decision, await decision.run()

    async def _pause_storyboard_decision(self, task, harness, draft, pending, *, phase='review'):
        async with self.sessions.begin() as db:
            await TaskService(db).pause_storyboard(task.id, self.worker_id, draft=draft,
                question=pending['question'], question_scope=pending['scope'], groups=pending.get('groups'),
                budget_usage=getattr(harness.budget, 'usage', None), alternatives=pending.get('alternatives'),
                used_seconds=harness.budget.used_seconds, phase=phase, proposal=pending.get('proposal'), capability=pending.get('capability'))

    async def _write_storyboard_prompts(self, task, llm, stopped, checkpoint, prior, *, repair_guidance=None, verified=None):
        """Persist each completed unit before proceeding; retry never repeats valid writing."""
        from app.output_tracing import storyboard_prompt
        from app.services.directing.storyboard_prompt import writing_inputs, input_identity, write_video_prompt, apply_video_prompt
        from app.schemas.generation_canvas import VideoModelCard
        document = CanvasDocument.model_validate(checkpoint['document'])
        saved_cards = {card['id']: card for card in prior.get('document', {}).get('cards', [])}
        identities = dict(prior.get('prompt_inputs', {}))
        from app.core.contracts.directing.storyboard_prompt import StoryboardPromptOutput
        checkpoint['prompt_inputs'] = {}
        checkpoint['prompt_drafts'] = dict(prior.get('prompt_drafts', {}))
        write_prompt = partial(write_video_prompt, guidance=llm.video_instructions) if isinstance(llm, StoryboardHarness) else write_video_prompt
        # 未揭示的称呼仅供本地核对，禁止把后文作为写作提示发给模型。
        hidden = task.input_snapshot['run_args'].get('unrevealed_names', {})
        for card in document.cards:
            if not isinstance(card, VideoModelCard):
                continue
            inputs = writing_inputs(document, card, task.input_snapshot['run_args'], checkpoint.get('production_notes', {}))
            if findings := checkpoint.get('prompt_repair', {}).get(card.id):
                inputs['review_findings'] = {**findings, **(repair_guidance or {}).get(card.id, {})}
            previous = saved_cards.get(card.id, {})
            draft = checkpoint['prompt_drafts'].get(card.id)
            source = "reused"
            if draft and identities.get(card.id) == input_identity(inputs, draft):
                apply_video_prompt(card, StoryboardPromptOutput.model_validate(draft), inputs['designs'])
            elif not card.generated_prompt or card.id in identities:
                checkpoint['prompt_state'] = 'pending'
                checkpoint['document'] = document.model_dump(mode='json')
                async with self.sessions() as db:
                    if not await self._save_storyboard_checkpoint(db, task, verified or checkpoint, 'writing_video_prompts'):
                        raise DirectingOutputError('任务已取消')
                stopped.clear()
                writer_inputs = inputs
                if findings:
                    segments = previous.get('prompt', {}).get('segments', [])
                    if segments:
                        writer_inputs = {**inputs, 'current_prompt': segments}
                result = await self._run_script(task, llm, writer_inputs, stopped, execute=write_prompt)
                if any(name in part.text for part in result.segments if part.kind == 'text'
                       for names in hidden.values() for name in names):
                    raise DirectingOutputError('提示词提前揭示后场称呼，请沿用本场称呼及遮挡')
                apply_video_prompt(card, result, inputs['designs'])
                source = "generated"
                checkpoint['prompt_drafts'][card.id] = result.model_dump(mode='json')
            storyboard_prompt(card, inputs, source)
            checkpoint['prompt_inputs'][card.id] = input_identity(inputs, checkpoint['prompt_drafts'].get(card.id))
            checkpoint['document'] = document.model_dump(mode='json')
            async with self.sessions() as db:
                if not await self._save_storyboard_checkpoint(db, task, verified or checkpoint, 'writing_video_prompts'):
                    raise DirectingOutputError('任务已取消')
        checkpoint['prompt_state'] = 'complete'
        if saved := task.input_snapshot.get('review_current_document'):
            from app.services.directing.scene_storyboard import SceneStoryboardService
            async with self.sessions() as db:
                planned, _ = await SceneStoryboardService(db, task.project_id).plan_extraction(task,
                    CanvasDocument.model_validate(saved), document,
                    StoryboardApplication(expected_revision=checkpoint['base_revision'],
                        overwrite_productions=task.input_snapshot.get('review_overwrite_productions', False),
                        overwrite_card_ids=task.input_snapshot.get('review_overwrite_card_ids', [])))
                checkpoint['effective_canvas'] = canvas_review_evidence(planned)
                checkpoint['reviewed_plan_fingerprint'] = canvas_review_fingerprint(planned)
        async with self.sessions() as db:
            if not await self._save_storyboard_checkpoint(db, task, verified or checkpoint, 'reviewing_storyboard'):
                raise DirectingOutputError('任务已取消')
        return checkpoint

    async def _run_saved_storyboard_review(self, task: Task, llm, stopped: Event, *, execute) -> None:
        """检查冻结的设计，并把报告和候选在同一事务交付。"""
        snapshot = task.input_snapshot
        targeted = snapshot.get('review_targeted_repair')
        prior = {}
        fresh_repair = False
        if source_id := snapshot.get('review_retry_from'):
            async with self.sessions() as db:
                source = await db.get(Task, source_id)
                prior = source.result or {}
                fresh_repair = bool(targeted and source.status == TaskStatus.succeeded)
        args = snapshot['agent_input']
        document = CanvasDocument.model_validate(prior.get('document', args['document']))
        checkpoint = {'base_revision': args['revision'], 'document': document.model_dump(mode='json'),
                      'review_state': 'pending', 'check_patches': prior.get('check_patches', []),
                      'review_repair': None if fresh_repair else prior.get('review_repair')}
        stage = 'rechecking_storyboard' if checkpoint['review_repair'] else 'repairing_storyboard' if targeted else 'reviewing_storyboard'
        async with self.sessions() as db:
            if not await self._save_storyboard_checkpoint(db, task, checkpoint, stage):
                return
        if targeted and not checkpoint['review_repair']:
            checkpoint, review = await self._repair_saved_storyboard(task, llm, stopped, document, checkpoint, targeted)
            if checkpoint is None:
                return
        elif not checkpoint['review_repair']:
            review = await self._run_script(task, llm, {'document': checkpoint['document'], 'revision': args['revision']},
                                            stopped, execute=execute)
        else:
            review = await self._recheck_saved_storyboard(task, llm, stopped, document, checkpoint.get('review_repair'))
        access = await verify_execution(self, task)
        async with access.session() as db:
            await TaskService(db).finish(task.id, result={**checkpoint, 'review_state': review.state,
                'review': review.model_dump(mode='json')})
            await db.commit()

    async def _recheck_saved_storyboard(self, task, llm, stopped, document, repair):
        """Check all saved evidence or merge results for the affected neighboring shots."""
        inputs = saved_review_inputs(document)
        if repair:
            inputs['recheck_shot_ids'] = repair['recheck_shot_ids']
        stopped.clear()
        report = await self._run_script(task, llm, inputs, stopped, execute=review_storyboard)
        return merge_recheck(StoryboardReviewReport.model_validate(repair['report']), report,
                             repair['recheck_shot_ids']) if repair else report

    async def _repair_saved_storyboard(self, task, llm, stopped, document, checkpoint, targeted):
        """Consume the requested correction before calling the external model."""
        previous = StoryboardReviewReport.model_validate(targeted['report'])
        selected = StoryboardReviewReport.model_validate({'issues': [targeted['issue']]})
        eligible = saved_repair_fields(document, selected)
        if not eligible:
            return checkpoint, previous
        repair = {'report': targeted['report'], 'recheck_shot_ids': []}
        checkpoint = {**checkpoint, 'review_repair': repair}
        async with self.sessions() as db:
            if not await self._save_storyboard_checkpoint(db, task, checkpoint, 'repairing_storyboard'):
                return None, previous
        inputs = {**saved_review_inputs(document), 'review': selected.model_dump(mode='json'),
                  'repair_targets': [target.model_dump(mode='json') for target, _, _ in eligible.values()]}
        stopped.clear()
        edits = await self._run_script(task, llm, inputs, stopped, execute=repair_storyboard)
        scope, changed = patch_saved_design(document, selected, edits)
        if not changed:
            return checkpoint, previous
        repair = {**repair, 'recheck_shot_ids': scope}
        checkpoint = {**checkpoint, 'review_repair': repair, 'document': document.model_dump(mode='json'),
                      'check_patches': [*checkpoint['check_patches'],
                                        {'issue': targeted['issue'], 'edits': edits.model_dump(mode='json')}]}
        async with self.sessions() as db:
            if not await self._save_storyboard_checkpoint(db, task, checkpoint, 'rechecking_storyboard'):
                return None, previous
        return checkpoint, await self._recheck_saved_storyboard(task, llm, stopped, document, repair)

    @staticmethod
    async def _prepare_storyboard_checkpoint(db, task, generated, repair, *, args=None):
        """Verify the exact draft against shared canvas rules before its next model call."""
        from app.services.directing.scene_storyboard import SceneStoryboardService

        service = SceneStoryboardService(db, task.project_id)
        try:
            candidate, production_notes = await service.complete_storyboard(task, generated, args=args)
            saved = task.input_snapshot.get('review_current_document')
            planned = None
            if saved:
                planned, _ = await service.plan_extraction(task, CanvasDocument.model_validate(saved), candidate.document,
                    StoryboardApplication(expected_revision=candidate.base_revision,
                        overwrite_productions=task.input_snapshot.get('review_overwrite_productions', False),
                        overwrite_card_ids=task.input_snapshot.get('review_overwrite_card_ids', [])))
        except (HTTPException, ValueError) as error:
            detail = getattr(error, 'detail', None)
            message = detail.get('message') if isinstance(detail, dict) else detail
            raise DirectingOutputError(message or '分镜结果无法建立有效画布') from error
        return {**candidate.model_dump(mode='json'), 'review_state': 'pending', 'production_notes': production_notes,
                **({'effective_canvas': canvas_review_evidence(planned),
                    'reviewed_plan_fingerprint': canvas_review_fingerprint(planned)} if planned else {}),
                **TaskWorker._storyboard_draft_data(generated), 'review_repair': repair}

    @staticmethod
    def _storyboard_draft_data(generated):
        return {'review_draft': generated.model_dump(mode='json'),
                'review_production': [{'id': shot.id, 'segments': [row.model_dump(mode='json') for row in segments]}
                                      for shot in generated.shots if (segments := generated.production_segments(shot.id))],
                **({'production_conflicts': [item.model_dump(mode='json') for item in generated.production_conflicts]}
                   if generated.production_conflicts else {})}

    @staticmethod
    async def _save_storyboard_checkpoint(db, task, checkpoint, stage, *, repair=None, used_seconds=None):
        """Commit the resume point before external I/O, with cancellation taking precedence."""
        service = TaskService(db)
        ready = await service.checkpoint_storyboard_review(task.id, checkpoint, stage=stage, repair=repair, used_seconds=used_seconds)
        if not ready:
            await service.finish(task.id, cancelled=True)
        await db.commit()
        return ready

    @staticmethod
    def _storyboard_review_inputs(task, checkpoint):
        args = task.input_snapshot['run_args']
        state = task.storyboard_interaction or {}
        accepted = state.get('answers', {}).get(checkpoint.get('approved_change_question'), {})
        storyboard = checkpoint['document'].get('storyboard') or {}
        origins = storyboard.get('origins', {})
        canvas_shot_ids = {shot['shot_id']: origins[shot['card_id']]['semantic_key'].removeprefix('shot:')
                           for shot in storyboard.get('shots', []) if shot['card_id'] in origins}
        return {**({'original_shots': args['original_shots']} if args.get('original_shots') else {}),
                'canvas_shot_ids': canvas_shot_ids, 'script_text': args['script_text'], 'mode': args['mode'],
                **({'shooting_notes': args['shooting_notes']} if args.get('shooting_notes') else {}),
                'objects': [{key: item[key] for key in ('id', 'kind', 'name', 'excerpt')} for item in args['objects']],
                **({'effective_canvas': checkpoint['effective_canvas']} if 'effective_canvas' in checkpoint else {}),
                **({'reviewed_creative_decision': accepted['proposal']} if accepted.get('proposal') else {}),
                'video_prompts': prompt_units(checkpoint),
                'storyboard_draft': checkpoint['review_draft']}

    async def _review_storyboard_checkpoint(self, task, llm, stopped, checkpoint, *, guidance=None):
        """Review a draft or resume rechecking without reopening its repair budget."""
        inputs = self._storyboard_review_inputs(task, checkpoint)
        if guidance and (changes := (checkpoint.get('repair_details') or {}).get('changes')):
            inputs['local_changes'] = changes
        if guidance and guidance.get('rejected_approaches'):
            inputs['rejected_approaches'] = guidance['rejected_approaches']
        repair = checkpoint.get('review_repair') or task.input_snapshot.get('chapter_recheck')
        if repair:
            scope = repair['recheck_shot_ids']
            if scope and 'effective_canvas' in inputs:
                # Kept manual dependencies can carry a change across the raw draft's shot scopes.
                scope = [shot['id'] for shot in inputs['effective_canvas']['shots']]
            inputs['recheck_shot_ids'] = scope
        if isinstance(llm, StoryboardHarness):
            args = task.input_snapshot['run_args']
            inputs['interactive_basis'] = {key: args.get(key, []) for key in ('source_explanations', 'shooting_notes')}
            async with self.sessions.begin() as db:
                await TaskService(db).report_progress(task.id, progress=None,
                    stage='rechecking_storyboard' if repair else 'reviewing_storyboard')
        stopped.clear()
        review = await self._run_script(task, llm, inputs, stopped, execute=review_storyboard)
        if repair:
            previous = StoryboardReviewReport.model_validate(repair['report'])
            # 邻镜只参与衔接复查，未被修改的独立问题仍须保留。
            review = merge_recheck(previous, review, repair.get('changed_shot_ids', inputs['recheck_shot_ids']))
            checkpoint['rechecked_storyboard_shots'] = inputs['recheck_shot_ids']
        elif checkpoint.get('approved_change_question'):
            checkpoint['rechecked_storyboard_shots'] = [shot['id'] for shot in inputs['storyboard_draft']['shots']]
        if self.tracing:
            from app.output_tracing import storyboard_review
            storyboard_review(review.state, bool(repair))
        return review

    @staticmethod
    async def _storyboard_protected_designs(db, task, *, lock=False):
        from app.services.directing.scene_storyboard import SceneStoryboardService

        snapshot = task.input_snapshot
        if task.target_type == 'storyboard_draft':
            return set()
        latest = await SceneStoryboardService(db, task.project_id).storyboard_repair_protections(
            snapshot['canvas_id'], task.target_id, lock=lock)
        return latest | set(snapshot.get('review_protected_designs', ()))

    async def _repair_storyboard_checkpoint(self, task, llm, stopped, generated, checkpoint, review, selected, *, guidance=None, scope=None):
        """Spend the single automatic attempt before sending it, then recheck the valid change."""
        prompt_ids = {unit for issue in selected.issues for unit in issue.prompt_unit_ids}
        recovery = {'guidance': guidance, 'scope': scope, 'prompt_ids': sorted(prompt_ids)} if scope else None
        # 复查结束前仅落盘最近核实的版本，中断后保留原问题，避免消费未通过的提示词和正文。
        verified = {**checkpoint, 'review_repair': {'report': review.model_dump(mode='json'), 'recheck_shot_ids': []},
                    'repair_details': {'status': 'attempted', 'reason': '局部修复尚未通过复查，保留原草案。',
                                       'before_review': review.model_dump(mode='json'), 'changes': []}} if recovery and task.target_type == 'storyboard_draft' else None
        if prompt_ids and (task.input_snapshot['run_args']['mode'] != 'complete' or not any(issue.repair_targets for issue in selected.issues)):
            from copy import deepcopy
            prior = deepcopy(checkpoint)
            checkpoint = deepcopy(checkpoint)
            known = {card['id'] for card in checkpoint['document']['cards'] if card.get('generated_prompt')}
            if not prompt_ids <= known:
                raise DirectingOutputError('审查引用了不存在的视频提示词单元')
            for card in checkpoint['document']['cards']:
                if card['id'] in prompt_ids:
                    card['generated_prompt'] = None
                    prior.get('prompt_inputs', {}).pop(card['id'], None)
            checkpoint['prompt_repair'] = {**checkpoint.get('prompt_repair', {}),
                **{unit: selected.model_dump(mode='json') for unit in prompt_ids}}
            checkpoint['review_repair'] = {'report': review.model_dump(mode='json'),
                'recheck_shot_ids': affected_shots(CanvasDocument.model_validate(checkpoint['document']),
                    [shot for issue in selected.issues for shot in issue.shot_ids])}
            checkpoint['repair_details'] = {'status': 'applied', 'reason': '正在修正提示词，原设计保持不变。',
                'before_review': review.model_dump(mode='json'), 'changes': []}
            if recovery:
                async with self.sessions() as db:
                    if not await self._save_storyboard_checkpoint(db, task, verified or checkpoint, 'repairing_storyboard', repair=recovery):
                        raise DirectingOutputError('任务已取消')
            checkpoint = await self._write_storyboard_prompts(task, llm, stopped, checkpoint, prior,
                repair_guidance=dict.fromkeys(prompt_ids, guidance or {}), verified=verified)
            return checkpoint, await self._review_storyboard_checkpoint(task, llm, stopped, checkpoint, guidance=guidance)
        prior_prompts = checkpoint
        async with self.sessions() as db:
            protected = await self._storyboard_protected_designs(db, task)
            reasons = []
            allowed = repair_fields(generated, selected, protected, reasons)
            if not allowed:
                if prompt_ids:
                    prompt_selection = selected.model_copy(update={'issues': [issue.model_copy(update={'repair_targets': []}) for issue in selected.issues if issue.prompt_unit_ids]})
                    outcome = await self._repair_storyboard_checkpoint(task, llm, stopped, generated, checkpoint, review, prompt_selection,
                        guidance=guidance, scope=scope)
                else:
                    reason = '；'.join(dict.fromkeys(reasons)) or '审查未提供可安全修改的目标字段'
                    checkpoint['repair_details'] = {'status': 'unavailable', 'reason': reason,
                        'before_review': review.model_dump(mode='json'), 'changes': []}
                    outcome = checkpoint, review
                return outcome
            repair = {'report': review.model_dump(mode='json'), 'recheck_shot_ids': []}
            checkpoint = {**checkpoint, 'review_repair': repair, 'repair_details': {
                'status': 'attempted', 'reason': '已使用本次自动修正机会；中断后不重复修正。',
                'before_review': review.model_dump(mode='json'), 'changes': []}}
            if not await self._save_storyboard_checkpoint(db, task, verified or checkpoint, 'repairing_storyboard', repair=recovery):
                return None, review
        inputs = {**self._storyboard_review_inputs(task, checkpoint), 'review': selected.model_dump(mode='json'),
                  'repair_targets': [field.target.model_dump(mode='json') for field in allowed.values()], **(guidance or {})}
        stopped.clear()
        edits = await self._run_script(task, llm, inputs, stopped, execute=repair_storyboard)
        repaired = generated.model_copy(deep=True)
        async with self.sessions() as db:
            current = repair_fields(repaired, selected, await self._storyboard_protected_designs(db, task, lock=True))
            eligible = {key: field for key, field in current.items() if key in allowed}
            changes = [{**edit.model_dump(mode='json', exclude={'text'}), 'before': eligible[edit.key].note.text,
                        'after': edit.text} for edit in edits.edits if edit.key in eligible
                       and eligible[edit.key].note.text != edit.text]
            scope = apply_repair(repaired, edits, eligible)
            if not scope:
                invalid = len({edit.key for edit in edits.edits}) != len(edits.edits) or any(edit.key not in eligible for edit in edits.edits)
                checkpoint['repair_details'].update(status='rejected' if invalid else 'no_change',
                    reason='修正包含越界或重复字段，整批修改未采用。' if invalid else '模型未返回有效变化，原草案已保留。')
                return checkpoint, review
            args = storyboard_run_args(task, checkpoint)
            validate_storyboard(repaired, args)
            scope = list(dict.fromkeys([*scope, *(shot for issue in selected.issues if issue.prompt_unit_ids for shot in issue.shot_ids)]))
            repair = {**repair, 'recheck_shot_ids': scope}
            details = {**checkpoint['repair_details'], 'status': 'applied', 'reason': '修正已通过结构校验，仍需复查。', 'changes': changes}
            history = checkpoint.get('structure_history')
            checkpoint = await self._prepare_storyboard_checkpoint(db, task, repaired, repair, args=args)
            for key in ('approved_change_question', 'approved_production'):
                if key in prior_prompts:
                    checkpoint[key] = prior_prompts[key]
            if history:
                checkpoint['structure_history'] = history
            checkpoint['repair_details'] = details
            checkpoint['prompt_repair'] = {**prior_prompts.get('prompt_repair', {}),
                **{unit: selected.model_dump(mode='json') for unit in prompt_ids}}
            if not await self._save_storyboard_checkpoint(db, task, verified or checkpoint, 'rechecking_storyboard'):
                return None, review
        prior_prompts = {**prior_prompts, 'prompt_inputs': {key: value for key, value in prior_prompts.get('prompt_inputs', {}).items() if key not in prompt_ids}}
        checkpoint = await self._write_storyboard_prompts(task, llm, stopped, checkpoint, prior_prompts,
            repair_guidance=dict.fromkeys(prompt_ids, guidance or {}), verified=verified)
        return checkpoint, await self._review_storyboard_checkpoint(task, llm, stopped, checkpoint, guidance=guidance)

    async def _frozen_text_model(self, task: Task, *, streaming: bool | None = None) -> BaseChatModel:
        """Use admitted model parameters and resolve the credentials immediately before invocation."""
        from app.core.contracts.generation import FrozenGenerationConfig
        from app.services.generation_canvas.check_models import check_model_parameters
        frozen = FrozenGenerationConfig.model_validate(task.input_snapshot.get('execution_config'))
        async with self.sessions() as db:
            config = await resolve_task_model_execution(db, frozen_model_basis(frozen), ModelCategoryKey.text)
        if task.kind == 'canvas_check':
            params = check_model_parameters(frozen)
        else:
            params = dict(frozen.model_params)
            if not params.get('use_responses_api'):
                params['extra_body'] = {**params.get('extra_body', {}), 'enable_thinking': False}
        params = runtime_text_parameters(params, config)
        reserve = None
        if task.kind == 'canvas_check' or (task.kind == 'text_chat' and task.target_type == 'canvas_node'):
            from app.services.generation_canvas.text_execution import configure_text, reserve_text
            configure_text(params, frozen, check=task.kind == 'canvas_check')
            reserve = reserve_text
        if streaming is not None:
            params.update(streaming=streaming, disable_streaming=not streaming)
        params.update(model=frozen.model_name, api_key=config.api_key, base_url=config.base_url,
                      max_retries=0, timeout=self.limits.request_seconds, http_async_client=self.client)
        declaration = ModelCapabilityProfile.model_validate(frozen.capability_profile or {})
        capability = describe_operation(frozen.provider_key, frozen.model_name, declaration, operation="chat").features
        if task.target_type in APPEARANCE_TEXT_TARGETS:
            active_editor_usage.set(EditorUsage(task.id, frozen.provider_key, frozen.model_name))
            reserve = editor_reservation(params, declaration, self.worker_id, reservation_control=None)
        return build_langchain_chat(provider_key=frozen.provider_key, tools_available=capability.tool_results,
                                    authorize=text_dispatch(self, task, frozen_model_basis(frozen), config, reserve=reserve), **params)

    async def _canvas_check(self, task: Task) -> None:
        """Execute one semantic item and publish only its validated observation."""
        import json
        from app.services.generation_canvas.check_media import require_check_inputs
        from app.services.generation_canvas.check_product_text import (
            PRODUCT_TEXT_CATEGORY, PRODUCT_TEXT_INSTRUCTIONS, parse_product_text,
        )
        from app.services.generation_canvas.check_product_video import VIDEO_PRODUCT_CHECK
        from app.services.generation_canvas.check_product_visual import VISUAL_PRODUCT_CHECK
        from app.services.generation_canvas.check_rechecks import recheck_prompt
        from app.services.generation_canvas.check_requirements import REQUIREMENT_INSTRUCTIONS, parse_requirements
        from app.services.generation_canvas.check_text import TEXT_CHECKS
        snapshot = task.input_snapshot
        observation = snapshot['observation']
        category = snapshot.get('check_category', 'P01')
        if category == 'materials':
            from app.services.generation_canvas.material_checks import observe_materials
            results = await observe_materials(self.sessions, task, await self._frozen_text_model(task))
            result = {'results': {key: value.model_dump(mode='json') for key, value in results.items()}} if results else None
        elif category == 'joint':
            from app.services.generation_canvas.joint_evidence import observe_joint
            item = await observe_joint(self.sessions, task, await self._frozen_text_model(task))
            result = item.model_dump(mode='json') if item is not None else None
        elif category == 'P03':
            item = await self._canvas_reference_check(task, observation)
            result = item.model_dump(mode='json') if item is not None else None
        elif category in (VISUAL_PRODUCT_CHECK, VIDEO_PRODUCT_CHECK):
            results = await (self._canvas_product_video(task, observation) if category == VIDEO_PRODUCT_CHECK
                             else self._canvas_product_visual(task, observation))
            result = {'results': {key: value.model_dump(mode='json') for key, value in results.items()}} if results is not None else None
        else:
            grouped = {PRODUCT_TEXT_CATEGORY: (PRODUCT_TEXT_INSTRUCTIONS, parse_product_text),
                       'requirements': (REQUIREMENT_INSTRUCTIONS, parse_requirements)}
            instructions, parse = grouped[category] if category in grouped else TEXT_CHECKS[category]
            instructions, context = recheck_prompt(instructions, observation, snapshot)
            messages = [SystemMessage(content=instructions),
                        HumanMessage(content=json.dumps(context, ensure_ascii=False))]
            model = await self._frozen_text_model(task)
            reply = await model.ainvoke(messages)
            if category in grouped:
                results = parse(observation, reply.content)
                result = {'results': {key: value.model_dump(mode='json') for key, value in results.items()}} if results is not None else None
            else:
                item = parse(snapshot['item_id'], observation, reply.content)
                result = item.model_dump(mode='json') if item is not None else None
        if result is None:
            await self._fail(task.id, 'canvas_check_response_invalid', '检查模型返回无法解析')
            return
        access = await verify_execution(self, task)
        async with access.session() as db:
            await TaskService(db).finish(task.id, result=result, deliver=require_check_inputs)
            await db.commit()
        if self.tracing and category in (VISUAL_PRODUCT_CHECK, VIDEO_PRODUCT_CHECK):
            from app.output_tracing import canvas_review
            canvas_review(results)

    async def _canvas_reference_check(self, task: Task, observation: dict):
        """Read only the associated image and report whether any pixels were supplied."""
        import json
        from app.services.generation_canvas.check_media import load_check_image
        from app.services.generation_canvas.check_rechecks import recheck_prompt
        from app.services.generation_canvas.check_reference_media import (
            REFERENCE_INSTRUCTIONS, parse_reference_reply, unavailable_reference,
        )

        item_id, file_id = task.input_snapshot['item_id'], observation['file_id']
        image_url = await load_check_image(self.sessions, task.project_id, file_id)
        if image_url is None:
            return unavailable_reference(item_id)
        context = {key: observation[key] for key in ('requirement', 'purposes', 'context') if observation.get(key)}
        instructions, context = recheck_prompt(REFERENCE_INSTRUCTIONS, context, task.input_snapshot)
        messages = [SystemMessage(content=instructions), HumanMessage(content=[
            {'type': 'text', 'text': json.dumps(context, ensure_ascii=False)},
            {'type': 'image_url', 'image_url': {'url': image_url}},
        ])]
        model = await self._frozen_text_model(task)
        reply = await model.ainvoke(messages)
        return parse_reference_reply(item_id, observation, reply.content)

    async def _canvas_product_visual(self, task: Task, observation: dict):
        """Read the fixed image or one actual decoded video frame, plus a required reference."""
        import json
        from app.services.generation_canvas.check_media import load_check_image, load_check_video_frame
        from app.services.generation_canvas.check_rechecks import original_media_observation, recheck_prompt
        from app.services.generation_canvas.check_product_visual import (
            VISUAL_PRODUCT_INSTRUCTIONS, parse_product_visual, unavailable_visual_results,
        )

        file_id, modality = observation['file_id'], observation['modality']
        at_ms = None
        if modality == 'video':
            frame = await load_check_video_frame(self.sessions, task.project_id, file_id, observation['frame_edge'])
            image, at_ms = frame if frame else (None, None)
        else:
            image = await load_check_image(self.sessions, task.project_id, file_id)
        if image is None:
            return unavailable_visual_results(observation, '固定产物的画面无法读取，本项未观察到媒体。')
        previous_frame = original_media_observation(task.input_snapshot, file_id).get('frame_at_ms')
        if previous_frame is not None and at_ms != previous_frame:
            return unavailable_visual_results(observation, '无法重新定位原报告的静帧时刻，未提交替代画面。')
        images = [image]
        reference_id = observation['reference_file_id']
        if reference_id:
            reference = await load_check_image(self.sessions, task.project_id, reference_id)
            if reference is None:
                return unavailable_visual_results(observation, '原生成依据的对照图片无法读取，本项未观察到媒体。')
            images.append(reference)
        context = {'requirements': observation['requirements'], 'frame_at_ms': at_ms,
                   'incomplete': observation['incomplete']}
        instructions, context = recheck_prompt(VISUAL_PRODUCT_INSTRUCTIONS, context, task.input_snapshot)
        content = [{'type': 'text', 'text': json.dumps(context, ensure_ascii=False)}]
        content += [{'type': 'image_url', 'image_url': {'url': value}} for value in images]
        messages = [SystemMessage(content=instructions), HumanMessage(content=content)]
        model = await self._frozen_text_model(task)
        reply = await model.ainvoke(messages)
        return parse_product_visual(observation, reply.content, at_ms)

    async def _canvas_product_video(self, task: Task, observation: dict):
        """Submit one actual audio-free video and validate returned temporal evidence."""
        import json
        from app.services.generation_canvas.check_media import load_check_video_sequence
        from app.services.generation_canvas.check_rechecks import original_media_observation, recheck_prompt
        from app.services.generation_canvas.check_product_video import (
            VIDEO_PRODUCT_INSTRUCTIONS, parse_product_video, unavailable_video_results,
        )

        sequence = await load_check_video_sequence(self.sessions, task.project_id, observation['file_id'])
        if sequence is None:
            return unavailable_video_results(observation, '无法读取有可核对时间依据的视频序列，未观察动作过程。')
        previous_range = original_media_observation(task.input_snapshot, observation['file_id']).get('video_range')
        if previous_range and previous_range != {
            'start_ms': sequence.start_ms, 'end_ms': sequence.end_ms, 'sampling_fps': observation['sampling_fps'],
        }:
            return unavailable_video_results(observation, '无法重新定位原报告的连续视频区间，未提交替代片段。')
        context = {'requirements': observation['requirements'], 'duration_ms': sequence.end_ms - sequence.start_ms,
                   'incomplete': observation['incomplete']}
        instructions, context = recheck_prompt(VIDEO_PRODUCT_INSTRUCTIONS, context, task.input_snapshot)
        content = [
            {'type': 'text', 'text': json.dumps(context, ensure_ascii=False)},
            {'type': 'video_url', 'video_url': {'url': sequence.data_url}, 'fps': observation['sampling_fps']},
        ]
        messages = [SystemMessage(content=instructions), HumanMessage(content=content)]
        model = await self._frozen_text_model(task)
        reply = await model.ainvoke(messages)
        return parse_product_video(observation, reply.content, sequence)

    async def _generated_text(self, task: Task) -> None:
        """Deliver an incremental stream or publish one full result from the admitted mode."""
        response_mode = task.input_snapshot['execution_config'].get('text_response_mode')
        streaming = response_mode == 'streaming' if response_mode else None
        llm = await self._frozen_text_model(task, streaming=streaming)
        roles = {'system': SystemMessage, 'user': HumanMessage, 'assistant': AIMessage}
        messages = [roles[item['role']](content=item['content']) for item in sorted(
            task.input_snapshot['operation_input']['messages'], key=lambda item: item['sequence'])]
        if streaming is not False:
            text = await self._stream_canvas_text(task, llm, messages)
            if text is None:
                return
        else:
            text = (await llm.ainvoke(messages)).text
        if not text.strip():
            raise ProviderDataError('text_result_empty')
        access = await verify_execution(self, task)
        async with access.session() as db:
            result = TextChatOutput(text=text, model_id=task.input_snapshot["model_id"])
            await TaskService(db).finish(task.id, result=result.model_dump(mode="json"))
            await db.commit()

    async def _stream_canvas_text(self, task: Task, llm: BaseChatModel, messages: list[BaseMessage]) -> str | None:
        """Commit public batches before exposing them in either task or canvas events."""
        output = []
        async with aclosing(public_text_batches(llm.astream(messages))) as batches:
            async for content in batches:
                access = await verify_execution(self, task)
                async with access.session() as db, db.begin():
                    active = await TaskService(db).append_canvas_text(task.id, content, field=TEXT_CHAT_PUBLIC_FIELD)
                if not active:
                    return None
                output.append(content)
        return "".join(output)

    async def _run_script(self, task: Task, llm, args: dict, stopped: Event, *, execute=None):
        """等待超时不代表线程退出；线程实际结束前继续占用文本名额。"""
        if task.kind == 'directing_storyboard' and execute is None:
            loop = asyncio.get_running_loop()
            async def checkpoint_structure(saved):
                async with self.sessions() as db:
                    return await self._save_storyboard_checkpoint(db, task, {'storyboard_structure': saved}, 'repairing_structure')
            def checkpoint(saved):
                pending = asyncio.run_coroutine_threadsafe(checkpoint_structure(saved), loop)
                try:
                    ready = pending.result(timeout=10)
                except TimeoutError as error:
                    pending.cancel()
                    failure = DirectingOutputError('结构纠错保存超时，请稍后重试')
                    failure.storyboard_structure = saved
                    raise failure from error
                if not ready:
                    raise DirectingOutputError('任务已取消，停止结构纠错')
            args = {**args, 'structure_checkpoint': checkpoint}
        work = (execute, llm, args) if execute else (generate_script_result, task.kind, llm, args)
        options = {}
        if self.tracing and (task.kind in ("chapter_idea", "script_simplify", "chapter_analysis", "shooting_direction", "directing_storyboard", "directing_divide")
                             or task.target_type in ("storyboard_objects", "storyboard_clues", "storyboard_organization")):
            if task.kind == "directing_storyboard":
                options["storyboard_stage"] = {
                    None: "draft", draft_storyboard: "draft",
                    review_storyboard: "recheck" if "recheck_shot_ids" in args else "review",
                    repair_storyboard: "repair",
                }.get(execute)
            from app.worker_tracing import execute_thread
            work = (execute_thread, self.tracing, *work)
        future = asyncio.wrap_future(self.text_pool.submit(*work, **options))
        self.text_threads[task.id] = future

        def done(completed):
            """在线程真正结束后释放名额，并消费停止后到达的异常。"""
            self.text_threads.pop(task.id, None)
            if not completed.cancelled():
                completed.exception()

        future.add_done_callback(done)
        try:
            return await asyncio.shield(future)
        finally:
            stopped.set()

    async def _fail(self, task_id: str, code: str, message: str, *, result: dict | None = None) -> None:
        """所有错误均经统一终态裁决，不覆盖已经提交的成功或取消。"""
        async with self.sessions() as db:
            current = await db.get(Task, task_id)
            if result and (current.result or {}).get('review_state') == 'pending':
                result = {**current.result, **result}
            await TaskService(db).finish(task_id, error_code=code, error=message, result=result)
            await db.commit()

    @staticmethod
    def _error_message(error: Exception) -> str:
        """保存稳定且不含上游正文、URL 或凭据的错误摘要。"""
        if isinstance(error, (ProviderDataError, DirectingOutputError, UnsupportedModelInput)):
            return str(error)
        if isinstance(error, APIStatusError):
            if error.code == "AllocationQuota.FreeTierOnly":
                return "模型免费额度已耗尽，且供应商开启了仅使用免费额度；请恢复额度或选择其他模型"
            return f"模型请求失败，HTTP {error.status_code}"
        if isinstance(error, httpx.HTTPStatusError):
            return f"供应商请求失败，HTTP {error.response.status_code}"
        if isinstance(error, (TimeoutError, APITimeoutError)):
            return "请求或执行超时"
        cause = error.__cause__ if isinstance(error, StorageFailure) else None
        return f"任务处理失败：{type(cause or error).__name__}"


async def main() -> None:
    """命令行入口，停止信号只结束本地工作，不重新提交远端生成。"""
    audit = logging.getLogger(ORPHAN_AUDIT_LOGGER)
    audit.setLevel(logging.INFO)
    if not audit.hasHandlers():
        audit.addHandler(logging.StreamHandler())
    worker = TaskWorker()
    for sig in (signal.SIGINT, signal.SIGTERM):
        asyncio.get_running_loop().add_signal_handler(sig, worker.stopping.set)
    try:
        with process_identity('worker', worker_id=worker.worker_id):
            if endpoint := os.getenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"):
                try:
                    from app.observability import start_worker
                    start_worker(worker, endpoint)
                except Exception:
                    logger.warning("Optional Worker tracing unavailable.")
            await worker.run()
    finally:
        await close_db()
        if worker.tracing:
            worker.tracing.shutdown()


if __name__ == "__main__":
    asyncio.run(main())
