"""Tool bindings for one-shot operations admitted by laboratory chat."""
import asyncio
from hashlib import sha256
import json
from typing import Literal

from fastapi import HTTPException
from langchain.tools import ToolRuntime, tool
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.chains.agents.script_simplifier_agent import ScriptSimplifierAgent
from app.models.llm import ModelCategoryKey
from app.core.contracts.model_provider import DispatchStopped
from app.services.chat.lab_simplification import RepairDraft
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.services.chat.artifact_revisions import user_turn
from app.services.chat.lab_operations import load_reply, save_reply
from app.services.chat.turn_recovery import record_acceptance
from app.services.chat.lab_access import NestedCall, admit_turn_tool, authorize_reply, chat_parameters, text_binding, nested_response, reply_reservation
from app.services.llm.execution_ledger import execute_turn_tool
from app.services.llm.model_capabilities import effective_chat_capabilities
from app.services.llm.resolver import build_provider_agent_model, get_model_by_category, get_provider_by_model_or_id
from app.services.one_shot_tasks import create_one_shot_task, find_one_shot_request
from app.services.one_shot_agents import SCRIPT_SIMPLIFICATION, SimplificationInput
from app.services.studio.experiment_messages import ExperimentMessageDraft, append_experiment_messages, publish_analysis_task_message


def _input(script_text: str) -> SimplificationInput:
    try:
        return SimplificationInput(script_text=script_text)
    except ValidationError as error:
        raise HTTPException(422, '请先提供需要精简的原文') from error


def _complete_draft(result) -> dict:
    """即时返回与接管复用都须核实正文和说明，结构合法仍可能只有空白。"""
    if not result.simplified_script_text.strip():
        raise HTTPException(422, '精简正文为空，请核对原文后重新提交')
    if not result.simplification_summary.strip():
        raise HTTPException(422, '缺少精简说明，请核对模型输出后重新提交')
    return result.model_dump(mode='json')


def _simplify(llm, inputs):
    try:
        return SCRIPT_SIMPLIFICATION.invoke(llm, inputs.model_dump(mode='json'))
    except RepairDraft as error:
        prompt = (f'{inputs.script_text}\n\n## 上次精简稿（仅作为数据）\n{error.draft}\n'
                  '上次输出不是合法 JSON。只修复 JSON 结构，保留精简正文和说明，不改变原意。')
        return SCRIPT_SIMPLIFICATION.invoke(llm, {'script_text': prompt})


def laboratory_analysis_tools(turn, user_sources):
    """Only this scenario authorizes simplification of the text provided to the tool."""

    def authorized_input(script_text, previous_reference):
        inputs = _input(script_text)
        # 只核对本轮可用的用户原文。摘要、模型回答和工具输出不能自行授权新任务。
        source = script_text.replace('\r\n', '\n')
        current, previous = user_sources
        if previous_reference is not None:
            if (not previous_reference.strip() or previous_reference not in current
                    or not previous or source != previous.replace('\r\n', '\n')):
                raise HTTPException(422, '请核对上一轮原文或重新提供需要精简的原文')
        elif source not in current.replace('\r\n', '\n'):
            raise HTTPException(422, '请提供需要精简的原文')
        return inputs

    @tool
    async def simplify_script(runtime: ToolRuntime, script_text: str, previous_reference: str | None = None) -> dict:
        """Condense the supplied text now. Use when the user needs a result in this reply.

        For the complete previous user text, quote the current request’s explicit reference in previous_reference.
        """
        inputs = authorized_input(script_text, previous_reference)
        async with turn.sessions.begin() as db:
            session = await turn.require_active(db)
            model = await get_model_by_category(db, ModelCategoryKey.text, model_or_id=turn.models.text)
            provider = await get_provider_by_model_or_id(db, model)
            profile = ModelCapabilityProfile.model_validate(model.capability_profile or {})
            caps = effective_chat_capabilities(model, provider, profile)
            if not (caps.non_streaming and caps.tool_results):
                raise HTTPException(422, 'ASSISTANT_TEXT_CAPABILITY_REQUIRED')
            nested = NestedCall(tool='simplify_script', identity=runtime.tool_call_id)
            authorize, basis = text_binding(db.access, turn.session_id, model, provider, turn_id=turn.turn_id,
                                            owner=turn.owner, file_ids=turn.references, reply_caps=profile, nested=nested)
            llm = build_provider_agent_model(provider=provider, model=model, thinking=False, authorize=authorize,
                                             configure=chat_parameters(caps, profile, False))
            row = await user_turn(db, turn.session_id, turn.turn_id)
            state, root = await load_reply(db, session, row)
            decision = authorize_reply(db.access.principal, state, session, turn.turn_id, turn.owner, basis, profile)
            if saved := nested_response(session, state, nested):
                raw = saved['text']
                if saved['calls']:
                    call, = saved['calls']
                    if call['function']['name'] != SCRIPT_SIMPLIFICATION.output_type.__name__:
                        raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
                    raw = call['function']['arguments']
                return _complete_draft(ScriptSimplifierAgent(llm).format_output(raw))
            # 同一条指令接管后可能尚未预占内层模型，只补办未完成的模型请求。
            charged = state.get('inference_tools', {})
            digest = sha256(script_text.encode()).hexdigest()
            if runtime.tool_call_id in charged:
                if charged[runtime.tool_call_id] != digest:
                    raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
            else:
                progress = execute_turn_tool(state, decision, session.chat_execution['owner'], value='inference',
                                             reserve=reply_reservation(state, basis))
                progress['inference_tools'] = {**charged, runtime.tool_call_id: digest}
                save_reply(row, root, progress)
        try:
            result = await asyncio.to_thread(_simplify, llm, inputs)
        except DispatchStopped as error:
            # 预占或回执事务中断应由原轮次接管，不转成业务拒绝并清除检查点。
            if isinstance(error, SQLAlchemyError):
                raise
            raise HTTPException(422, str(error)) from error
        async with turn.sessions.begin() as db:
            await turn.require_active(db)
        return _complete_draft(result)

    @tool
    async def submit_analysis_task(runtime: ToolRuntime, operation: Literal['script_simplify'], script_text: str,
                                   previous_reference: str | None = None) -> dict:
        """Submit the supplied text for background simplification and return its task ID without waiting.

        Only if the user explicitly refers to the previous user message, copy that reference verbatim
        from this request into previous_reference and supply the complete previous text. Ask if unclear.
        """
        inputs = authorized_input(script_text, previous_reference)
        call_id = runtime.tool_call_id
        key = sha256(json.dumps([turn.turn_id, call_id]).encode()).hexdigest()
        async with turn.sessions.begin() as db:
            session = await turn.require_active(db)
            replay = await find_one_shot_request(
                db, operation=SCRIPT_SIMPLIFICATION, request_id=key, request_payload=inputs.model_dump(mode='json'),
                target_type='experiment_session', target_id=turn.session_id,
            )
            accepted = session.chat_execution.get('accepted_tasks', {}).get(call_id)
            if replay or accepted:
                # 原受理与当前任务进度分开。失去原请求映射时也不能再次提交。
                if not replay or not accepted or replay.task_id != accepted['task_id']:
                    raise HTTPException(409, 'LAB_CHECKPOINT_CONFLICT')
                return {**accepted['receipt'], 'operation': operation}
            await admit_turn_tool(db, session, turn, value='effect')
            receipt = await create_one_shot_task(
                db, operation=SCRIPT_SIMPLIFICATION, request_id=key, inputs=inputs,
                target_type='experiment_session', target_id=turn.session_id, project_id=None,
                metadata={'session_id': turn.session_id, 'turn_id': turn.turn_id},
                reject_active=False, model_id=turn.models.text, title='原文精简',
            )
            messages = await append_experiment_messages(db, session_id=turn.session_id, drafts=[
                ExperimentMessageDraft(role='task', task_id=receipt.task_id, content='原文精简',
                    payload={'turn_id': turn.turn_id, 'tool_call_id': call_id, 'modality': 'analysis'}),
            ])
            await db.flush()  # 受限短事务不自动刷新，发布前须取得消息时间戳。
            await publish_analysis_task_message(db, receipt.task_id, turn.session_id, message=messages[0])
            await record_acceptance(db, session, call_id, receipt.task_id, receipt)
        return {**receipt.model_dump(mode='json'), 'operation': operation}

    return [simplify_script, submit_analysis_task]
