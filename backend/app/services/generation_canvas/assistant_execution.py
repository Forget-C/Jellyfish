"""画布主轮次沿用会话租约。外发预占与回包分别在短事务内更新原轮进展。"""

import json
from contextlib import aclosing, contextmanager
from contextvars import ContextVar
from dataclasses import replace
from hashlib import sha256
from math import ceil
from time import time
from uuid import uuid4

from deepagents.backends import StateBackend
from deepagents.middleware.summarization import DEEPAGENTS_DEFAULT_SUMMARY_PROMPT, create_summarization_middleware
from fastapi import HTTPException
from langchain_core.messages import convert_to_messages
from langchain_core.messages.utils import get_buffer_string
from langgraph.config import get_config
from langgraph.constants import TAG_NOSTREAM
from pydantic import TypeAdapter
from sqlalchemy import select

from app.agent_execution import (
    BasisCheck, BudgetApproval, BudgetLayer, CallDecision, CallLedger, CallRecord, CallRef, Correction, Eligibility,
    ExecutionBudget, ExecutionContext, ExecutionControl, ExecutionFeedback, ExecutionPolicy,
    NecessaryStep, Operation, WorkRequest, extend_budget, operation_key, record_call,
    ExecutionRules, ModelCheck, Problem, admit,
)
from app.core.contracts.model_provider import DispatchStopped, ProviderChatResult
from app.core.integrations.media_provider import ProviderDataError
from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.schemas.canvas_assistant import CanvasAssistantOperation
from app.services.chat.compaction import COMPACTION_TIMEOUT_SECONDS
from app.services.chat.tool_results import model_input_tokens
from app.services.execution_limits import OPERATION_LIMITS
from app.services.generation_canvas.assistant_budget import CanvasContextLimit
from app.services.generation_canvas.assistant_checkpoint import assistant_lease_now
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.store import CanvasStore
from app.services.llm.execution_ledger import OUTPUT_KEYS, has_pending_dispatch, reserve_request, save_ledger, settle_request
from app.services.llm.task_dispatch import on_dispatch_loop


specialist_plan = ContextVar('canvas_specialist_plan', default=None)
specialist_id = ContextVar('canvas_specialist', default=None)
_summarizing = ContextVar('canvas_summarizing', default=False)
_repair = ContextVar('canvas_preview_repair', default=None)


@contextmanager
def preview_repair(kind):
    """一次已诊断的文本修正。仅传输层实际申请时才预占，正常补交不携带诊断。"""
    token = _repair.set((uuid4().hex, kind))
    try:
        yield
    finally:
        _repair.reset(token)


def configure_output(params, caps):
    """保持已声明的提供方参数。缺省上限沿用聊天默认值并受模型窗口约束。"""
    options = {**params, **(params.get('model_kwargs') or {}), **(params.get('extra_body') or {})}
    if not any(key in options for key in OUTPUT_KEYS):
        params['max_tokens'] = caps.max_output_tokens or min(65_536, (caps.context_window or 131_072) // 2)


def _admit(principal, state, owner, native_tools):
    limits = state.get('limits')
    if not isinstance(limits, dict) or any(
            type(limits.get(key)) is not int or not 0 <= limits[key] <= maximum
            for key, maximum in OPERATION_LIMITS.items()):
        raise HTTPException(409, 'Canvas assistant execution limits unavailable')
    scope = frozenset({state['scope']})
    decision = admit(ExecutionContext(
        principal=principal, carrier='turn', carrier_id=state['scope'], operation_id=state['operation_id'],
        goal=state['goal'], scope=scope, authorized_scope=scope, basis=state['basis'],
        supports_tools=native_tools, claim_id=owner,
    ), ExecutionPolicy(requests=limits['requests'], tools=limits['tools'], corrections=limits['corrections']))
    if decision.action != 'request':
        raise HTTPException(409, 'Canvas assistant execution not admitted')
    return decision


def _intent(request):
    """重送同一目标时，换号或切换流式显示都不能解除原调用的未决占用。"""
    return CanvasStore.command_digest({key: value for key, value in request.items()
                                       if key not in ('request_id', 'stream_reply', 'retry')})


def operation_summary(progress):
    """终态仅投影原操作计数，不公开租约、模型报文或内部账本。"""
    if not progress or not progress.get('operation_id') or 'operation' not in progress.get('layers', {}):
        return None
    layer = _LAYERS.validate_python(progress['layers'])['operation']
    settled = layer.settled.get('requests', 0)
    reserved = layer.reserved.get('requests', 0)
    return CanvasAssistantOperation(id=progress['operation_id'], settled_requests=settled,
                                    reserved_requests=reserved,
                                    remaining_requests=max(0, layer.effective_limits()['requests'] - settled - reserved))


def duplicate_call_id(progress):
    """只允许单项未决主答获批。专项、压缩及在途预占须先查回原件。"""
    if not progress or progress.get('pending_tasks'):
        return None
    calls = _CALLS.validate_python(progress.get('calls', {}))
    pending = [call for call in calls.values() if call.pending or call.status == 'reserved']
    if len(pending) != 1 or not pending[0].pending:
        return None
    key = pending[0].ref.call_id
    request = progress.get('requests', {}).get(key)
    if request and not any(request.get(k) for k in ('specialist', 'purpose', 'approval')):
        return key
    return None


def retry_source(request, turns, model_id, principal):
    """按原终态及最新同操作载体核对。风险许可随新受理落库，不可换号再次使用。"""
    retry = request.get('retry')
    if not retry:
        return None
    turn = next((item for item in turns if item.request_id == retry['source_request_id']), None)
    source = turn and turn.execution_progress
    if (not source or not source.get('operation_id') or source.get('initiator') != principal.user.user_id
            or source.get('tenant_id') != principal.membership.tenant_id):
        raise HTTPException(409, 'Canvas assistant retry unavailable')
    changed = source['intent'] != _intent(request) or model_id != source['model_id']
    if turn.text != request['text'] or (retry['mode'] == 'changed_basis') != changed:
        raise HTTPException(409, 'Canvas assistant retry basis mismatch')
    approved = retry.get('accept_duplicate_call_id')
    if approved or has_pending_dispatch(source):
        if (changed or not approved or approved != duplicate_call_id(source)
                or any((item.execution_progress or {}).get('retry', {}).get('accept_duplicate_call_id') == approved
                       for item in turns)):
            raise HTTPException(409, 'Check the original assistant receipt')
    if retry['mode'] != 'independent' and any(
            item.sequence > turn.sequence and (item.execution_progress or {}).get('operation_id') == source['operation_id']
            for item in turns):
        raise HTTPException(409, 'Canvas assistant retry already superseded')
    return source


def require_new_intent(request, pending, turns, compaction=None, *, source=None):
    """中断轮可能已被其他独立工作归档，仍按原调用的最新回执判定。"""
    intent = _intent(request)
    if any(state.get('intent') == intent for state in (compaction or {}).get('retired', [])):
        raise HTTPException(409, 'Assistant request still awaiting a receipt')
    retrying_failure = (source and pending and pending.get('failure_reply')
                        and pending['command']['request_id'] == request['retry']['source_request_id'])
    if (pending and not retrying_failure and _intent(pending['command']) == intent
            and (not pending.get('failure_reply') or has_pending_dispatch(pending.get('execution_progress')))):
        raise HTTPException(409, 'Resume the original assistant turn')
    for turn in turns:
        progress = turn.execution_progress or {}
        if progress is not source and progress.get('intent') == intent and has_pending_dispatch(progress):
            raise HTTPException(409, 'Assistant request still awaiting a receipt')


def continuation_usage(progress):
    """请求已结时仍可能缺少 Token 用量，分别展示尚未释放的预占。"""
    summary = operation_summary(progress)
    if summary is None:
        raise HTTPException(409, 'Canvas assistant operation unavailable')
    reserved = _LAYERS.validate_python(progress['layers'])['operation'].reserved
    return (f"本次设计的模型请求已结 {summary.settled_requests} 次，未结 {summary.reserved_requests} 次，"
            f"剩余 {summary.remaining_requests} 次。输入预占 {reserved.get('input', 0)} Token，"
            f"输出预占 {reserved.get('output', 0)} Token，实际费用未知。")


def time_offer(source, used, deadline):
    """只补足下一轮可用时间。操作累计按整秒向上取整，保留上轮尚未使用的份额。"""
    consumed = ceil(source.get('prior_seconds', 0) + used)
    total = _LAYERS.validate_python(source['layers'])['operation']
    hard = OPERATION_LIMITS['seconds']
    available = max(0, min(deadline, hard - consumed))
    amount = max(0, consumed + available - total.effective_limits()['seconds'])
    return {'seconds': amount, 'deadline': available, 'hard': hard}


def _continue_time(principal, source, predecessor, token, deadline):
    """在原问题的答复事务内核实展示值。重复答复直接返回原受理，不再次申请。"""
    used = predecessor['execution_budget']['used_seconds']
    offer = time_offer(source, used, deadline)
    if not offer['deadline'] or offer != predecessor.get('time_offer'):
        raise HTTPException(409, 'Canvas assistant time offer unavailable')
    elapsed = source.get('prior_seconds', 0) + used
    layers = _LAYERS.validate_python(source['layers'])
    total = layers['operation']
    total = replace(total, settled=total.settled | {'seconds': ceil(elapsed)},
                    hard=total.hard | {'seconds': offer['hard']}, extendable=frozenset({'seconds'}))
    if offer['seconds']:
        work = _admit(principal, source, token, source['native_tools'])
        operation = Operation(operation_key(work.context, source['intent']), source['operation_id'], total)
        approval = BudgetApproval(predecessor['question']['id'], operation.operation_id, None,
                                  'seconds', offer['seconds'], verified=True, approved=True, current=True)
        result = extend_budget(operation, work, approval, {})
        if result.reason != 'extended':
            raise HTTPException(409, 'Canvas assistant time approval unavailable')
        total = result.operation.total
    return elapsed, offer['deadline'], _LAYERS.dump_python({'operation': total}, mode='json')


def accept_turn(access, session, request, model_id, caps, deadline, previous, *, predecessor=None, retry=None):
    """接续可更新本次目标与模型，但不得重置原操作累计或更换受理主体。"""
    principal = access.access.principal
    identity = dict(initiator=principal.user.user_id, tenant_id=principal.membership.tenant_id,
                    project_id=access.project_id,
                    scope=access.turn_scope(session, request["request_id"]))
    if previous is None:
        state = {**identity, 'intent': _intent(request), 'operation_id': uuid4().hex, 'limits': {**OPERATION_LIMITS, 'seconds': deadline}}
        if retry:
            state['retry'] = request['retry']
            if request['retry']['mode'] != 'independent':
                total = _LAYERS.validate_python(retry.get('layers', {})).get('operation')
                if total is None or retry.get('elapsed') is None:
                    raise HTTPException(409, 'Canvas assistant retry budget unavailable')
                used = retry.get('prior_seconds', 0) + retry['elapsed']
                remaining = total.effective_limits()['seconds'] - ceil(used)
                if remaining <= 0:
                    raise HTTPException(409, 'Canvas assistant retry time exhausted')
                total = replace(total, settled=total.settled | {'seconds': ceil(used)})
                state.update(operation_id=retry['operation_id'], prior_seconds=used,
                             attempt_state=retry.get('attempt_state', {}),
                             prompt_attempts=retry.get('prompt_attempts', []))
                state['limits']['seconds'] = min(deadline, remaining)
                state['layers'] = _LAYERS.dump_python({'operation': total, 'task': BudgetLayer(state['limits'])}, mode='json')
        if predecessor:
            source = predecessor.get('execution_progress') or {}
            if (any(source.get(key) != identity[key] for key in ('initiator', 'tenant_id', 'project_id'))
                    or not source.get('operation_id') or has_pending_dispatch(source)
                    or 'operation' not in source.get('layers', {})):
                raise HTTPException(409, 'Canvas assistant predecessor unavailable')
            elapsed, seconds, layers = _continue_time(principal, source, predecessor, access.token, deadline)
            state.update(operation_id=source['operation_id'], prior_seconds=elapsed,
                         attempt_state=source.get('attempt_state', {}),
                         prompt_attempts=source.get('prompt_attempts', []))
            state['limits']['seconds'] = seconds
            state['layers'] = {**layers, 'task': {'limits': state['limits']}}
    else:
        state = previous.get('execution_progress')
        if not state:
            raise HTTPException(409, 'Canvas assistant execution limits unavailable')
        if any(state.get(key) != value for key, value in identity.items()):
            raise HTTPException(409, 'Canvas assistant execution changed')
    state = {**state, 'model_id': model_id, 'basis': CanvasStore.command_digest(request),
             'goal': 'canvas_reply', 'native_tools': caps.tool_results,
             'stream': bool(request.get('stream_reply') and caps.native_streaming)}
    _admit(principal, state, access.token, caps.tool_results)
    return state


NO_FOLLOWUP = '本轮剩余请求额度不足，无法继续后续推理。'


def _reservation(state):
    """仅允许在原操作内核实过的模型回执支持下一步。"""
    def reserve(admission, ledger, facts, work):
        if steps := specialist_plan.get():
            # 同批并发预占后，已启动的步骤只按账本计量，不再占用计划份额。
            started = {item.get('specialist') for item in state.get('requests', {}).values()}
            plan = {key: NecessaryStep({'requests': 1}, 'review', dependencies)
                    for key, dependencies in steps.items() if key not in started}
            ledger = replace(ledger, budget=replace(ledger.budget, plan=plan))
            if specialist_id.get() in plan:
                work = replace(work, step=specialist_id.get())
        rules = ExecutionRules(admission, ledger)
        model = state['model_id']
        basis = BasisCheck(version_current=True, references_current=True, model=ModelCheck(model, model, enabled=True))
        result = None

        def receipt(ref):
            record = ledger.calls[ref.call_id]
            if ref.kind == 'tool':
                tool = state.get('tools', {}).get(ref.call_id)
                if tool and tool['operation'] == admission.context.operation_id and ref.scope == admission.context.scope:
                    return CallDecision(record.status, ledger)
                return CallDecision('unmatched', ledger)
            request = state['requests'][ref.call_id]
            if (record.ref == ref and ref.scope == admission.context.scope
                    and request['operation'] == admission.context.operation_id
                    and request.get('finish_reason') in ('stop', 'tool_calls')):
                return CallDecision(record.status, ledger)
            return CallDecision('unmatched', ledger)

        def decide(request):
            nonlocal result
            reviewed = frozenset(call.ref for call in ledger.calls.values() if control.receipt(call.ref) in ('success', 'executed'))
            result = rules.decide(facts, basis, ExecutionFeedback(frozenset(), local=True),
                                  work=request, reviewed=reviewed)
            return result

        control = ExecutionControl(rules.check, decide, receipt)
        repair = None if _summarizing.get() else _repair.get()
        if repair:
            diagnosis, kind = repair
            problem = Problem(state['goal'], state['scope'], 'canvas_preview', kind, state['basis'])
            work = replace(work, correction=Correction(diagnosis, kind, frozenset({problem})))
        control.decide(work)
        capacity = result.decision.capacity
        if specialist_id.get() and capacity and capacity.reason in ('verify', 'protected', 'exhausted'):
            _explain_specialist_limit(capacity)
        # 仅修正机会用尽时结束可选修复，保留已交付的独立正文与诊断。
        if repair and capacity and any(key == 'corrections' and check.reason == 'exhausted'
                                       for (_, key), check in capacity.checks.items()):
            raise DispatchStopped('Canvas preview correction limit reached')
        if capacity and any(scope == 'model' and check.reason == 'exhausted'
                            for (scope, _), check in capacity.checks.items()):
            raise CanvasContextLimit()
        if result.decision.reason == 'no_followup' or (capacity and any(
                key == 'requests' and check.reason == 'exhausted'
                for (_, key), check in capacity.checks.items())):
            raise HTTPException(409, NO_FOLLOWUP)
        return result

    return reserve


class IncompleteCanvasReply(DispatchStopped):
    """中止未完成的模型调用，避免执行图使用残片或再次请求。"""


_LAYERS = TypeAdapter(dict[str, BudgetLayer])
_CALLS = TypeAdapter(dict[str, CallRecord])


def _explain_specialist_limit(capacity):
    """只回传原操作受限资源的计量，保留独立专项完成结果。"""
    reason = {'verify': '在途占用', 'protected': '已为必要复核预留', 'exhausted': '剩余不足'}[capacity.reason]
    for key, name in [('requests', '请求'), ('input', '输入 Token '), ('output', '输出 Token ')]:
        check = capacity.checks.get(('operation', key))
        if check and check.reason == capacity.reason:
            raise IncompleteCanvasReply(
                f'专项{name}额度{reason}，已用 {check.settled}，在途 {check.reserved}，可用 {check.remaining}。'
            )


async def start_canvas_read(access, options, *, source, call_id=None, reference=None):
    """在进入实际查证时累计一次。拦截和回执复用均在此前完成，查证结果另由检查点保存。"""
    arguments = {'options': options.model_dump(mode='json'), 'reference': reference}
    await start_evidence_tool(access, 'read_canvas', arguments, source=source, call_id=call_id)


async def start_evidence_tool(access, name, arguments, *, source, call_id):
    """画布查证、专业技能及示例读取共用本轮工具额度。"""
    await access.verify()
    async with access.progress_lock, access.access.session() as db, db.begin():
        session = await access.lock_session(db)
        pending = session.pending_request if session else None
        state = (pending or {}).get('execution_progress')
        if (not state or session.pending_token != access.token or not session.pending_until
                or session.pending_until <= assistant_lease_now()):
            raise HTTPException(409, 'Canvas assistant execution unavailable')
        principal = access.access.principal
        admission = _admit(principal, state, access.token, state['native_tools'])
        layers = _LAYERS.validate_python(state['layers']) if 'layers' in state else {
            key: BudgetLayer(state['limits'].copy()) for key in ('task', 'operation')
        }
        ledger = CallLedger(admission.policy.bound(ExecutionBudget(layers)), _CALLS.validate_python(state.get('calls', {})))
        context = admission.context
        ref = CallRef(uuid4().hex, access.token, 'tool', scope=context.scope)
        facts = Eligibility(principal=principal, operation_id=context.operation_id, scope=context.scope,
                            current_claim=session.pending_token, access=True, approved=True)
        # 画布查证可留下独立证据。技能指令与示例需要后续推理才能用于答复。
        value = 'evidence' if name == 'read_canvas' else 'inference'
        result = _reservation(state)(admission, ledger, facts, WorkRequest(ref, tool_value=value))
        if result.decision.action != 'continue':
            raise HTTPException(409, 'Canvas assistant read not allowed')
        state = save_ledger(state, record_call(result.ledger, ref, 'executed').ledger)
        receipt = dict(operation=context.operation_id, basis=context.basis, name=name, source=source,
                       tool_call_id=call_id, digest=CanvasStore.command_digest(arguments))
        state['tools'] = {**state.get('tools', {}), ref.call_id: receipt}
        session.pending_request = {**pending, 'execution_progress': state}


def _input_estimate(body):
    estimate = None
    if 'messages' in body:
        size = model_input_tokens(convert_to_messages(body['messages']), None, body.get('tools', []))
        # 与聊天消息采用相同的字符估算，覆盖消息和原生工具列表之外的声明。
        for key in ('response_format', 'functions', 'instructions', 'system', 'prompt'):
            if value := body.get(key):
                size += (len(json.dumps(value, ensure_ascii=False, separators=(',', ':'))) + 1) // 2
        estimate = ('chat_messages', size)
    return estimate


def _save_approval(turn, latest, progress):
    """审批调用仍归原轮。后继只承接操作层与未决标识，避免重复登记同一调用。"""
    turn.execution_progress = progress
    if latest is not turn:
        current = latest.execution_progress
        latest.execution_progress = {
            **current, 'layers': {**current['layers'], 'operation': progress['layers']['operation']},
            'pending_tasks': [turn.request_id] if has_pending_dispatch(progress) else [],
        }


async def reserve_approval(access, db, body, caps, model_id, evidence):
    """独立审批沿用已归档轮次的操作累计，按审批版本和组记录，不重开主图。"""
    key = (access.canvas_id, evidence.version)
    turn = await db.get(CanvasAssistantTurn, key, with_for_update=True, populate_existing=True)
    state = (turn.execution_progress if turn else None) or {}
    principal = access.access.principal
    if (state.get('model_id') != model_id or state.get('initiator') != principal.user.user_id
            or state.get('tenant_id') != principal.membership.tenant_id
            or state.get('project_id') != access.project_id or has_pending_dispatch(state)
            or evidence.request_id not in {(turn.approval_requests or {}).get(key) for key in ('edit', 'layout')}):
        raise HTTPException(409, 'Canvas approval execution unavailable')
    # 会话锁阻止新轮受理。旧提案以同操作最新终态的累计申请，不重开旧余额。
    latest = await db.scalar(select(CanvasAssistantTurn).where(
        CanvasAssistantTurn.canvas_id == access.canvas_id,
        CanvasAssistantTurn.execution_progress['operation_id'].as_string() == state['operation_id'],
    ).order_by(CanvasAssistantTurn.sequence.desc()).limit(1).with_for_update().execution_options(populate_existing=True))
    if not latest or has_pending_dispatch(latest.execution_progress):
        raise HTTPException(409, 'Canvas approval operation unavailable')
    latest_key = (access.canvas_id, latest.request_id)
    state = {**state, 'layers': {**state['layers'], 'operation': latest.execution_progress['layers']['operation']}}
    owner = uuid4().hex
    decision = _admit(principal, state, owner, False)
    updated, ref = reserve_request(state, decision, body, caps, owner, owner,
                                   input_estimate=_input_estimate(body), reserve=_reservation(state))
    updated['requests'][ref.call_id].update(model_id=model_id, approval=evidence.request_id, group=evidence.group_id)
    _save_approval(turn, latest, updated)
    await db.commit()

    async def settle(response):
        async with access.access.session() as writer, writer.begin():
            await writer.get(CanvasAssistantSession, access.canvas_id, with_for_update=True)
            current = await writer.get(CanvasAssistantTurn, key, with_for_update=True)
            carrier = await writer.get(CanvasAssistantTurn, latest_key, with_for_update=True)
            progress, reason = settle_request(current.execution_progress, ref, response, True)
            _save_approval(current, carrier, progress)
        if reason != 'stop':
            raise DispatchStopped('独立审批未获得完整结论')

    return on_dispatch_loop(settle)


_RESULT = TypeAdapter(ProviderChatResult)


class _Replay(DispatchStopped):
    """原图节点在最终报文授权时命中已结算结果，终止本次传输。"""


class RecoveringProvider:
    """保持原 LangChain 解析与检查点路径，同步和流式均只交付完整原件。"""

    def __init__(self, provider):
        self.provider = provider

    async def invoke(self, messages, *, options=None):
        try:
            return await self.provider.invoke(messages, options=options)
        except _Replay as replay:
            return replay.args[0]

    async def stream(self, messages, *, options=None):
        try:
            async with aclosing(self.provider.stream(messages, options=options)) as events:
                async for event in events:
                    yield event
        except _Replay as replay:
            result = replay.args[0]
            yield replace(result.choices[0], usage=result.usage)


def _graph_step():
    try:
        metadata = get_config()['metadata']
    except RuntimeError:
        return None
    return metadata.get('langgraph_checkpoint_ns')


async def reserve_reply(access, db, session, body, caps, model_id, model_basis):
    """传输层仅在实际发送前调用。预占提交后才返回原调用专属结算函数。"""
    pending = session.pending_request if session else None
    state = (pending or {}).get('execution_progress')
    if (not state or session.pending_token != access.token or not session.pending_until
            or session.pending_until <= assistant_lease_now() or state['model_id'] != model_id):
        raise HTTPException(409, 'Canvas assistant execution unavailable')
    decision = _admit(access.access.principal, state, access.token, caps.tool_results)
    specialist = specialist_id.get()
    # 专项子图重建时节点命名空间会变化。按本轮任务号定位，再校验完整报文与模型。
    step = specialist or (None if _summarizing.get() else _graph_step())
    received = pending.get('specialist_responses', {}).get(specialist) if specialist else pending.get('received')
    if step and received and received['step'] == step:
        key = received['call']
        request = state['requests'][key]
        payload = json.dumps(body, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
        if (state['calls'][key]['status'] != 'success' or request.get('specialist') != specialist
                or request['basis'] != state['basis']
                or request['operation'] != state['operation_id'] or received['model'] != model_basis
                or request['digest'] != sha256(payload).hexdigest()):
            raise DispatchStopped('Canvas assistant response basis changed')
        raise _Replay(_RESULT.validate_python(received['result']))
    # 只读同批专项并发时，其他专项的未回包调用仍在共享预算中占用额度。
    # 当前专项只检查自身重发风险，主答必须等所有调用核实后才能继续。
    siblings = {key: call for key, call in state.get('calls', {}).items()
                if specialist and call['status'] == 'reserved' and call['ref']['owner'] == access.token
                and state['requests'][key].get('specialist') not in (None, specialist)}
    if siblings:
        state = {**state, 'calls': {k: v for k, v in state['calls'].items() if k not in siblings}}
    try:
        state, ref = reserve_request(state, decision, body, caps, access.token, session.pending_token,
                                     input_estimate=_input_estimate(body), reserve=_reservation(state))
    except ProviderDataError as error:
        raise HTTPException(409, 'Canvas assistant request not allowed') from error
    state['calls'].update(siblings)
    state['requests'][ref.call_id].update(model_id=model_id, specialist=specialist)
    if _summarizing.get():
        state['requests'][ref.call_id]['purpose'] = 'runtime_summary'
    session.pending_request = {**pending, 'execution_progress': state}
    turn_id = pending['command']['request_id']
    await db.commit()

    async def settle(response):
        async with access.progress_lock, access.access.session() as writer, writer.begin():
            current = await access.lock_session(writer)
            latest = (current.pending_request or {}) if current else {}
            progress = latest.get('execution_progress') or {}
            if ref.call_id in progress.get('calls', {}):
                updated, reason = settle_request(progress, ref, response, current.pending_token == ref.owner)
                if (step and current.pending_token == ref.owner and reason in ('stop', 'tool_calls')
                        and not isinstance(response, str)):
                    receipt = {
                        'step': step, 'call': ref.call_id, 'model': model_basis,
                        'result': _RESULT.dump_python(response, mode='json'),
                    }
                    if specialist:
                        responses = {**latest.get('specialist_responses', {}), specialist: receipt}
                        latest = {**latest, 'specialist_responses': responses}
                    else:
                        latest = {**latest, 'received': receipt}
                current.pending_request = {**latest, 'execution_progress': updated}
            elif not isinstance(current, CanvasAssistantSession):
                # 方案每轮独立持久化，无画布归档可接管迟报。
                return
            else:
                turn = await writer.get(CanvasAssistantTurn, (access.canvas_id, turn_id), with_for_update=True)
                if _settle_retired(current, ref, response):
                    return
                if turn and ref.call_id in (turn.execution_progress or {}).get('calls', {}):
                    turn.execution_progress, _ = settle_request(turn.execution_progress, ref, response, False)
                return
        # 先提交实发回执，再阻止拒绝响应夹带的正文或工具进入执行图。
        if reason in ('refusal', 'content_filter'):
            raise IncompleteCanvasReply('模型拒绝生成，回复未完成。')
        if reason == 'length':
            raise IncompleteCanvasReply('模型输出被截断，回复未完成。')
        if reason == 'unknown':
            raise IncompleteCanvasReply('无法确认请求是否送达，重复发送可能再次计费。请先核实原回执。')
        if reason in ('partial', 'sent'):
            raise IncompleteCanvasReply('模型连接中断，回复未完成。')

    return on_dispatch_loop(settle)


def reset_progress(session, archived):
    """已知未决回执先核实。在途压缩或已停止的在途回复仅保留计量，不保留正文。"""
    retired = []
    pending = (session.pending_request or {}).get('execution_progress')
    for state in [*(session.compaction or {}).get('retired', []), pending, *archived]:
        if not state:
            continue
        progress = {**state}
        compression = progress.pop('compaction', None)
        for ledger in (progress, compression):
            if not has_pending_dispatch(ledger):
                continue
            calls = ledger.get('calls', {})
            if (ledger.get('pending_tasks') or any(
                    call['status'] in ('sent', 'partial', 'unknown')
                    or (call['status'] == 'reserved' and ledger.get('requests', {}).get(key, {}).get('approval'))
                    for key, call in calls.items())):
                raise diagnostic('CANVAS_ASSISTANT_RECEIPT_PENDING', '请先核实助手未确认的模型回执，再重置对话。',
                                 {'canvas_id': session.canvas_id}, status=409, blocks=['reset'])
            retired.append({key: ledger[key] for key in (
                'calls', 'requests', 'layers', 'operation_id', 'initiator', 'tenant_id', 'scope', 'intent', 'goal',
            ) if key in ledger})
    return {'retired': retired} if retired else None


def _settle_retired(session, ref, response):
    """旧调用按原标识结算，禁止用正文或原工具结果推进新对话。"""
    if not session:
        return False
    retired = list((session.compaction or {}).get('retired', []))
    for index, ledger in enumerate(retired):
        if ref.call_id in ledger['calls']:
            updated, _ = settle_request(ledger, ref, response, False)
            retired.pop(index)
            if has_pending_dispatch(updated):
                retired.append(updated)
            session.compaction = {'retired': retired} if retired else None
            return True
    return False


def compaction_dispatch(access, session, material, caps):
    """首个被压缩的轮次保存独立操作。重试沿用累计，段间逐次核对会话和模型。"""
    principal = access.access.principal
    generation, watermark = session.conversation_generation, session.sequence
    previous = session.compaction
    key = (access.canvas_id, material[0]['turn_id'])
    scope = f'compact:{access.canvas_id}:{generation}:{key[1]}'
    owner = uuid4().hex
    deadline = time() + COMPACTION_TIMEOUT_SECONDS
    digest = CanvasStore.command_digest({'previous': previous, 'turns': material})

    def unchanged(current):
        return (current and current.conversation_generation == generation and current.sequence == watermark
                and current.compaction == previous and not current.pending_request)

    async def reserve(db, current, body, model_id):
        if not unchanged(current):
            raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
        origin = await db.get(CanvasAssistantTurn, key, with_for_update=True)
        progress = origin.execution_progress or {}
        state = progress.get('compaction') or {
            'initiator': principal.user.user_id, 'tenant_id': principal.membership.tenant_id,
            'operation_id': uuid4().hex, 'goal': 'canvas_compact', 'scope': scope, 'limits': OPERATION_LIMITS.copy(),
        }
        if (state['scope'] != scope or state['initiator'] != principal.user.user_id
                or state['tenant_id'] != principal.membership.tenant_id or time() >= deadline):
            raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
        if (has_pending_dispatch(state)
                or (state.get('owner') != owner and state.get('until', 0) > time())):
            raise HTTPException(409, 'CHAT_COMPACTION_BUSY')
        state = {**state, 'owner': owner, 'until': deadline, 'model_id': model_id, 'basis': digest}
        decision = _admit(principal, state, owner, False)
        try:
            updated, ref = reserve_request(state, decision, body, caps, owner, owner,
                                           input_estimate=_input_estimate(body), reserve=_reservation(state))
        except CanvasContextLimit as error:
            raise HTTPException(422, 'CHAT_COMPACTION_INPUT_LIMIT') from error
        except ProviderDataError as error:
            if str(error) in ('exhausted', 'protected', 'verify'):
                raise HTTPException(409, 'CHAT_COMPACTION_LIMIT') from error
            raise
        updated['requests'][ref.call_id]['model_id'] = model_id
        origin.execution_progress = {**progress, 'compaction': updated}
        await db.commit()

        async def settle(response):
            async with access.access.session() as writer, writer.begin():
                latest = await writer.get(CanvasAssistantSession, access.canvas_id, with_for_update=True)
                row = await writer.get(CanvasAssistantTurn, key, with_for_update=True)
                active = unchanged(latest)
                ledger = ((row.execution_progress if row else None) or {}).get('compaction', {})
                if _settle_retired(latest, ref, response):
                    active = False
                elif ref.call_id not in ledger.get('calls', {}):
                    raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
                else:
                    settled, reason = settle_request(ledger, ref, response, active)
                    if not active or reason != 'stop' or not (response.choices[0].text or '').strip():
                        settled.pop('until', None)
                    row.execution_progress = {**row.execution_progress, 'compaction': settled}
            if not active:
                raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
            if not isinstance(response, str) and reason != 'stop':
                raise HTTPException(502, 'CHAT_COMPACTION_FAILED')

        return on_dispatch_loop(settle)

    return reserve, owner


def runtime_summary(client):
    """保留框架阈值和历史分割。摘要只交回框架，不作为主答流出或触发工具。"""
    async def summarize(messages):
        prompt = DEEPAGENTS_DEFAULT_SUMMARY_PROMPT.format(messages=get_buffer_string(messages, format='xml'))
        token = _summarizing.set(True)
        try:
            response = await client.ainvoke(prompt.rstrip(), config={'tags': [TAG_NOSTREAM]})
            if not response.text.strip() or response.tool_calls or response.invalid_tool_calls:
                raise IncompleteCanvasReply('对话整理未完成。')
            return response.text.strip()
        finally:
            _summarizing.reset(token)

    return create_summarization_middleware(client, StateBackend(), summarizer=summarize)
