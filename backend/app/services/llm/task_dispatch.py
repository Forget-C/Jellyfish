"""按任务绑定在实际发送前重验原成员、执行权和模型，不向提供方传递主体。"""

import asyncio
import json
from dataclasses import replace

from fastapi import HTTPException
from sqlalchemy.exc import SQLAlchemyError

from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.contracts.model_provider import DispatchStopped, UnsupportedModelInput
from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.integrations.media_provider import ProviderDataError
from app.core.permissions import PermissionUnavailable
from app.models.llm import ModelCategoryKey
from app.models.task import Task
from app.services.chapters.editor_usage import APPEARANCE_TEXT_TARGETS
from app.services.chapters.source_execution import chapter_entry, storyboard_entry, note_entry, object_entry, verify_note_revision, workbench_extraction
from app.services.directing.errors import AnalysisBasisChanged
from app.services.directing.task_budget import workbench_chapter_text
from app.services.llm.execution_ledger import output_limit
from app.services.llm.task_execution import resolve_task_model_execution, without_model_credentials
from app.services.task_service import TaskService, require_task_access, utcnow


_STOP_REASONS = {
    "unsent": ("request_not_sent", "模型请求构建失败，请核对接入参数后重试"),
    "failed": ("provider_failed", "模型服务返回失败，请核对服务状态后重试"),
    "unavailable": ("provider_failed", "模型服务暂时不可用，请稍后重试"),
    "rate_limited": ("provider_rate_limited", "模型服务限流，请稍后重试"),
    "partial": ("response_partial", "仅收到部分模型响应，已暂停重复发送"),
    "sent": ("response_not_saved", "模型响应未完整保存，已暂停重复发送"),
    "unknown": ("dispatch_unknown", "无法确认模型请求是否送达，已暂停重复发送"),
    "length": ("response_truncated", "模型输出被截断，请缩短原文后重试"),
    "tool_calls": ("unexpected_tool_request", "精简未授权工具调用，请核对模型后重试"),
    "refusal": ("provider_refused", "模型拒绝生成，请核对原文后重试"),
    "content_filter": ("provider_refused", "模型过滤了输出，请核对原文后重试"),
    "cancelled": ("provider_cancelled", "模型服务已取消生成，请核对服务状态后重试"),
}


class DispatchDenied(DispatchStopped):
    """外发前明确阻止，区别于已发出但无响应。"""

    def __init__(self, code="task_access_denied", message="任务执行资格已失效"):
        super().__init__(message)
        self.code = code


class RetryDispatch(DispatchStopped):
    """由原调用方决定是否按指定方式重新申请一次。"""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


class DispatchStorageError(DispatchStopped, SQLAlchemyError):
    """让模型停止格式回退，同时让宿主按原事务失败流程接管。"""


async def verify_execution(worker, task, check=None, *, recording_result=False):
    """保留在途结果，仅重查资格。等待期间无数据库事务，不重发或延长原期限。"""
    previous = None
    while True:
        try:
            access = await _verify_current(worker, task, recording_result)
            value = access
            if check is not None:
                async with access.session() as db:
                    value = await check(db)
        except (IdentityUnavailable, PermissionUnavailable):
            async with worker.sessions.begin() as db:
                stage = await TaskService(db).check_access_stage(task.id)
                if stage is None:
                    raise DispatchDenied() from None
                if previous is None:
                    previous = stage
            if task.deadline_at and task.deadline_at <= utcnow():
                raise TimeoutError from None
            await asyncio.sleep(1)
            continue
        if previous is not None:
            async with access.session() as db, db.begin():
                if await TaskService(db).check_access_stage(task.id, previous) is None:
                    raise DispatchDenied()
        return value


def _task_basis(task):
    return (task.project_id, task.kind, task.operation_source, task.target_type, task.target_id, task.input_snapshot)


async def _verify_current(worker, task, recording_result):
    """短会话使用重新解析的当前成员资格，旧执行者不得继续调用。"""
    try:
        principal = await worker.identity_provider.resolve(
            tenant_id=task.tenant_id, user_id=task.initiator_user_id,
        )
        if principal.membership.tenant_id != task.tenant_id or principal.user.user_id != task.initiator_user_id:
            raise InvalidMembership
        async with worker.sessions() as original:
            access = replace(original.access, principal=principal)
        async with access.session() as db:
            await require_task_access(db, task.project_id, task_id=task.id)
            current = await db.get(Task, task.id)
            if (current is None or current.status != 'running' or current.worker_instance_id != worker.worker_id
                    or current.cancel_requested_at or current.initiator_user_id != task.initiator_user_id):
                raise DispatchDenied()
            if current.deadline_at and current.deadline_at <= utcnow():
                raise TimeoutError
            if _task_basis(current) != _task_basis(task):
                raise DispatchDenied("task_basis_changed", "原任务依据已变化，请核实后重新提交")
            if task.kind == 'shooting_direction':
                from app.services.chapters.plan_direction import verify_direction
                await verify_direction(db, task.project_id, task.target_id, task.input_snapshot['task_public_metadata'],
                                       task_id=task.id, recording_result=recording_result)
            if task.target_type == "chapter_draft_analysis" and chapter_entry(task):
                from app.services.chapters.source_execution import verify_draft_access
                if (current.execution_state or {}).get('batch_pause'):
                    raise DispatchDenied('batch_paused', '已按要求暂停核对')
                try:
                    await verify_draft_access(db, current)
                except HTTPException as exc:
                    if exc.status_code == 409:
                        raise DispatchDenied('task_basis_changed', exc.detail) from exc
                    raise
            elif task.target_type == "script_simplification" or chapter_entry(task) or workbench_chapter_text(task):
                from app.services.studio.project_access import require_chapter
                chapter_id = task.input_snapshot["chapter_id"] if task.target_type == "directing_sequence" else task.target_id
                chapter = await require_chapter(db, chapter_id, "execute")
                if chapter.project_id != task.project_id:
                    raise DispatchDenied()
        return access
    except (InvalidMembership, MissingIdentity, UnknownUser, HTTPException) as error:
        raise DispatchDenied() from error


def on_dispatch_loop(verify):
    """让模型线程的授权回调回到创建它的事件循环，共用原连接池。"""
    loop = asyncio.get_running_loop()

    async def authorize(body):
        try:
            if asyncio.get_running_loop() is loop:
                return await verify(body)
            return await asyncio.wrap_future(asyncio.run_coroutine_threadsafe(verify(body), loop))
        except SQLAlchemyError as error:
            # 预占或回执事务失败不能当成格式不支持，再用普通请求重试。
            raise DispatchStorageError("模型调用记录未能可靠保存") from error

    return authorize


def unsupported_format(basis, body):
    """仅明确声明不支持时走原 Agent 的普通请求分支，缺省声明沿用原协议。"""
    fmt = body.get("response_format") or (body.get("text") or {}).get("format")
    kind = fmt.get("type") if isinstance(fmt, dict) else None
    capability = ModelCapabilityProfile.model_validate(basis.capability_profile or {})
    return (kind in ("json_schema", "json_object") and kind in capability.model_fields_set
            and not getattr(capability, kind))


async def settle_model(access, task_id, ref, response, *, assess=None):
    """先提交模型回执，再在数据库事务外核对响应内容。"""
    async with access.session() as db, db.begin():
        active, reason = await TaskService(db).record_model_response(task_id, ref, response, keep_text=assess is not None)
    if not active:
        if not isinstance(response, str):
            from app.output_tracing import late_receipt
            late_receipt(ref.call_id)
        raise ProviderDataError("claim_expired")
    validation = failure = None
    if assess and reason == "stop":
        validation, failure = assess(response)
        async with access.session() as db, db.begin():
            await TaskService(db).record_model_validation(task_id, ref, validation, failure)
    return reason, validation, failure


def text_dispatch(worker, task, basis, config, budget=None, *, reserve=None, validate=None):
    """同步 Agent 使用自己的事件循环，所有数据库操作仍在 Worker 的循环执行。"""

    retry = {}

    async def check(body):
        access = await verify_execution(worker, task)
        preparation = task.kind in ("directing_divide", "shooting_direction") or note_entry(task) or object_entry(task) or storyboard_entry(task)
        if body.get("model") != basis.model_name or without_model_credentials(body) != body:
            raise DispatchDenied("task_input_denied", "外发模型或输入不符合原授权")
        async with access.session() as db:
            try:
                current = await resolve_task_model_execution(
                    db, basis, ModelCategoryKey.text, for_dispatch=reserve is not None or chapter_entry(task) or preparation,
                    tool_free=task.target_type in APPEARANCE_TEXT_TARGETS,
                    frozen_text_mode=(task.input_snapshot['execution_config'].get('text_response_mode')
                                      if task.kind == 'text_chat' and task.target_type == 'canvas_node' else None),
                )
            except ProviderDataError as error:
                raise DispatchDenied("task_model_unavailable", "原模型已停用或接入已变化") from error
            if config != current:
                raise DispatchDenied("task_model_unavailable", "原模型接入已变化")
            if reserve:
                current_task = await db.get(Task, task.id, with_for_update=True)
                if (not current_task or current_task.status != "running" or current_task.cancel_requested_at
                        or current_task.worker_instance_id != worker.worker_id
                        or current_task.target_removed):
                    raise DispatchDenied()
                if _task_basis(current_task) != _task_basis(task):
                    raise DispatchDenied("task_basis_changed", "原任务依据已变化，请核实后重新提交")
                if current_task.deadline_at and current_task.deadline_at <= utcnow():
                    raise TimeoutError
                ref = await TaskService(db).reserve_model_request(current_task, reserve, body, retry)
                await db.commit()

                if unsupported_format(basis, body):
                    await settle_model(access, task.id, ref, "unsent")
                    raise UnsupportedModelInput("原模型明确不支持该结构化格式")

                async def receive(response):
                    try:
                        reason, validation, failure = await settle_model(access, task.id, ref, response, assess=validate)
                    except SQLAlchemyError as error:
                        if not isinstance(response, str):
                            await settle_model(access, task.id, ref, "sent")
                        raise DispatchDenied("response_not_saved", "模型回执未可靠保存，已暂停重复发送") from error

                    # 单答复编辑保留供应商的 HTTP 错误和检查器的截断诊断。
                    if validate is None and (response == "failed" or (task.kind == "script_consistency" and reason == "length")):
                        return
                    if (body.get("response_format") and not retry
                            and task.input_snapshot["execution_policy"]["requests"] > 1):
                        if reason == "unavailable" and isinstance(response, str):
                            retry.update(retry_of=ref.call_id, reason="technical_retry")
                        elif validation == "invalid_structure":
                            retry.update(retry_of=ref.call_id, reason="plain_fallback")
                        if retry:
                            raise RetryDispatch(retry["reason"])
                    if reason != "stop":
                        raise DispatchDenied(*_STOP_REASONS.get(
                            reason, ("invalid_response", "模型未正常结束，请核对模型后重试"),
                        ))

                    if failure:
                        raise failure

                return on_dispatch_loop(receive)
            if budget:
                budget.check()
                if task.target_type == 'storyboard_clues':
                    from app.services.chapters.storyboard_objects import clue_basis_current
                    try:
                        if not await clue_basis_current(db, task):
                            raise DispatchDenied('task_basis_changed', '全章线索依据已变化，请核对后重新提交')
                    except HTTPException as exc:
                        raise DispatchDenied() from exc
                try:
                    limit = output_limit(body)
                except ProviderDataError as error:
                    raise DispatchDenied("task_limit_exceeded", "实际请求超出已批准额度") from error
                if limit > budget.options[budget.output_key]:
                    raise DispatchDenied("task_limit_exceeded", "实际请求超出已批准额度")

                if task.kind == 'shooting_direction':
                    # 最终报文还包含工具定义及模型参数，不能只检查组装前的消息。
                    size = len(json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode())
                    if size > budget.input_cap or budget.context_window and size + limit > budget.context_window:
                        raise DispatchDenied("task_limit_exceeded", "模型上下文容量不足")
                if chapter_entry(task) or (preparation and budget.operation_root):
                    from app.services.chapters.analysis import verify_analysis_basis
                    try:
                        if chapter_entry(task):
                            await verify_analysis_basis(db, task)
                        elif note_entry(task) and task.target_type != "directing_chapter":
                            await verify_note_revision(db, task)
                        elif workbench_extraction(task):
                            from app.services.directing.scene_objects import extraction_basis_current
                            if not await extraction_basis_current(db, task):
                                raise DispatchDenied('task_basis_changed', '本场提取依据已变化，请重新核对')
                        elif task.target_type == 'storyboard_division':
                            from app.services.chapters.storyboard_generation import lock_analysis_basis
                            await lock_analysis_basis(db, task)
                        await TaskService(db).approve_chapter_dispatch(budget, body, limit)
                        await db.commit()
                    except (HTTPException, ProviderDataError, AnalysisBasisChanged) as exc:
                        raise DispatchDenied("task_input_denied", str(exc)) from exc

    async def verify(body):
        try:
            return await check(body)
        except (DispatchDenied, TimeoutError):
            if budget and not budget.source_call:
                await budget.unsent()
            raise

    return on_dispatch_loop(verify)
