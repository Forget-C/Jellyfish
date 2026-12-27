"""文本试模仅允许一次直接请求。原消息保存核准依据及调用进展。"""

from functools import partial
from hashlib import sha256

from fastapi import HTTPException

from app.agent_execution import ExecutionContext, ExecutionPolicy, admit
from app.core.integrations.media_provider import ProviderDataError
from app.models.experiment_sessions import ExperimentMessage
from app.services.chat.lab_access import chat_parameters, has_extra_context, reply_reservation, text_binding
from app.services.execution_limits import OPERATION_LIMITS
from app.services.llm.execution_ledger import reserve_request, settle_request
from app.schemas.studio.text_lab import TextLabRunRequest
from app.services.studio.experiment_interaction import check_trial_dispatch, text_stream_origin, text_stream_result
from app.services.studio.experiment_messages import LAB_PROGRESS_KEY, lock_experiment_session


class TrialFailure(Exception):
    """仅包含允许公开给本次试模的原因。"""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def _check_input(body, text):
    """检查合并 model_kwargs、extra_body 后的最终输入，避免夹带其他会话或工具。"""
    inputs = [body[key] for key in ('messages', 'input') if key in body]
    if inputs != [[{'role': 'user', 'content': text}]] or has_extra_context(body):
        raise TrialFailure('text_trial_limit', '文本试模只支持本次输入，请移除模型参数中的工具、指令或历史引用')


async def _receive(access, session_id, run_id, origin, ref, response):
    async with access.session() as writer:
        session = await lock_experiment_session(writer, session_id)
        user = await writer.get(ExperimentMessage, origin)
        if not user:
            retired = (session.compaction or {}).get('retired', {}) if session else {}
            if origin in retired:
                settled, _ = settle_request(retired[origin], ref, response, False)
                session.compaction = {**session.compaction, 'retired': {**retired, origin: settled}}
                await writer.commit()
            raise HTTPException(409, 'LAB_ACCESS_DENIED')
        active = not await text_stream_result(writer, session_id, run_id)
        settled, reason = settle_request(user.payload[LAB_PROGRESS_KEY], ref, response, active)
        user.payload = {**user.payload, LAB_PROGRESS_KEY: settled}
        await writer.commit()
    # 未知与不完整回包也要先结算原请求。不能凭已显示的正文推断成功。
    if reason == 'stop':
        return
    if reason == 'length':
        raise TrialFailure('response_truncated', '模型输出被截断')
    if reason in ('refusal', 'content_filter'):
        raise TrialFailure('provider_refused', '模型拒绝生成' if reason == 'refusal' else '模型过滤了输出')
    if reason in ('unknown', 'partial', 'sent'):
        raise TrialFailure('stream_result_unknown', '未收到有效结束信号，最终状态仍待核实')
    raise TrialFailure('provider_failed', '模型未能完成本次生成')


def trial_authorization(access, session_id, run_id, draft, delivery_lock, is_cancelled):
    """按本次选择绑定模型与输入，授权回调只接受最终提供方报文。"""
    scope = frozenset({f'text:{session_id}:{run_id}'})
    context = ExecutionContext(
        principal=access.principal, carrier='request', carrier_id=run_id, operation_id=run_id,
        goal='text_trial', scope=scope, authorized_scope=scope, claim_id=run_id,
        basis=sha256(draft.content.encode()).hexdigest(),
    )
    decision = admit(context, ExecutionPolicy(requests=1, tools=0, corrections=0))
    if decision.action != 'request':
        raise HTTPException(409, 'LAB_ACCESS_DENIED')

    def bind(model, provider, caps, profile, params):
        chat_parameters(caps, profile, True)(params)

        async def dispatch(db, session, body, basis):
            # 会话锁下重核另一受理键是否已经占用本次输入。
            try:
                await check_trial_dispatch(db, session, TextLabRunRequest(model_id=basis.model_id, content=draft.content))
            except HTTPException as error:
                raise TrialFailure('stream_result_unknown', '相同请求的结果待核实') from error
            async with delivery_lock:
                if await is_cancelled(run_id):
                    raise TrialFailure('cancelled', '试模已停止')
                return await reserve(db, body, basis)

        async def reserve(db, body, basis):
            origin = await text_stream_origin(db, session_id, run_id)
            row = await db.get(ExperimentMessage, origin) if origin else None
            if not row or row.content != draft.content or await text_stream_result(db, session_id, run_id):
                raise HTTPException(409, 'LAB_ACCESS_DENIED')
            _check_input(body, row.content)
            state = row.payload.get(LAB_PROGRESS_KEY)
            if state != draft.payload[LAB_PROGRESS_KEY]:
                raise HTTPException(409, 'LAB_ACCESS_DENIED')
            try:
                state, ref = reserve_request(state, decision, body, profile, run_id, run_id,
                                             reserve=reply_reservation(state, basis))
            except ProviderDataError as error:
                raise TrialFailure('text_trial_limit', '试模输入或输出超限，请缩短输入或核对模型输出上限') from error
            row.payload = {**row.payload, LAB_PROGRESS_KEY: state}
            await db.commit()

            return partial(_receive, access, session_id, run_id, origin, ref)

        authorize, basis = text_binding(access, session_id, model, provider, kind='text', trial=dispatch)
        draft.payload[LAB_PROGRESS_KEY] = {
            'limits': OPERATION_LIMITS.copy(), 'model': basis.model_dump(mode='json'),
            'operation_id': run_id, 'input': context.basis, 'initiator': access.principal.user.user_id,
            'tenant_id': access.principal.membership.tenant_id,
        }
        return authorize

    return bind
