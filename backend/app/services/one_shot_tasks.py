"""在业务目标锁下受理一次性 Agent 任务。"""

import os

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.task import TaskStatus
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.integrations.model_capabilities import describe_operation
from app.models.llm import Model, ModelCategoryKey, ModelSettings, Provider
from app.models.studio import Chapter
from app.models.task import Task
from app.schemas.task import TaskCreatedRead
from app.services.chapters.analysis_order import analysis_order
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.task_execution import freeze_model_execution
from app.services.one_shot_agents import OneShotAgent
from app.services import task_service


async def find_one_shot_request(
    db: AsyncSession, *, operation: OneShotAgent, request_id: str, request_payload: dict,
    target_type: str, target_id: str,
) -> TaskCreatedRead | None:
    """Match a replay against the original request even if server-owned inputs changed."""
    existing = await db.scalar(select(Task).where(
        Task.kind == operation.key, Task.target_type == target_type, Task.target_id == target_id,
        Task.input_snapshot["agent_request_id"].as_string() == request_id,
    ))
    if existing is None:
        return None
    task_service.require_task_initiator(db, existing)
    await task_service.require_task_access(db, existing.project_id, task_id=existing.id)
    return one_shot_replay_receipt(existing, request_payload)


def one_shot_replay_receipt(existing: Task, request_payload: dict) -> TaskCreatedRead:
    """同一任务身份只能重放原始业务请求。"""
    if existing.input_snapshot.get("agent_request", existing.input_snapshot["agent_input"]) != request_payload:
        raise HTTPException(409, detail="task_request_conflict")
    if task_service.trace_receipt:
        task_service.trace_receipt(existing, True)
    return TaskCreatedRead(task_id=existing.id, status=TaskStatus(existing.status), reused=True)


async def submit_one_shot_task(
    db: AsyncSession, *, operation: OneShotAgent, request_id: str, inputs: BaseModel,
    target_type: str, target_id: str, project_id: str | None, metadata: dict,
    reject_active: bool, model_id: str | None = None, request_payload: dict | None = None,
    retry_of_task_id: str | None = None, title: str | None = None, snapshot_metadata: dict | None = None,
) -> TaskCreatedRead:
    """在调用方锁定业务目标后处理请求重放与受理。"""
    replay = await find_one_shot_request(
        db, operation=operation, request_id=request_id,
        request_payload=inputs.model_dump(mode="json") if request_payload is None else request_payload,
        target_type=target_type, target_id=target_id,
    )
    if replay is not None:
        return replay
    # 原回执仍可查回。建章与新稿受理共用项目锁，后到的请求不能再启动分析。
    if (target_type == 'chapter_draft_analysis' and metadata.get('chapter_id') is None
            and await db.get(Chapter, metadata['draft_id']) is not None):
        raise HTTPException(409, '已建章节不能作为新建稿提交')
    return await create_one_shot_task(
        db, operation=operation, request_id=request_id, inputs=inputs, target_type=target_type, target_id=target_id,
        project_id=project_id, metadata=metadata, reject_active=reject_active, model_id=model_id,
        request_payload=request_payload, retry_of_task_id=retry_of_task_id, title=title, snapshot_metadata=snapshot_metadata,
    )


async def create_one_shot_task(
    db: AsyncSession, *, operation: OneShotAgent, request_id: str, inputs: BaseModel,
    target_type: str, target_id: str, project_id: str | None, metadata: dict,
    reject_active: bool, model_id: str | None = None, request_payload: dict | None = None,
    retry_of_task_id: str | None = None, title: str | None = None, snapshot_metadata: dict | None = None,
) -> TaskCreatedRead:
    """在同一个业务锁内确认没有回执、准备好输入后创建任务。"""
    payload = operation.input_type.model_validate(inputs.model_dump()).model_dump(mode="json")
    if reject_active:
        # 仅独立专项可重叠。检查全部在途任务，避免已有一对任务时又受理同专项。
        other = None
        if operation.key == 'chapter_analysis' and request_payload:
            # 在途操作不能派生共享累计用量的修订，两个独立操作各自明确授权。
            if (request_payload.get('followup') or {}).get('intent') == 'reanalyze_with_new_budget':
                other = {'classification': 'identity_reading', 'identity_reading': 'classification'}.get(
                    request_payload.get('scope'))
        active = await db.scalars(select(Task).where(
            Task.target_type == target_type, Task.target_id == target_id, Task.kind == operation.key, Task.target_removed.is_(False),
            Task.status.in_((TaskStatus.queued, TaskStatus.running)),
        ))
        if any(not other or row.input_snapshot.get('agent_request', {}).get('scope') != other for row in active):
            raise HTTPException(409, detail="task_target_busy")

    if target_type in ('storyboard_note_extraction', 'storyboard_notes'):
        previous = await db.scalar(select(Task).where(
            Task.target_id == target_id, Task.target_type == target_type, Task.project_id == project_id)
            .order_by(Task.created_at.desc(), Task.id.desc()).limit(1))
        if previous and previous.error_code == 'chapter_model_changed' and previous.input_snapshot['agent_input'] == payload:
            retry_of_task_id = previous.id
    if model_id is None:
        settings = await db.scalar(select(ModelSettings))
        model_id = settings.default_text_model_id if settings else None
    model = await db.get(Model, model_id) if model_id else None
    if model is None or model.category != ModelCategoryKey.text:
        raise HTTPException(400, detail="model_unavailable")
    provider = await db.get(Provider, model.provider_id)
    if provider is None:
        raise HTTPException(400, detail="model_unavailable")
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    basis = freeze_model_execution(model, provider, config)
    snapshot = {
        **(snapshot_metadata or {}),
        "agent_request_id": request_id, "agent_input": payload, "agent_output_version": operation.version,
        "task_public_metadata": metadata, "model_execution_basis": basis.model_dump(mode="json"),
    }
    if operation.key == 'chapter_analysis':
        order = await analysis_order(db, target_type, target_id, project_id)
        previous = await db.scalar(select(Task).where(
            Task.target_id == target_id, Task.target_type == target_type, Task.project_id == project_id,
            Task.target_removed.is_(False),
            Task.kind == operation.key).order_by(Task.created_at.desc(), order.desc(), Task.id.desc()).limit(1)
            .with_for_update().execution_options(populate_existing=True))
        snapshot['analysis_order'] = previous.input_snapshot.get('analysis_order', 0) + 1 if previous else 1
        followup = (request_payload or {}).get('followup')
        unresolved = previous and (previous.execution_state or {}).get('request_state') == 'pending'
        if unresolved and not (followup or {}).get('accept_duplicate_charge'):
            from app.services.generation_canvas.errors import diagnostic
            task_service.require_task_initiator(db, previous)
            raise diagnostic('CONFIRM_DUPLICATE_CHARGE', '原请求未取得可信响应，费用未知。再次发送可能重复执行和重复计费，请单独确认',
                             {'task_id': previous.id}, status=409, blocks=['retry'])
        # 未接入的专项仍沿用原范围授权。首次重送、明确接续和未知请求不能由此重开。
        other_scope = ((request_payload or {}).get('scope', 'first') != 'first'
                       and previous and (
                           (previous.input_snapshot.get('first_basis_version')
                            and len(previous.input_snapshot['agent_input']['identities']) < 2)
                           or (target_type == 'chapter_draft_analysis'
                               and request_payload.get('previous_task_id') == previous.id)))
        # 首次分析后切换专项、沿用草稿成果均只改变依据，未明确重做时继承原操作。
        if other_scope and not followup and previous.input_snapshot.get('source_agent'):
            followup = dict(task_id=previous.id, intent='revise')
        if followup or (previous and not other_scope and (previous.input_snapshot.get('source_agent')
                                     or os.getenv('JELLYFISH_SOURCE_AGENT') == '1')):
            if not previous or not followup or followup['task_id'] != previous.id:
                raise HTTPException(409, '请核对最近一次分析，选择关联重试或重新分析。独立分析会新增消耗，费用未知')
            # 只对上次仍在途的请求确认风险，不能借普通重试或新额度跳过确认。
            accepted = followup.get('accept_duplicate_charge', False)
            if unresolved or followup['intent'] != 'reanalyze_with_new_budget':
                task_service.require_task_initiator(db, previous)
            if accepted and not unresolved:
                raise HTTPException(409, '原请求没有待确认的重复计费风险')
            if target_type in ('chapter_analysis', 'chapter_draft_analysis'):
                await _check_pending_source(db, previous, payload, accepted)
            prior_request = previous.input_snapshot.get('agent_request') or {}
            # 技术重试复用原建议。显式改写仍由下方的完整依据比较拒绝。
            if followup['intent'] == 'retry' and 'suggestion' not in request_payload:
                if advice := previous.input_snapshot['agent_input'].get('suggestion'):
                    payload['suggestion'] = advice
            same_basis = (previous.input_snapshot['agent_input'] == payload
                          and previous.input_snapshot['model_execution_basis'] == snapshot['model_execution_basis']
                          and prior_request.get('scope', 'first') == request_payload.get('scope', 'first')
                          and prior_request.get('interactive', False)
                          == request_payload.get('interactive', False))
            if followup['intent'] != 'reanalyze_with_new_budget' and task_service.analysis_authorization_ended(previous):
                raise HTTPException(409, '已撤回授权，请独立重新分析')
            # 同一操作的后续任务带上阶段终态，切换专项或改建议都不能重开。
            if followup['intent'] != 'reanalyze_with_new_budget' and (
                    previous.input_snapshot.get('identity_stage_closed')
                    or (previous.result or {}).get('identity_reading')):
                if payload.get('identity_only'):
                    raise HTTPException(409, '身份阶段已结束，请明确授权独立重新分析')
                snapshot['identity_stage_closed'] = True
            if followup['intent'] == 'revise':
                if same_basis or not previous.input_snapshot.get('source_agent'):
                    raise HTTPException(409, '请核对变更后的分析依据')
                snapshot['source_revision_from'] = previous.id
            elif followup['intent'] == 'retry':
                if target_type == 'chapter_draft_analysis' and any(
                    previous.input_snapshot.get(key) != snapshot.get(key)
                    for key in ('draft_basis_version', 'last_restoration')
                ):
                    raise HTTPException(409, '草稿对应的正式章节已变化，请重新确认')
                if not task_service.retryable_analysis(previous, snapshot) or not same_basis:
                    raise HTTPException(409, '原任务状态或分析依据不适用，请重新确认')
                retry_of_task_id = previous.id
        elif (previous and previous.status == TaskStatus.failed
                and (previous.execution_state or {}).get('analysis')
                and previous.input_snapshot['agent_input'] == payload):
            # 普通执行已有分段进度的相同任务沿用累计额度，变更执行依据必须经用户确认。
            retry_of_task_id = previous.id
    presentation = operation.presentation
    if presentation is not None:
        snapshot["task_result_presentation"] = presentation.model_dump(mode="json")
    if request_payload is not None:
        snapshot["agent_request"] = request_payload
    public_text_field = None
    if operation.public_text_field and describe_operation(
        basis.provider_key, basis.model_name, ModelCapabilityProfile.model_validate(basis.capability_profile or {}),
        operation="chat",
    ).features.native_streaming:
        public_text_field = operation.public_text_field
    task = await task_service.TaskService(db).submit(
        kind=operation.key, title=title or operation.key, target_type=target_type, target_id=target_id,
        project_id=project_id, provider_id=provider.id, snapshot=snapshot, public_text_field=public_text_field,
        retry_of_task_id=retry_of_task_id,
    )
    return TaskCreatedRead(task_id=task.id, status=TaskStatus(task.status))


async def _check_pending_source(db, previous, payload, accepted):
    """逐个核对原操作索引。串行载体的确认只对应最近任务的单次调用及原范围。"""
    roots = await db.execute(select(Task.id, Task.execution_progress['source_pending']).where(
        Task.target_id == previous.target_id, Task.target_type == previous.target_type,
        Task.project_id == previous.project_id, Task.kind == previous.kind, Task.target_removed.is_(False),
        Task.execution_progress['source_pending'].as_string() != '{}',
    ).with_for_update())
    text = payload['raw_text']
    ranges = payload.get('authorized') or [[0, len(text)]]
    scope = sorted(f'{previous.target_id}:{start}:{end}' for start, end in ranges)
    for owner, entries in roots:
        for carrier, pending in entries.items():
            call = (previous.execution_progress or {}).get('calls', {}).get(pending['call_id'])
            same_call = call and call['operation'] == owner and carrier == previous.id
            if (not accepted or not same_call or call['scope'] != scope or pending['scope'] != scope
                    or previous.input_snapshot['agent_input']['raw_text'] != text):
                raise HTTPException(409, '原操作仍有未核实的外发请求，请核对重复计费风险')
