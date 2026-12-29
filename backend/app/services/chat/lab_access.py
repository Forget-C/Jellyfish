"""实验室短事务在每次实际发送前按原受理身份重查模型、会话及文件。"""

import asyncio
from dataclasses import dataclass, replace
from hashlib import sha256
import json
from pathlib import Path

from fastapi import HTTPException
from langchain_core.messages import convert_to_messages
from sqlalchemy import select
from sqlalchemy.orm.attributes import flag_modified

from app.agent_execution import (
    BasisCheck, CallDecision, ExecutionContext, ExecutionControl, ExecutionFeedback, ExecutionPolicy,
    ExecutionRules, Finding, HumanQuestion, Problem, ModelCheck, NecessaryStep, admit,
)
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.contracts.model_execution import ModelExecutionBasis
from app.core.contracts.model_provider import DispatchStopped
from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.integrations.media_provider import ProviderDataError
from app.models.experiment_sessions import ExperimentMessage, ExperimentSession
from app.models.llm import ModelCategoryKey
from app.services.chat.artifact_revisions import user_turn, verify_inspected_outputs
from app.services.chat.lab_findings import (
    ReadStalled, check_batch_progress, read_correction, read_exploration, read_findings, with_rounds,
)
from app.services.chat.lab_simplification import SimplificationDispatch
from app.services.chat.lab_operations import load_reply, save_reply
from app.services.chat.tool_results import CONTEXT_LIMIT_ERROR, model_input_tokens
from app.services.chat.turn_recovery import checkpoint_digest, matches_checkpoint, now, tool_step
from app.services.execution_limits import OPERATION_LIMITS
from app.services.generation_canvas.assistant_media import resolve_assistant_media
from app.services.llm.execution_ledger import (
    OUTPUT_KEYS, output_limit, execute_turn_tool, reserve_request, settle_request, has_pending_dispatch, turn_tool_ledger,
)
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.resolver import get_model_by_category, get_provider_by_model_or_id
from app.services.llm.task_dispatch import on_dispatch_loop
from app.services.llm.task_execution import freeze_model_execution, resolve_task_model_execution
from app.services.generation_canvas.assistant_skills import ProductSkill, load_skill
from app.services.studio.experiment_access import require_experiment
from app.services.studio.experiment_messages import LAB_TOOL_RESULTS_KEY, lock_experiment_session


def has_extra_context(body):
    """检查最终报文是否额外携带工具、历史引用或替代指令。"""
    return any(body.get(key) for key in (
        'tools', 'functions', 'instructions', 'previous_response_id', 'conversation', 'prompt', 'system'))


def media_shortcut(text):
    """生成快捷指令仅由提交的首个词确定。"""
    parts = text.split(maxsplit=1)
    return {'/imagegen': 'image', '/videogen': 'video'}.get(parts[0]) if parts else None


async def shortcut_guidance(kind, progress, *, accepting=False):
    """只预载当前快捷指令的生成指导。恢复和受限动作必须沿用受理时的方法。"""
    async def record(load):
        progress['skill_load'] = load.model_dump(mode='json')

    try:
        path = Path(__file__).resolve().parents[2] / 'assistant_skills' / f'{kind}-generation' / 'SKILL.md'
        skill = ProductSkill.inspect(path)
        instructions = await load_skill(skill, record if accepting else None, origin="preload")
    except (OSError, ValueError) as error:
        raise HTTPException(422, '生成指导不可用，请稍后重试') from error
    basis = {'id': skill.id, 'version': skill.version}
    if not instructions:
        raise HTTPException(422, '生成指导不可用，请稍后重试')
    if accepting:
        progress['generation_skill'] = basis
    elif progress.get('generation_skill') != basis:
        raise HTTPException(409, '生成指导版本已变化，请重新提交')
    return instructions


async def verify_member(access):
    """资格无法核实与明确失效采用不同响应，均不可继续执行。"""
    try:
        await access.verify_member()
    except (InvalidMembership, MissingIdentity, UnknownUser) as error:
        raise HTTPException(403, 'LAB_ACCESS_DENIED') from error
    except IdentityUnavailable as error:
        raise HTTPException(503, 'LAB_ACCESS_UNAVAILABLE') from error


async def verify_turn_member(access, session_id, turn_id, owner):
    """仅在原租约内等待身份服务恢复。等待不持锁、不重发，也不借续租延长等待。"""
    deadline = None
    while True:
        try:
            await verify_member(access)
            return
        except HTTPException as error:
            if error.status_code != 503 or not owner:
                raise
            async with access.session() as reader:
                until = await reader.scalar(select(ExperimentSession.chat_lease_until).where(
                    ExperimentSession.id == session_id, ExperimentSession.active_turn == turn_id,
                    ExperimentSession.chat_execution['owner'].as_string() == owner,
                ))
            if not until:
                raise
            deadline = min(deadline or until, until)
            remaining = (deadline - now()).total_seconds()
            if remaining <= 0:
                raise
            await asyncio.sleep(min(1, remaining))
            if now() >= deadline:
                raise


@dataclass(frozen=True, kw_only=True)
class NestedCall:
    """调用名和模型给出的调用编号共同绑定一次内层推理。"""

    tool: str
    identity: str


class LastRequest(Exception):
    """主请求已用尽。将独立受理结果和未决范围交回原轮次。"""

    def __init__(self, notice='', *, completed=False):
        self.completed = completed
        if not completed:
            notice += '本轮请求额度已用尽，未完成其余处理。请核对已有结果后再继续。'
        super().__init__(notice)


async def remaining_requests(db, session, turn, reply, *, reviewing=False):
    """只读核对是否还能继续主推理。接管时须先重放既有步骤。"""
    row = await user_turn(db, session.id, turn.turn_id)
    state, _ = await load_reply(db, session, row)
    decision = authorize_reply(db.access.principal, state, session, turn.turn_id, turn.owner,
                               reply.basis, reply.capabilities)
    ledger, facts = turn_tool_ledger(state, decision, turn.owner, value='effect')
    capacity = ExecutionRules(decision, ledger).check({'requests': 1})
    if capacity.reason != 'exhausted':
        if reviewing and session.chat_execution['steps']:
            check_batch_progress(state, row.payload.get(LAB_TOOL_RESULTS_KEY, {}), session.chat_execution['steps'])
        return min(check.remaining for check in capacity.checks.values())
    if not reviewing:
        return 0
    execution = session.chat_execution
    cards = list(await db.scalars(select(ExperimentMessage).where(
        ExperimentMessage.session_id == session.id, ExperimentMessage.role == 'task',
        ExperimentMessage.payload['turn_id'].as_string() == session.active_turn)))
    if not await matches_checkpoint(db, session, cards, row):
        raise HTTPException(409, 'LAB_CHECKPOINT_CONFLICT')
    # 最终消息只交付任务号，不能据此认定前批取得的稿件、查证或观察已交付。
    calls = [call for step in execution['steps'] for call in step['tool_calls']]
    results = row.payload.get(LAB_TOOL_RESULTS_KEY, {})
    submissions = {m.payload['tool_call_id']: m.task_id for m in cards
                   if m.payload.get('modality') == 'analysis' or m.payload.get('submit_only') is True}
    ids = [submissions[c['id']] for c in calls if c['id'] in submissions
           and results.get(c['id'], {}).get('status') == 'success']
    verified = decision.scope if ids and len(ids) == len(calls) else frozenset()
    feedback = ExecutionFeedback(verified, deliverable=verified, findings=tuple(read_findings(state, row.payload)))
    result = reply_reservation(state, reply.basis, completion=feedback)(decision, ledger, facts, None)
    notice = f'任务已受理（{"、".join(ids)}）。请在任务卡查看进度和结果。' if ids else ''
    raise LastRequest(notice, completed=result.decision.reason == 'goal_met')


def text_binding(access, session_id, model, provider, *, kind='chat', file_ids=(),
                 generation=None, turn_id=None, owner=None, reply_caps=None, compact=None, nested=None, trial=None,
                 runtime_summary=False):
    """同一次解析提供外发核验和不含凭据的可持久化依据。"""
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    basis = freeze_model_execution(model, provider, config)

    draft = SimplificationDispatch(nested.identity) if nested and nested.tool == 'simplify_script' else None

    async def verify(body):
        await verify_turn_member(access, session_id, turn_id, owner)
        async with access.session() as reader:
            dispatch = body is not None and reply_caps is not None
            if dispatch or trial:
                await lock_experiment_session(reader, session_id)
            session = await require_experiment(reader, session_id, kind)
            if generation is not None and session.conversation_generation != generation:
                raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
            if not compact and turn_id is not None and (session.active_turn != turn_id
                                        or (session.chat_execution or {}).get('owner') != owner):
                raise HTTPException(409, 'CHAT_TURN_CHANGED')
            current = await get_model_by_category(reader, ModelCategoryKey.text, model_or_id=basis.model_id)
            source = await get_provider_by_model_or_id(reader, current)
            active = resolve_provider_config_from_provider(provider=source, category=ModelCategoryKey.text)
            # 仅采用已收回复时无需继续使用旧凭据。外发必须匹配刚构建的客户端。
            if active != config and (body is not None or not reply_caps or compact):
                raise HTTPException(409, 'LAB_MODEL_CHANGED')
            if (freeze_model_execution(current, source, active) != basis
                    or (body is not None and body.get('model') != basis.model_name)):
                raise HTTPException(409, 'LAB_MODEL_CHANGED')
            if file_ids and set(await resolve_assistant_media(reader, None, list(file_ids))) != set(file_ids):
                raise HTTPException(403, 'LAB_ATTACHMENT_UNAVAILABLE')

            if trial:
                return await trial(reader, session, body, basis)
            if dispatch:
                await verify_inspected_outputs(reader, session)
                row = await user_turn(reader, session_id, turn_id)
                estimate = None
                if 'messages' in body:
                    messages = convert_to_messages(body['messages'])
                    size = model_input_tokens(messages, None, body.get('tools', []))
                    if schema := body.get('response_format'):
                        # 与消息保持每两个字符一单位的估算，结构声明也占用模型上下文。
                        size += (len(json.dumps(schema, ensure_ascii=False, separators=(',', ':'))) + 1) // 2
                    estimate = ('chat_messages', size)
                if compact:
                    return await compact(reader, session, row, body, estimate, basis)
                state, root = await load_reply(reader, session, row)
                if shortcut := media_shortcut(row.content):
                    await shortcut_guidance(shortcut, state)
                decision = authorize_reply(access.principal, state, session, turn_id, owner, basis, reply_caps)
                step = len(session.chat_execution['steps'])
                if runtime_summary and any(r.get('summary_step') == step for r in state.get('requests', {}).values()):
                    # 框架可能在异常后重试，接管也可能再次跨过同一阈值。不能重新发送同一步的整理。
                    raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
                try:
                    state, ref = reserve_request(state, decision, body, reply_caps, owner,
                                                 session.chat_execution['owner'], input_estimate=estimate,
                                                 reserve=reply_reservation(state, basis, nested=nested, draft=draft,
                                                                           runtime_summary=runtime_summary))
                    if runtime_summary:
                        state['requests'][ref.call_id].update(purpose='runtime_summary', summary_step=step)
                    elif not nested:
                        state['reply_request'] = ref.call_id
                    if draft:
                        draft.register(state['requests'][ref.call_id], body)
                except ProviderDataError as error:
                    # 只有最终消息本身超过已知输入上限时，才提示缩小上下文。
                    if (str(error) == 'exhausted' and estimate and reply_caps.max_input_tokens
                            and estimate[1] > reply_caps.max_input_tokens):
                        raise HTTPException(422, CONTEXT_LIMIT_ERROR) from error
                    raise
                save_reply(row, root, state)
                outputs = {} if nested or runtime_summary else _tool_outputs(body, row)
                await reader.commit()
                return reply_receipt(access, session_id, turn_id, ref, nested=nested, outputs=outputs, draft=draft)
        return None

    async def verify_draft(body):
        # AgentBase.extract 会在普通异常后切换为非结构化请求，资格和额度拒绝必须终止。
        try:
            return await verify(body)
        except HTTPException as error:
            raise DispatchStopped('精简授权或模型已变化，请核实后重试') from error
        except ProviderDataError as error:
            raise DispatchStopped('精简请求未获准，请核对本轮额度与模型限制') from error

    return on_dispatch_loop(verify_draft if draft else verify), basis


async def media_bindings(db, choices):
    """可选媒体服务只在受理时解析。无效的偏好不能阻止纯文本回复。"""
    bindings = {}
    for category in (ModelCategoryKey.image, ModelCategoryKey.video):
        model_id = getattr(choices, category.value)
        if not model_id:
            continue
        try:
            model = await get_model_by_category(db, category, model_or_id=model_id)
            provider = await get_provider_by_model_or_id(db, model)
            config = resolve_provider_config_from_provider(provider=provider, category=category)
        except HTTPException:
            continue
        bindings[category.value] = freeze_model_execution(model, provider, config).model_dump(mode='json')
    return bindings


async def admit_turn_tool(db, session, turn, *, value, media_kind=None, inference=None, question_id=None, lookup=None):
    """在已核参、未命中恢复回执后，按实际工具用途申请本轮额度。"""
    await verify_member(db.access)
    row = await user_turn(db, session.id, turn.turn_id)
    state, root = await load_reply(db, session, row)
    model = await get_model_by_category(db, ModelCategoryKey.text, model_or_id=turn.models.text)
    provider = await get_provider_by_model_or_id(db, model)
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    basis = freeze_model_execution(model, provider, config)
    profile = ModelCapabilityProfile.model_validate(model.capability_profile or {})
    decision = authorize_reply(db.access.principal, state, session, turn.turn_id, turn.owner, basis, profile)
    if question_id is not None:
        # 只检查等待后是否有机会提交修订，不为提问预占或扣减真正的工具调用。
        context = decision.context
        problem = Problem(context.goal, state['scope'], question_id, 'revision_source', context.basis)
        checkpoint = any(call['id'] == question_id and call['name'] == 'revise_artifact'
                         for step in session.chat_execution['steps'] for call in step['tool_calls'])
        question = HumanQuestion(problem, 'artifact_choice', resumable=checkpoint)
        ledger, facts = turn_tool_ledger(state, decision, turn.owner, value=value)
        reply_reservation(state, basis, question=question)(decision, ledger, facts, None)
        save_reply(row, root, state)
        return
    if media_kind:
        # 仅新生成使用本轮的媒体选择。历史修订沿用原任务的模型。
        if kind := media_shortcut(row.content):
            if media_kind != kind:
                raise HTTPException(422, 'CHAT_TOOL_MODEL_REQUIRED')
            await shortcut_guidance(kind, state)
        selected = state.get('media_models', {}).get(media_kind)
        if not selected or selected['model_id'] != getattr(turn.models, media_kind):
            raise HTTPException(422, f'CHAT_{media_kind.upper()}_MODEL_REQUIRED')
        try:
            await resolve_task_model_execution(db, ModelExecutionBasis.model_validate(selected),
                                               ModelCategoryKey(media_kind), for_dispatch=True)
        except ProviderDataError as error:
            raise HTTPException(409, 'LAB_MODEL_CHANGED') from error
    # 同一模型指令的调用标识已由 tool_step 绑定参数。接管仅补办尚缺的内层外发。
    if inference and inference in state.get('inspections', ()):
        return
    records = row.payload.get(LAB_TOOL_RESULTS_KEY, {})
    exploration = read_exploration(state, records, session.chat_execution['steps'], lookup) if lookup else None
    correction = read_correction(state, records, lookup) if lookup else None
    findings = tuple(read_findings(state, row.payload)) if correction else ()
    progress = execute_turn_tool(state, decision, session.chat_execution['owner'], value=value,
                                 reserve=reply_reservation(state, basis, correction=correction, feedback=findings,
                                                           exploration=exploration))
    if inference:
        progress['inspections'] = [*state.get('inspections', ()), inference]
    save_reply(row, root, progress)


def _delivery_plan(state, ledger, work, nested, runtime_summary):
    """推理工具还需内部请求和主答。独立受理或可直接保存的证据不强求额外答复。"""
    if work.tool_value != 'inference' and work.ref.kind != 'model':
        return ledger, work
    minimum = {'requests': 1}
    if nested:
        # 本批工具共用一次主答。沿用触发本批的主请求估算，真正交付时按最终报文重算。
        outer = state['requests'].get(state.get('reply_request'))
        if not outer or outer.get('finish_reason') != 'tool_calls':
            raise ProviderDataError('missing_reply_request')
        minimum.update(input=outer['input'], output=outer['output'])
    delivery = NecessaryStep(minimum, kind='review')
    budget = replace(ledger.budget, plan={'reply': delivery})
    if work.ref.kind == 'model' and not nested and not runtime_summary:
        work = replace(work, step='reply')
    return replace(ledger, budget=budget), work


def reply_reservation(state, model, *, nested=None, draft=None, question=None, runtime_summary=False,
                      correction=None, feedback=(), exploration=None, completion=None):
    """在当前载体锁内使用已复核的模型与引用。一次申请只提交公共裁决返回的账本。"""
    basis = BasisCheck(version_current=True, references_current=True,
                       model=ModelCheck(state['model']['model_id'], model.model_id, enabled=True))

    def reserve(admission, ledger, facts, work):
        # 本地回读只需下一次主答。公共 inference 已检查这笔请求，无需再为内层模型留一份。
        if work and admission.context.carrier == 'turn' and exploration is None:
            ledger, work = _delivery_plan(state, ledger, work, nested, runtime_summary)
        if correction:
            ledger = with_rounds(ledger)
            work = replace(work, correction=correction)
        history, target, alternative = exploration or (None, None, False)
        rules = ExecutionRules(admission, ledger, history)
        context = admission.context
        result = None

        def receipt(ref):
            call = ledger.calls.get(ref.call_id)
            if not call or call.ref != ref or ref.scope != context.scope:
                return CallDecision('unmatched', ledger)
            if ref.kind == 'model':
                request = state['requests'].get(ref.call_id, {})
                expected = context.basis
                if context.goal == 'lab_compact' and ref.owner != context.claim_id:
                    expected = request.get('compaction_basis') or expected
                if request.get('operation') != context.operation_id or request.get('basis') != expected:
                    # 技术失败不会被公共规则列为待验成功。精简重试仍须匹配原先的申请依据。
                    if context.carrier == 'task' or (draft and draft.retry_of == ref.call_id):
                        raise ProviderDataError('unmatched')
                    return CallDecision('unmatched', ledger)
                if request.get('finish_reason') not in ('stop', 'tool_calls'):
                    return CallDecision('unmatched', ledger)
            return CallDecision(call.status, ledger)

        def decide(request):
            nonlocal result
            reviewed = frozenset(call.ref for call in ledger.calls.values()
                                 if control.receipt(call.ref) in ('success', 'executed'))
            findings = (Finding(question.problem, 'diagnosis'),) if question else feedback
            review = completion or ExecutionFeedback(frozenset(), findings=findings, local=True)
            result = rules.decide(facts, basis, review, work=request, reviewed=reviewed, question=question,
                                  problem=target, alternative=alternative)
            return result

        control = ExecutionControl(rules.check, decide, receipt)
        if completion:
            control.decide()
            return result
        if question:
            if control.check({'tools': 1, 'seconds': 1}) != 'allow' or control.decide().action != 'wait':
                raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
            return result
        if draft:
            work = replace(work, correction=draft.correction(state))
        decision = control.decide(work)
        if exploration and decision.reason in ('no_progress', 'judgment_cycle'):
            raise ReadStalled
        if decision.action != 'continue':
            raise ProviderDataError(decision.reason)
        return result

    return reserve


def reply_decision(principal, progress, owner, supports_tools, *, compact=False):
    """受理与每次外发按同一轮次和操作限制核准。"""
    target = progress['scope']
    scope = frozenset({target})
    context = ExecutionContext(
        principal=principal, carrier='request' if compact else 'turn', carrier_id=target,
        operation_id=progress['operation_id'],
        goal=progress['goal'], scope=scope, authorized_scope=scope, basis=progress['input'],
        supports_tools=supports_tools, claim_id=owner,
    )
    # 普通实验室答复没有额外的局部次数上限，沿用操作上限及原有的模型上下文检查。
    limits = progress.get('limits')
    if (not isinstance(limits, dict) or any(
            not isinstance(limits.get(key), int) or isinstance(limits[key], bool) or limits[key] < 0
            for key in OPERATION_LIMITS)):
        raise HTTPException(409, 'LAB_ACCESS_DENIED')
    policy = ExecutionPolicy(requests=limits['requests'], tools=limits['tools'], corrections=limits['corrections'])
    if compact:
        # 手动压缩仅允许分段生成摘要，不参与聊天工具及主答的预留。
        policy = policy.inherit(tools=0, corrections=0)
    decision = admit(context, policy)
    if decision.action != 'request':
        raise HTTPException(409, 'LAB_ACCESS_DENIED')
    return decision


def nested_response(session, progress, nested):
    """只复用当前轮次相同工具、相同指令已成功结算的模型回包。"""
    saved = session.chat_execution.get('nested', {}).get(nested.identity)
    if saved and (saved['tool'] != nested.tool or progress['calls'][saved['call_id']]['status'] != 'success'):
        raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
    return saved


def _tool_outputs(body, row):
    """只携带本轮实际外发的工具内容，忽略历史和已确认送达的调用。"""
    saved = row.payload.get(LAB_TOOL_RESULTS_KEY, {})
    outputs = {}
    for message in body.get('messages') or body.get('input') or ():
        if not isinstance(message, dict):
            continue
        if message.get('role') == 'user':
            outputs.clear()
            continue
        if message.get('role') == 'tool':
            identity, content = message.get('tool_call_id'), message.get('content')
        elif message.get('type') == 'function_call_output':
            identity, content = message.get('call_id'), message.get('output')
        else:
            continue
        record = saved.get(identity)
        if record and not record.get('delivered_by') and record['content'] == content:
            outputs[identity] = content
    return outputs


def _confirm_delivery(session, row, outputs, request_id):
    """在回执事务中合并当前记录，不用外发前快照覆盖其他工具的进展。"""
    records = dict(row.payload.get(LAB_TOOL_RESULTS_KEY, {}))
    # 送达后将首笔真实请求一并固定，不能在续答时改指轮次中其他成功调用。
    execution = session.chat_execution
    digests = dict(execution.get('result_digests', {}))
    for identity, content in outputs.items():
        record = records.get(identity)
        if record and not record.get('delivered_by') and record['content'] == content:
            records[identity] = {**record, 'delivered_by': request_id}
            digests[identity] = checkpoint_digest(records[identity])
    session.chat_execution = {**execution, 'result_digests': digests}
    row.payload = {**row.payload, LAB_TOOL_RESULTS_KEY: records}


def _preserve_public_time(db, record):
    """仅补记私有用量时显式沿用原时间，避免 ORM 自动刷新公开快照。"""
    if db.is_modified(record):
        flag_modified(record, 'updated_at')


def reply_receipt(access, session_id, turn_id, ref, *, nested, outputs, draft=None):
    """外部等待结束后才重取会话锁。迟到用量仅结算原调用。"""
    async def receive(response):
        # 租约仍在时成员资格也可能已变。先核实，失权后仅记原调用消耗。
        denial = None
        try:
            await verify_turn_member(access, session_id, turn_id, ref.owner)
        except HTTPException as error:
            denial = error
        async with access.session() as db, db.begin():
            session = await lock_experiment_session(db, session_id)
            # 清空后即使新代次复用了轮次号，迟到回包仍只结算原调用。
            retired = (session.compaction or {}).get('retired', {}) if session else {}
            for key, old in retired.items():
                if ref.call_id in old.get('calls', {}):
                    updated, _ = settle_request(old, ref, response, False)
                    session.compaction = {**session.compaction, 'retired': {**retired, key: updated}}
                    _preserve_public_time(db, session)
                    await db.commit()
                    raise HTTPException(409, 'CHAT_TURN_CHANGED')
            row = await user_turn(db, session_id, turn_id)
            if not session or not row:
                raise HTTPException(409, 'CHAT_TURN_CHANGED')
            active = (denial is None and session.active_turn == turn_id
                      and (session.chat_execution or {}).get('owner') == ref.owner)
            state, root = await load_reply(db, session, row)
            state, reason = settle_request(state, ref, response, active)
            summary = state['requests'][ref.call_id].get('purpose') == 'runtime_summary'
            followup = None
            if active and draft:
                followup = draft.assess(state['requests'][ref.call_id], ref.call_id, reason, response)
            if active and not nested and not summary and reason == 'stop':
                # 同事务将最终正文指纹留在原调用上，接管不只凭会话中的可见正文交付。
                text = response.choices[0].text
                state['requests'][ref.call_id]['reply_digest'] = sha256(text.encode()).hexdigest()
            save_reply(row, root, state)
            if not active:
                _preserve_public_time(db, row)
                if root is not row:
                    _preserve_public_time(db, root)
            if active and outputs and reason in ('stop', 'tool_calls'):
                _confirm_delivery(session, row, outputs, ref.call_id)
            if summary:
                if reason == 'tool_calls' or (reason == 'stop' and not (response.choices[0].text or '').strip()):
                    reason = 'invalid_summary'
            elif active and nested and not followup and reason in ('stop', 'tool_calls'):
                # 工具尚未完成业务校验。原始回包随结算保存，避免接管时再次推理。
                execution = session.chat_execution
                choice = response.choices[0]
                session.chat_execution = {**execution, 'nested': {
                    **execution.get('nested', {}), nested.identity: {
                        'tool': nested.tool, 'call_id': ref.call_id, 'text': choice.text, 'calls': choice.tool_calls,
                    },
                }}
            elif active and not nested and reason == 'tool_calls':
                execution = session.chat_execution
                step = tool_step(execution, response.choices[0])
                if step:
                    state['requests'][ref.call_id].update(
                        step_index=len(execution['steps']), step_digest=checkpoint_digest(step))
                    session.chat_execution = {**execution, 'steps': [*execution['steps'], step]}
                else:
                    session.chat_execution = {**execution, 'invalid_tool_call': ref.call_id}
                    reason = 'invalid_tool_calls'
            elif active and not nested and reason == 'stop':
                # 与原调用结算同事务保存，最终消息和事件成功写入时一起清除。
                session.chat_execution = {**session.chat_execution, 'received': {
                    'call_id': ref.call_id, 'text': response.choices[0].text,
                }}
        if denial:
            raise denial
        if followup:
            raise followup
        if active and reason == 'unknown':
            raise HTTPException(409, 'LAB_DISPATCH_UNKNOWN')
        if not active or reason not in ('stop', 'tool_calls'):
            raise HTTPException(409, 'CHAT_TURN_CHANGED' if not active else 'LAB_REPLY_INCOMPLETE')

    async def settle(response):
        # 流消费者可能因停止或失权关闭。已经收到的回执仍需完成原调用结算。
        pending = asyncio.create_task(receive(response))
        try:
            await asyncio.shield(pending)
        except HTTPException as error:
            if draft:
                raise DispatchStopped('精简轮次已变化，请核实原回执') from error
            raise
        except asyncio.CancelledError:
            await asyncio.gather(pending, return_exceptions=True)
            raise

    return on_dispatch_loop(settle)


def _chat_options(params):
    return {**params, **(params.get('model_kwargs') or {}), **(params.get('extra_body') or {})}


def read_input_limit(caps, basis):
    """回读页与主请求共享上下文。沿用实际模型参数和聊天默认输出，最终仍由外发预占核准。"""
    profile = ModelCapabilityProfile.model_validate(basis.capability_profile or {})
    if not profile.context_window:
        return caps.max_input_tokens
    params = dict(basis.model_params)
    chat_parameters(caps, profile, caps.native_streaming)(params)
    remaining = profile.context_window - output_limit(_chat_options(params))
    return max(0, min(caps.max_input_tokens, remaining))


def chat_parameters(caps, profile, streaming):
    """普通答复和手动压缩沿用模型声明的输出限制，缺省时补齐外发上限。"""
    def configure(params):
        params.update(streaming=streaming, disable_streaming=not streaming)
        options = _chat_options(params)
        if not any(key in options for key in OUTPUT_KEYS):
            params['max_tokens'] = caps.max_output_tokens or min(65_536, (profile.context_window or 131_072) // 2)

    return configure


def authorize_reply(principal, state, session, turn_id, owner, basis, profile):
    """外层、工具及其内部请求均须匹配受理时冻结的身份和能力。"""
    if (state['initiator'] != principal.user.user_id or state['tenant_id'] != principal.membership.tenant_id
            or state['model'] != basis.model_dump(mode='json')
            or state['scope'] != f'chat:{session.id}:{session.conversation_generation}:{turn_id}'
            or has_pending_dispatch(state)):
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    return reply_decision(principal, state, owner, profile.tool_results)
