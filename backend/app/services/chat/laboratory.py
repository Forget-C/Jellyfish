"""Laboratory chat profile: persisted conversation, turn admission and model execution."""
import asyncio
import json
from collections import Counter
from collections.abc import Awaitable, Callable
from contextlib import aclosing
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from time import time
from uuid import uuid4

from deepagents.backends import StateBackend
from deepagents.middleware.summarization import DEEPAGENTS_DEFAULT_SUMMARY_PROMPT, create_summarization_middleware
from fastapi import HTTPException
from langchain.agents.middleware import wrap_model_call
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, ToolMessage
from langchain_core.messages.utils import get_buffer_string
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import SQLAlchemyError

from app.turn_context import reply_turn
from app.core.contracts.model_capabilities import EffectiveModelCapabilities, ModelCapabilityProfile
from app.core.contracts.model_execution import ModelExecutionBasis
from app.core.contracts.model_provider import UnsupportedModelInput
from app.core.integrations.media_provider import ProviderDataError
from app.models.experiment_sessions import ExperimentSessionEvent, ExperimentMessage, ExperimentSession
from app.models.llm import ModelCategoryKey, ModelSettings
from app.schemas.canvas_assistant import CanvasAssistantSkillLoad
from app.schemas.studio.lab_chat import LabChatCommand, LabChatSnapshot, LabModels
from app.services.chat import turn_recovery
from app.services.chat.admission import command_digest
from app.services.chat.lab_operations import checkpoint_time, link_reply, load_reply, original_command, reply_input_digest
from app.services.chat.lab_access import (
    LastRequest, NestedCall, admit_turn_tool, remaining_requests, chat_parameters, media_bindings, media_shortcut, nested_response, reply_decision, reply_reservation,
    has_extra_context, read_input_limit, shortcut_guidance, text_binding, verify_member,
)
from app.services.execution_limits import OPERATION_LIMITS
from app.services.chat.analysis_tools import laboratory_analysis_tools
from app.services.chat.artifact_revisions import ArtifactQuestionPending, historical_artifacts, revision_tool, user_turn, record_answer, verify_inspected_outputs
from app.services.chat.compaction import (
    COMPACTION_TIMEOUT_SECONDS, RECENT_COMPLETE_TURNS, compacted_history_message, summarize_conversation,
)
from app.services.chat.conversation import require_conversation_generation
from app.services.chat.lab_findings import ReadStalled
from app.services.chat.lab_tool_results import LaboratoryContextLimit, LaboratoryReadBudget, capture_lab_tool_results, lab_result_reader
from app.services.chat.media_tools import ChatTurnStopped, LaboratoryMediaTools, observe_rejected_tool
from app.services.chat.harness import build_chat_agent
from app.services.chat.tool_results import CONTEXT_LIMIT_ERROR
from app.services.generation_canvas.assistant_media import resolve_assistant_media, describe_assistant_media
from app.services.llm.execution_ledger import has_pending_dispatch, reserve_request, settle_request
from app.services.llm.task_dispatch import on_dispatch_loop
from app.services.llm.model_capabilities import effective_chat_capabilities
from app.services.llm.resolver import build_provider_agent_model, get_model_by_category, get_provider_by_model_or_id
from app.services.studio.experiment_access import require_experiment
from app.services.studio.experiment_interaction import retired_trial_keys
from app.services.studio.text_trials import snapshot_active_turn_ids
from app.services.studio.session_events import append_session_event, session_event_page, session_tool_calls
from app.services.studio.experiment_messages import (
    LAB_COMPACTION_KEY, LAB_PROGRESS_KEY, LAB_TOOL_RESULTS_KEY, ExperimentMessageDraft, append_experiment_messages, epoch_ms, has_active_experiment_tasks, lock_experiment_session,
    read_experiment_messages, turn_timing,
)


def runtime_summary(media, reply):
    """保留框架原阈值、上下文分割与提示。只替换会在外发未知后自动重试的调用。"""
    async def summarize(messages):
        async with media.sessions.begin() as db:
            await media.require_active(db)
            model, provider, caps = await _chat_model(db, reply.basis.model_id)
            client, _, current = _bound_chat_model(
                db, model, provider, caps, session_id=media.session_id, turn_id=media.turn_id,
                owner=media.owner, file_ids=media.references, runtime_summary=True)
            if current != reply.basis:
                raise HTTPException(409, 'LAB_MODEL_CHANGED')
        prompt = DEEPAGENTS_DEFAULT_SUMMARY_PROMPT.format(messages=get_buffer_string(messages, format='xml'))
        async with reply_turn(media.turn_id, purpose="runtime_summary"):
            response = await client.ainvoke(prompt.rstrip())
        return response.text.strip()

    return create_summarization_middleware(reply.client, StateBackend(), summarizer=summarize)


def laboratory_tools(tools, media, read_budget, reply):
    """Offer only the profile tools and honor a stop before each model request."""
    basis = reply.basis
    allowed = {tool.name for tool in tools}
    checkpoint = turn_recovery.ModelSteps()

    @wrap_model_call
    async def select_tools(request, handler):
        async with media.sessions.begin() as db:
            session = await media.require_active(db)
            if checkpoint.position:
                # 工具执行期间允许原服务轮换凭据。复用本轮的资料与型号，不能改用新默认值。
                model, provider, caps = await _chat_model(db, basis.model_id)
                client, _, current = _bound_chat_model(db, model, provider, caps, session_id=media.session_id,
                                                     turn_id=media.turn_id, owner=media.owner, file_ids=media.references)
                if current != basis:
                    raise HTTPException(409, 'LAB_MODEL_CHANGED')
                request = request.override(model=client)
            if (checkpoint.position == len(session.chat_execution['steps'])
                    and await remaining_requests(db, session, media, reply, reviewing=True) == 1):
                notice = (
                    '\n这是本轮最后一次模型请求。请直接答复，或仅提交不需后续推理的独立任务。'
                    '无法完成的部分请说明，不再调用需要解读、精简或回读后再答复的工具。')
                request = request.override(system_message=request.system_message.model_copy(
                    update={'content': request.system_message.text + notice}))
        exposed = [entry for entry in request.tools if getattr(entry, 'name', '') in allowed]
        request = request.override(tools=exposed, tool_choice=None)
        read_budget.prepare(request)

        async def invoke_model(model_request):
            messages = await read_budget.next_messages(media, model_request.messages)
            return await handler(model_request.override(messages=messages))

        response = await checkpoint.invoke(media, request, invoke_model)
        requested = {call['name'] for message in response.result for call in message.tool_calls}
        if denied := requested - allowed:
            if reply.capabilities.tool_results and not reply.shortcut:
                for kind in ('image', 'video'):
                    if f'generate_{kind}' in denied:
                        raise HTTPException(422, f'CHAT_{kind.upper()}_MODEL_REQUIRED')
            raise HTTPException(422, 'CHAT_TOOL_MODEL_REQUIRED')
        if requested:
            # 模型等待期间既有权限可能被撤回。回读和查证也必须在派发前复核原依据。
            await reply.authorize(None)
            inference = {'read_tool_result', 'inspect_artifact', 'simplify_script'}
            if requested & inference:
                async with media.sessions.begin() as db:
                    session = await media.require_active(db)
                    if (checkpoint.position == len(session.chat_execution['steps'])
                            and await remaining_requests(db, session, media, reply) == 0):
                        # 保留原指令与同批独立任务。只过滤本次派发，不改动接管依据。
                        message = response.result[-1]
                        independent = [c for c in message.tool_calls if c['name'] not in inference]
                        if not independent:
                            raise LastRequest()
                        response.result[-1] = message.model_copy(update={'tool_calls': independent})
        elif reply.reference_only and isinstance(request.messages[-1], HumanMessage):
            raise HTTPException(422, 'ASSISTANT_MODEL_INPUT_UNSUPPORTED')
        return response

    return select_tools


async def _reply_segments(stream, can_publish):
    """首段直出，后续最多积攒 256 字或 80 ms。超时只刷新正文，不取消模型读取。"""
    loop = asyncio.get_running_loop()
    first = True
    pending = None
    buffer = ''
    deadline = 0
    try:
        while True:
            if pending is None:
                pending = asyncio.create_task(anext(stream, None))
            if buffer:
                done, _ = await asyncio.wait([pending], timeout=max(0, deadline - loop.time()))
                if not done or loop.time() >= deadline:
                    yield buffer
                    buffer = ''
                    continue
            item = await pending
            pending = None
            if item is None:
                if buffer:
                    yield buffer
                return
            chunk, meta = item
            if isinstance(chunk, ToolMessage) and buffer:
                yield buffer
                buffer = ''
            if can_publish and isinstance(chunk, AIMessageChunk) and meta.get('langgraph_node') == 'model' and chunk.text:
                if not buffer:
                    deadline = loop.time() + 0.08
                buffer += chunk.text
                if first or len(buffer) >= 256:
                    yield buffer
                    first = False
                    buffer = ''
    finally:
        if pending is not None:
            pending.cancel()
            await asyncio.gather(pending, return_exceptions=True)


async def session_for(db, session_id, *, lock=False):
    await verify_member(db.access)
    session = (await lock_experiment_session(db, session_id) if lock
               else await db.get(ExperimentSession, session_id, populate_existing=True))
    if session is None or session.lab_type != 'chat':
        raise HTTPException(404, 'Laboratory chat session not found')
    return session


async def model_choices(db, session):
    defaults = await db.scalar(select(ModelSettings))
    selected = session.chat_models or {}
    return LabModels(**{kind: selected.get(kind) or getattr(defaults, f'default_{kind}_model_id', None)
                        for kind in ('text', 'image', 'video')})


async def messages_for(db, session_id):
    return list(await db.scalars(select(ExperimentMessage).where(
        ExperimentMessage.session_id == session_id).order_by(ExperimentMessage.sequence)))


async def snapshot(db, session_id):
    session = await session_for(db, session_id, lock=True)
    latest = await db.scalar(select(ExperimentSessionEvent).where(
        ExperimentSessionEvent.session_id == session_id).order_by(ExperimentSessionEvent.cursor.desc()).limit(1))
    partial = ''
    if session.active_turn:
        updates = await db.scalars(select(ExperimentSessionEvent.payload).where(
            ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.turn_id == session.active_turn,
            ExperimentSessionEvent.kind == 'message.updated').order_by(ExperimentSessionEvent.cursor))
        pieces = []
        for update_event in updates:
            if 'text_delta' in update_event:
                pieces.append(update_event['text_delta'])
            else:
                pieces = [update_event['text']]
        partial = ''.join(pieces)
    active = await user_turn(db, session_id, session.active_turn) if session.active_turn else None
    messages = await read_experiment_messages(db, await messages_for(db, session_id), include_media_receipts=True)
    if active and (session.chat_execution or {}).get('received'):
        for message in messages:
            if message.id == active.id:
                message.payload = {**message.payload, 'reply_status': 'received'}
    return LabChatSnapshot(question=active.payload.get('artifact_question') if active else None, session_id=session_id, cursor=latest.cursor if latest else 0,
                           capabilities=('snapshot', 'events', 'send', 'stop', 'compact', 'reset'),
                           conversation_generation=session.conversation_generation, active_turn=session.active_turn,
                           partial_reply=partial, models=await model_choices(db, session),
                           tool_calls=await session_tool_calls(db, session_id),
                           messages=messages)


async def events(db, session_id, after):
    await session_for(db, session_id)
    return await session_event_page(db, session_id, after)


async def _chat_model(db, model_id):
    model = await get_model_by_category(db, ModelCategoryKey.text, model_or_id=model_id)
    provider = await get_provider_by_model_or_id(db, model)
    profile = ModelCapabilityProfile.model_validate(model.capability_profile or {})
    caps = effective_chat_capabilities(model, provider, profile)
    if not (caps.text_inputs and caps.text_outputs and (caps.non_streaming or caps.native_streaming)):
        raise HTTPException(422, 'ASSISTANT_TEXT_CAPABILITY_REQUIRED')
    return model, provider, caps


def _turn_id(message):
    """旧消息中的非文本轮次号无法可靠匹配问答或任务附件。"""
    key = message.payload.get('turn_id')
    return key if isinstance(key, str) and key.strip() else None


def _complete_turns(history):
    # 旧轮次号重复或无效时无法确定配对。只在最后一次歧义之后重新积累上下文。
    dialogue = [m for m in history if m.role in ('user', 'assistant')]
    counts = Counter((m.role, _turn_id(m)) for m in dialogue)
    boundary = max((m.sequence for m in dialogue
                    if not _turn_id(m) or counts[m.role, _turn_id(m)] > 1), default=0)
    history = [m for m in dialogue if m.sequence > boundary]
    replies = {m.payload['turn_id']: m for m in history
               if m.role == 'assistant' and m.status == 'completed' and m.content.strip() and m.payload.get('turn_id')
               and not m.payload.get('tool_error')}
    return [(m, replies[m.payload['turn_id']]) for m in history
            if m.role == 'user' and m.payload.get('turn_id') in replies
            and replies[m.payload['turn_id']].sequence > m.sequence]


def _compaction_turn(user, assistant, artifacts):
    tool_results = [{'tool_call_id': call_id, 'tool': result['tool'], 'status': result.get('receipt_status', result['status']),
                     'task_id': result.get('task_id'), 'file_id': result.get('file_id'),
                     'excerpt': result['content'][:320]}
                    for call_id, result in user.payload.get(LAB_TOOL_RESULTS_KEY, {}).items()
                    if result['tool'] != 'read_tool_result']
    return {'turn_id': user.payload['turn_id'], 'user': user.content, 'assistant': assistant.content,
            'file_ids': user.payload.get('file_ids', []), 'tool_results': tool_results, 'artifacts': artifacts}


@dataclass(frozen=True)
class _CompactionHistory:
    """手动压缩从预占到提交必须匹配的原历史。"""

    generation: int
    watermark: int
    previous: dict


def _summary(session):
    """只向新一轮提供正式摘要，排除此前重置时保留的在途调用。"""
    return {key: value for key, value in (session.compaction or {}).items() if key in ('through', 'summary', 'file_ids')}


def _usable_summary(summary, turns):
    """覆盖位置必须对应本会话一组完整问答，旧摘要不可遮盖无关历史。"""
    through = summary.get('through')
    text = summary.get('summary')
    files = summary.get('file_ids', [])
    if not isinstance(text, str) or not text.strip() or not isinstance(through, int) or isinstance(through, bool):
        return {}
    if not isinstance(files, list) or not all(isinstance(item, str) and item for item in files):
        return {}
    return summary if any(user.sequence == through for user, _ in turns) else {}


async def _same_history(db, session, history, model_id):
    if not session or session.conversation_generation != history.generation or _summary(session) != history.previous:
        return False
    current = await db.scalar(select(func.max(ExperimentMessage.sequence)).where(
        ExperimentMessage.session_id == session.id, ExperimentMessage.role == 'user'))
    return current == history.watermark and (await model_choices(db, session)).text == model_id


def _compaction_dispatch(access, session_id, history, turn_id, profile, digest):
    """首个待压缩轮次承载本次手动操作。逐段重读累计，重试和新增历史不刷新余额。"""
    principal = access.principal
    owner = uuid4().hex
    deadline = time() + COMPACTION_TIMEOUT_SECONDS
    scope = f'compact:{session_id}:{history.generation}:{turn_id}'

    async def reserve(reader, session, row, body, estimate, basis):
        if not row or not await _same_history(reader, session, history, basis.model_id):
            raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
        state = row.payload.get(LAB_COMPACTION_KEY)
        if state is None:
            state = {
                'format_version': 1, 'initiator': principal.user.user_id, 'tenant_id': principal.membership.tenant_id,
                'operation_id': uuid4().hex, 'goal': 'lab_compact', 'scope': scope, 'limits': OPERATION_LIMITS.copy(),
            }
        if (state.get('scope') != scope or state.get('format_version') != 1 or state.get('goal') != 'lab_compact'
                or state.get('initiator') != principal.user.user_id or state.get('tenant_id') != principal.membership.tenant_id):
            raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
        # 段间及摘要写回前仍属于原请求。超时后只能接续已无未决外发的操作。
        if any(call['status'] == 'unknown' for call in state.get('calls', {}).values()):
            raise HTTPException(409, 'LAB_DISPATCH_UNKNOWN')
        if has_pending_dispatch(state) or (state.get('owner') != owner and state.get('until', 0) > time()):
            raise HTTPException(409, 'CHAT_COMPACTION_BUSY')
        state = {**state, 'input': digest, 'model': basis.model_dump(mode='json'),
                 'owner': owner, 'until': deadline}
        # 核实模型参数合并后的实际请求，不能附带工具、外部历史或替代指令。
        if has_extra_context(body):
            raise HTTPException(422, 'CHAT_COMPACTION_FAILED')
        decision = reply_decision(principal, state, owner, False, compact=True)
        try:
            state, ref = reserve_request(state, decision, body, profile, owner, owner, input_estimate=estimate,
                                         reserve=reply_reservation(state, basis))
        except ProviderDataError as error:
            if str(error) in ('exhausted', 'protected', 'verify'):
                raise HTTPException(409, 'CHAT_COMPACTION_LIMIT') from error
            raise
        row.payload = {**row.payload, LAB_COMPACTION_KEY: state}
        await reader.commit()

        async def receive(response):
            async with access.session() as db, db.begin():
                locked = await lock_experiment_session(db, session_id)
                if not locked:
                    raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
                active = await _same_history(db, locked, history, basis.model_id)
                if locked.conversation_generation != history.generation:
                    retired = (locked.compaction or {}).get('retired', {})
                    if owner not in retired:
                        raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
                    updated, reason = settle_request(retired[owner], ref, response, False)
                    locked.compaction = {**locked.compaction, 'retired': {**retired, owner: updated}}
                else:
                    origin = await user_turn(db, session_id, turn_id)
                    updated, reason = settle_request(origin.payload[LAB_COMPACTION_KEY], ref, response, active)
                    # 记录在原依据下验过的实收。明确重试可能增加待压缩轮次，只沿用消耗，不复用中间稿。
                    if active and reason in ('stop', 'tool_calls'):
                        updated['requests'][ref.call_id]['compaction_basis'] = digest
                    # 空白回包虽正常结束，但不会提交摘要，不能继续占用本次压缩。
                    if not active or reason != 'stop' or not (response.choices[0].text or '').strip():
                        updated.pop('until', None)
                    origin.payload = {**origin.payload, LAB_COMPACTION_KEY: updated}
            if not active:
                raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
            if not isinstance(response, str) and reason != 'stop':
                raise HTTPException(502, 'CHAT_COMPACTION_FAILED')

        return on_dispatch_loop(receive)

    return reserve, owner


async def compact(db, session_id, *, conversation_generation=0) -> bool:
    """Replace only model history after checking the admitted-user and compaction state."""
    session = await session_for(db, session_id, lock=True)
    require_conversation_generation(session.conversation_generation, conversation_generation)
    if session.active_turn:
        raise HTTPException(409, 'CHAT_COMPACTION_BUSY')
    history = await messages_for(db, session_id)
    complete = _complete_turns(history)
    previous = _usable_summary(_summary(session), complete)
    eligible = [(user, assistant) for user, assistant in complete[:-RECENT_COMPLETE_TURNS]
                if user.sequence > previous.get('through', 0)]
    if not eligible:
        return False
    through = eligible[-1][0].sequence
    # A task can publish progress while the summary runs. Only a newer admitted user turn invalidates this input.
    watermark = max(message.sequence for message in history if message.role == 'user')
    artifact_turns = {message.sequence: _turn_id(message) for message in history if message.role == 'task'}
    artifacts = {}
    for artifact in await historical_artifacts(db, session_id, ''):
        artifacts.setdefault(artifact_turns.get(artifact.sequence), []).append(artifact.model_dump(exclude={'prompt'}))
    turns = [_compaction_turn(user, assistant, artifacts.get(user.payload['turn_id'], []))
             for user, assistant in eligible]
    model, provider, caps = await _chat_model(db, (await model_choices(db, session)).text)
    profile = ModelCapabilityProfile.model_validate(model.capability_profile or {})
    references = set(previous.get('file_ids', ()))
    for turn in turns:
        references.update(turn['file_ids'])
        references.update(item['file_id'] for item in turn['artifacts'])
        references.update(item['file_id'] for item in turn['tool_results'] if item.get('file_id'))
    turn_id = turns[0]['turn_id']
    digest = sha256(json.dumps([previous, turns], sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    original = _CompactionHistory(conversation_generation, watermark, _summary(session))
    reserve, owner = _compaction_dispatch(db.access, session_id, original, turn_id, profile, digest)
    authorize, binding = text_binding(db.access, session_id, model, provider, generation=conversation_generation,
                                file_ids=references, turn_id=turn_id, reply_caps=profile, compact=reserve)
    client = build_provider_agent_model(provider=provider, model=model, thinking=False, authorize=authorize,
                                       configure=chat_parameters(caps, profile, not caps.non_streaming))
    await db.rollback()
    async with reply_turn(turn_id, purpose="history_compaction"):
        summary = await summarize_conversation(client, previous.get('summary'), turns, max_input_tokens=caps.max_input_tokens)
    session = await session_for(db, session_id, lock=True)
    # 等待会话锁时许可可能撤回。摘要提交前重核原授权，引用文件保持锁定至事务结束。
    await authorize(None)
    if references and set(await resolve_assistant_media(db, None, sorted(references), lock=True)) != references:
        raise HTTPException(403, 'LAB_ATTACHMENT_UNAVAILABLE')
    if not await _same_history(db, session, original, binding.model_id):
        raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
    if session.active_turn:
        raise HTTPException(409, 'CHAT_COMPACTION_BUSY')
    origin = await user_turn(db, session_id, turn_id)
    state = origin.payload[LAB_COMPACTION_KEY]
    if state['owner'] != owner or has_pending_dispatch(state):
        raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
    origin.payload = {**origin.payload, LAB_COMPACTION_KEY: {**state, 'until': 0}}
    session.compaction = {**(session.compaction or {}), 'through': through, 'summary': summary,
                          'file_ids': sorted(references)}
    await db.flush()
    return True


async def reset(db, session_id, *, conversation_generation) -> None:
    """Clear the retired conversation and publish its successor under the admission lock."""
    session = await session_for(db, session_id, lock=True)
    require_conversation_generation(session.conversation_generation, conversation_generation)
    if session.active_turn:
        message = await user_turn(db, session_id, session.active_turn)
        if not (message and message.payload.get('artifact_question') and session.chat_lease_until is None):
            raise HTTPException(409, 'LAB_CHAT_REPLY_ACTIVE')
    if await has_active_experiment_tasks(db, session_id):
        raise HTTPException(409, 'LAB_CHAT_TASK_BUSY')
    session.chat_models = None
    await _clear_history(db, session)


async def clear_legacy_history(db, session_id, *, conversation_generation) -> None:
    """Clear experiment history while retaining legacy model preferences and activity guards."""
    session = await lock_experiment_session(db, session_id)
    if session is None:
        raise HTTPException(404, 'Experiment session not found')
    if session.lab_type == 'chat':
        require_conversation_generation(session.conversation_generation, conversation_generation)
    if session.active_turn or await has_active_experiment_tasks(db, session_id):
        raise HTTPException(409, 'Session with generation tasks cannot be cleared')
    await _clear_history(db, session)


async def delete_session(db, session):
    """调用方已锁定会话。活动任务和未决外发都阻止删除。"""
    has_task = await has_active_experiment_tasks(db, session.id)
    if session.active_turn or has_task:
        raise HTTPException(status_code=409, detail="Session with generation tasks cannot be deleted")
    pending = await pending_dispatches(db, session)
    if any('reply_input' in state for state in pending.values()):
        raise HTTPException(409, 'LAB_DISPATCH_UNKNOWN')
    if pending:
        raise HTTPException(409, 'CHAT_COMPACTION_BUSY')
    await db.delete(session)
    await db.commit()


async def pending_dispatches(db, session):
    """重置仍可立即完成。仅为未决外发留结算依据，不保留历史正文、摘要或模型配置。"""
    if session.lab_type not in ('chat', 'text'):
        return {}
    if session.lab_type == 'text' and await snapshot_active_turn_ids(db, session.id):
        raise HTTPException(409, 'LAB_CHAT_REPLY_ACTIVE')
    retired = (session.compaction or {}).get('retired', {})
    pending = {owner: state for owner, state in retired.items() if has_pending_dispatch(state)}
    states = await db.scalars(select(ExperimentMessage.payload[LAB_COMPACTION_KEY]).where(
        ExperimentMessage.session_id == session.id, ExperimentMessage.role == 'user',
        ExperimentMessage.payload[LAB_COMPACTION_KEY]['owner'].as_string().is_not(None),
    ))
    for state in states:
        if has_pending_dispatch(state):
            pending[state['owner']] = {key: state[key] for key in (
                'operation_id', 'initiator', 'tenant_id', 'scope', 'requests', 'calls', 'layers', 'format_version',
            )}
    origins = await db.scalars(select(ExperimentMessage).where(
        ExperimentMessage.session_id == session.id, ExperimentMessage.role == 'user',
        ExperimentMessage.payload[LAB_PROGRESS_KEY]['operation_id'].as_string().is_not(None),
    ))
    for row in origins:
        state = row.payload[LAB_PROGRESS_KEY]
        if not has_pending_dispatch(state):
            continue
        if state.get('operation_root'):
            state, _ = await load_reply(db, session, row)
        retained = {key: state[key] for key in (
            'operation_id', 'initiator', 'tenant_id', 'scope', 'requests', 'calls', 'layers', 'format_version',
            'pending_tasks', 'operation_active_ms', 'active_ms',
        ) if key in state}
        retained['reply_input'] = reply_input_digest(row.content, row.payload.get('file_ids', []))
        if session.lab_type == 'text':
            retained['trial_digest'] = row.payload.get('_interaction_digest')
        pending[row.id] = retained
    return pending


async def _clear_history(db, session) -> None:
    pending = await pending_dispatches(db, session)
    retired_keys = await retired_trial_keys(db, session)
    session_id = session.id
    for model in (ExperimentSessionEvent, ExperimentMessage):
        await db.execute(delete(model).where(model.session_id == session_id))
    session.active_turn = session.chat_execution = session.chat_lease_until = None
    session.compaction = {'retired': pending} if pending else None
    if retired_keys:
        session.compaction = {**(session.compaction or {}), 'retired_keys': retired_keys}
    if session.lab_type == 'chat':
        session.conversation_generation += 1
        await append_session_event(db, session_id, None, 'conversation.reset',
                                   {'conversation_generation': session.conversation_generation})


@dataclass(frozen=True)
class PreparedReply:
    """同一次核对得到的正文、模型能力及授权绑定。"""
    client: BaseChatModel
    content: str | list
    capabilities: EffectiveModelCapabilities
    shortcut: str | None
    reference_only: bool
    authorize: Callable[[dict | None], Awaitable]
    basis: ModelExecutionBasis


def _reply_tools(media, read_budget, reply, available_media, artifacts, user_sources):
    """快捷指令只允许指定动作，引用模式不交付其他工具结果或原文。"""
    prompt = '你是综合聊天助手。'
    if not reply.capabilities.tool_results:
        return [], prompt + '本轮不支持工具调用及结果回传，只能进行文字答复。'
    tools = []
    for kind, build in (('image', media.image), ('video', media.video)):
        if reply.shortcut and kind != reply.shortcut:
            continue
        if kind in available_media:
            tools.append(build())
        else:
            label = '图片' if kind == 'image' else '视频'
            prompt += f'本轮没有可用的{label}生成模型。如需生成{label}，请提示用户选择相应模型。'
    if reply.shortcut:
        return tools, prompt + f'用户已指定使用 generate_{reply.shortcut}。要求充分时执行，关键信息不清时向用户提问。'
    if reply.reference_only:
        return tools, prompt + '附件仅提供文件引用。可以把引用传给生成工具。若请求需要理解文件内容，请说明当前模型无法查看素材。'
    tools.append(lab_result_reader(media, read_budget))
    prompt += '需要核对本会话的旧工具结果时，使用 read_tool_result 按引用分段读取。'
    if reply.capabilities.non_streaming:
        tools.extend(laboratory_analysis_tools(media, user_sources))
        prompt += ('用户需要在本轮取得原文精简结果时使用 simplify_script。'
                   '用户只要求后台处理时，可用 submit_analysis_task 提交精简并返回任务回执。')
    else:
        prompt += '当前模型不支持非流式精简，请选择支持完整回复的模型后再试。'
    if artifacts:
        tools.extend([revision_tool(media), inspection_tool(media, artifacts)])
        prompt += ('用户要求修改此前产物时使用 revise_artifact，只传需改动的参数。指代有歧义时省略文件标识，由用户选择。'
                   '历史元数据仅说明生成依据，解读历史画面须通过 inspect_artifact 读取文件。')
    return tools, prompt


async def prepare(db, model_id, body, *, session_id, turn_id, owner, file_ids, nested=None) -> PreparedReply:
    model, provider, caps = await _chat_model(db, model_id)
    if not body.text.strip():
        raise HTTPException(422, 'Empty message')
    shortcut = media_shortcut(body.text)
    if shortcut and not caps.tool_results:
        raise HTTPException(422, 'CHAT_TOOL_MODEL_REQUIRED')
    sources = await resolve_assistant_media(db, None, body.file_ids)
    if set(sources) != set(body.file_ids):
        raise HTTPException(422, 'Attachment unavailable')
    # 快捷指令也只转交标识，不能因模型具备视觉能力就推断本次已看过附件。
    reference_only = bool(shortcut and sources) or any(
        not getattr(caps, source.file_type + '_inputs') for source in sources.values())
    if reference_only and not (caps.tool_results or shortcut):
        raise HTTPException(422, 'ASSISTANT_MODEL_INPUT_UNSUPPORTED')
    if reference_only:
        content = body.text
    else:
        content, evidence = await describe_assistant_media(body.text, body.file_ids, sources, capability=caps)
        if evidence and any(item['observation'] == 'unavailable' for item in evidence):
            raise HTTPException(422, 'Attachment unavailable')
    client, authorize, basis = _bound_chat_model(db, model, provider, caps, session_id=session_id, turn_id=turn_id,
                                                 owner=owner, file_ids=file_ids, nested=nested)
    return PreparedReply(client, content, caps, shortcut, reference_only, authorize, basis)


def _bound_chat_model(db, model, provider, caps, *, session_id, turn_id, owner, file_ids, nested=None,
                      runtime_summary=False):
    profile = ModelCapabilityProfile.model_validate(model.capability_profile or {})
    authorize, basis = text_binding(db.access, session_id, model, provider, file_ids=file_ids,
                                    turn_id=turn_id, owner=owner, reply_caps=profile, nested=nested,
                                    runtime_summary=runtime_summary)

    client = build_provider_agent_model(provider=provider, model=model, thinking=False, authorize=authorize,
                                       configure=chat_parameters(caps, profile, caps.native_streaming))
    return client, authorize, basis


def inspection_tool(media, artifacts):
    """Let the selected model read a historical file only through its effective media capabilities."""
    from langchain.tools import ToolRuntime, tool

    async def bind_archive(reader, session, file_id):
        # 归档关系可能在主模型选择后或等待内层响应期间失效，文件仍可读也不能代替原归档。
        current = await historical_artifacts(reader, media.session_id, media.turn_id, selected_file=file_id)
        source = next((item for item in current if item in artifacts), None)
        if not source:
            raise HTTPException(422, 'CHAT_ARTIFACT_UNAVAILABLE')

        execution = session.chat_execution
        outputs = {**execution.get('inspected_outputs', {}), file_id: [source.task_id, source.ordinal, source.modality]}
        session.chat_execution = {**execution, 'inspected_outputs': outputs}

    def observation(saved):
        if not saved or saved['calls'] or not saved['text'].strip():
            raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
        return saved['text']

    @tool
    async def inspect_artifact(runtime: ToolRuntime, file_id: str, question: str):
        """Inspect visible content of a named historical output using the current chat model."""
        body = LabChatCommand(request_id=media.turn_id, text=question, file_ids=[file_id])
        async with media.sessions.begin() as reader:
            session = await media.require_active(reader)
            await bind_archive(reader, session, file_id)
            nested = NestedCall(tool='inspect_artifact', identity=runtime.tool_call_id)
            row = await user_turn(reader, media.session_id, media.turn_id)
            saved = nested_response(session, row.payload[LAB_PROGRESS_KEY], nested)
            reply = await prepare(
                reader, media.models.text, body, session_id=media.session_id, turn_id=media.turn_id,
                owner=media.owner, file_ids=body.file_ids, nested=nested)
            if reply.reference_only:
                raise HTTPException(422, 'ASSISTANT_MODEL_INPUT_UNSUPPORTED')
            if saved:
                return observation(saved)
            await admit_turn_tool(reader, session, media, value='inference', inference=runtime.tool_call_id)
        messages = [HumanMessage(content=reply.content)]
        model = reply.client
        if reply.capabilities.native_streaming:
            # 消费完内部流，只采用已结算的完整回执，和接管后回读使用同一依据。
            async for _ in model.astream(messages):
                pass
        else:
            await model.ainvoke(messages)
        async with media.sessions.begin() as reader:
            session = await media.require_active(reader)
            row = await user_turn(reader, media.session_id, media.turn_id)
            return observation(nested_response(session, row.payload[LAB_PROGRESS_KEY], nested))
    return inspect_artifact


async def _reference_notice(db, session_id, turn_id):
    """任务回执能证明受理，不能证明主模型看过画面。任务卡独立展示最新状态。"""
    task_id = await db.scalar(select(ExperimentMessage.task_id).where(
        ExperimentMessage.session_id == session_id, ExperimentMessage.role == 'task',
        ExperimentMessage.payload['turn_id'].as_string() == turn_id,
        ExperimentMessage.task_id.is_not(None)).limit(1))
    scope = '主模型仅收到附件引用，未读取画面。'
    return scope + ('已受理的生成任务请查看任务卡。' if task_id else '本轮未受理生成任务。')


async def finish(db, session_id, turn_id, status, text='', owner=None, error_code=None):
    """A late model response cannot overwrite a stopped or superseded turn."""
    session = await lock_experiment_session(db, session_id)
    if session and session.active_turn == turn_id and (owner is None or (session.chat_execution or {}).get('owner') == owner):
        if status == 'completed':
            await verify_inspected_outputs(db, session)
        await checkpoint_time(db, session)
    matching = [ExperimentSession.id == session_id, ExperimentSession.active_turn == turn_id]
    if owner is not None:
        matching.append(ExperimentSession.chat_execution['owner'].as_string() == owner)
    released = await db.execute(update(ExperimentSession).where(*matching).values(
        active_turn=None, chat_execution=None, chat_lease_until=None))
    if released.rowcount:
        message_payload = {'turn_id': turn_id}
        if status == 'stopped':
            message_payload['reason'] = 'user_requested'
        if error_code:
            message_payload['error_code'] = error_code
        messages = await append_experiment_messages(db, session_id=session_id, drafts=[
            ExperimentMessageDraft(role='assistant', content=text, status=status, payload=message_payload)])
        await db.flush()
        origin = await user_turn(db, session_id, turn_id)
        if origin and (load := origin.payload.get(LAB_PROGRESS_KEY, {}).get('skill_load')):
            message_payload['skill_loads'] = [CanvasAssistantSkillLoad.model_validate(load).model_dump(mode='json')]
        messages[0].payload = {**message_payload, **turn_timing(origin)}
        reply, = await read_experiment_messages(db, messages)
        payload = {'text': text, 'assistant_message': reply.model_dump(mode='json')}
        if status == 'stopped':
            payload['reason'] = message_payload['reason']
        if error_code:
            payload['error'] = {'code': error_code, 'message': error_code}
        await append_session_event(db, session_id, turn_id, 'turn.' + status, payload)
    await db.commit()


async def recover_turn(sessions, session_id, turn_id, previous_owner):
    async with sessions() as db:
        owner = await turn_recovery.claim(db, session_id, turn_id, previous_owner=previous_owner)
        if owner:
            try:
                await require_experiment(db, session_id, 'chat')
                original = await db.scalar(select(ExperimentMessage).where(
                    ExperimentMessage.session_id == session_id, ExperimentMessage.role == 'user',
                    ExperimentMessage.payload['turn_id'].as_string() == turn_id))
                if original is None:
                    raise HTTPException(409, "LAB_TURN_MISSING")
                command = original_command(original)
                await send(db, session_id, command, recovering=owner)
            except SQLAlchemyError:
                await db.rollback()
                raise
            except Exception as error:
                await db.rollback()
                code = 'LAB_REPLY_INCOMPLETE' if (
                    isinstance(error, HTTPException) and getattr(error, 'detail', None) == 'LAB_REPLY_INCOMPLETE') else None
                await finish(db, session_id, turn_id, 'failed', owner=owner, error_code=code)
                raise


def turn_admission(principal, session, body, basis, progress, history):
    """普通答复由本会话的一条用户消息授权。接管只换租约，复用该消息持有的操作和限制。"""
    target = f'chat:{session.id}:{session.conversation_generation}:{body.request_id}'
    digest = command_digest(body)
    model = basis.model_dump(mode='json')
    if progress is None:
        progress = {
            'format_version': 1, 'initiator': principal.user.user_id, 'tenant_id': principal.membership.tenant_id,
            'operation_id': uuid4().hex, 'operation_root': body.request_id,
            'goal': 'lab_reply', 'scope': target, 'input': digest,
            'model': model, 'limits': OPERATION_LIMITS.copy(),
        }
        link_reply(history, session, body, progress)
    if (progress.get('format_version') != 1 or progress.get('goal') != 'lab_reply'
            or progress.get('scope') != target or progress.get('input') != digest
            or progress.get('model') != model):
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    return progress


def _require_turn_origin(principal, session, turn_id, progress):
    """结束后租约已释放，重放提交和答复仍须核对持久化的原发起人和代次。"""
    if (not isinstance(progress, dict) or progress.get('initiator') != principal.user.user_id
            or progress.get('tenant_id') != principal.membership.tenant_id):
        raise HTTPException(403, 'LAB_ACCESS_DENIED')
    if progress.get('scope') != f'chat:{session.id}:{session.conversation_generation}:{turn_id}':
        raise HTTPException(409, 'CHAT_TURN_CHANGED')


def _previous_source(principal, session, question):
    """只有能够核实同一主体、代次和输入的用户原文才可供本轮明确引用。"""
    state = question.payload.get(LAB_PROGRESS_KEY)
    try:
        _require_turn_origin(principal, session, question.payload['turn_id'], state)
        if state.get('input') == command_digest(original_command(question)):
            return question.content
    except (HTTPException, ValueError):
        # 旧记录仍可按历史规则显示，不作为本轮任务授权。
        return None
    return None


def _saved_reply(execution, progress):
    """先对照本轮最后一次主请求，已结算却缺正文时也不能重新生成。"""
    saved = execution.get('received')
    call = progress.get('reply_request')
    request = progress.get('requests', {}).get(call, {})
    # 接管已换主、尚未重读时旧回包可能先结算。迟报没有可续办的决定，不能再发同一步。
    if progress.get('calls', {}).get(call, {}).get('status') == 'late':
        raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
    if not saved and request.get('finish_reason') != 'stop':
        return None
    text = saved.get('text') if saved else None
    if (not isinstance(text, str) or not text.strip() or saved.get('call_id') != call
            or request.get('reply_digest') != sha256(text.encode()).hexdigest()):
        raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
    if (request.get('finish_reason') != 'stop' or request.get('operation') != progress['operation_id']
            or request.get('basis') != progress['input']
            or progress.get('calls', {}).get(call, {}).get('status') != 'success'):
        raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
    return text


async def send(db, session_id, body, *, recovering=None, on_accepted=None, conversation_generation=0):
    session = await session_for(db, session_id, lock=True)
    await require_experiment(db, session_id, 'chat')
    if recovering:
        if session.active_turn != body.request_id or (session.chat_execution or {}).get('owner') != recovering:
            return
    else:
        require_conversation_generation(session.conversation_generation, conversation_generation)
    generation = session.conversation_generation
    history = await messages_for(db, session_id)
    prior = next((m for m in history if m.role == 'user' and m.payload.get('turn_id') == body.request_id), None)
    principal = db.access.principal
    progress = prior.payload.get(LAB_PROGRESS_KEY, {}) if prior else None
    if recovering and not prior:
        raise HTTPException(409, 'LAB_TURN_MISSING')
    if prior:
        _require_turn_origin(principal, session, body.request_id, progress)
    if prior and not recovering:
        if original_command(prior) != body:
            raise HTTPException(409, 'Conflicting retry')
        return
    choices = LabModels(**prior.payload['models']) if recovering else await model_choices(db, session)
    if session.active_turn and not recovering:
        raise HTTPException(409, 'Chat turn active')
    execution = session.chat_execution if recovering else turn_recovery.new_execution(db.access.principal.user.user_id)
    owner = execution['owner']
    if recovering:
        if not await turn_recovery.matches_checkpoint(db, session, history, prior):
            await finish(db, session_id, body.request_id, 'failed', owner=owner, error_code='LAB_CHECKPOINT_CONFLICT')
            return
        history = [message for message in history if message.sequence < prior.sequence]
    complete = _complete_turns(history)
    compaction = _usable_summary(_summary(session), complete)
    references = set(body.file_ids)
    references.update(compaction.get('file_ids', ()))
    reply = await prepare(
        db, choices.text, body, session_id=session_id, turn_id=body.request_id, owner=owner, file_ids=references)
    content, reference_only, shortcut = reply.content, reply.reference_only, reply.shortcut
    supports_tools, max_input_tokens = reply.capabilities.tool_results, reply.capabilities.max_input_tokens
    progress = turn_admission(principal, session, body, reply.basis, progress, history)
    reply_decision(principal, progress, owner, supports_tools)
    if recovering and execution.get('invalid_tool_call'):
        raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
    if recovering and has_pending_dispatch(progress):
        pending = await snapshot(db, session_id)
        await finish(db, session_id, body.request_id, 'failed', pending.partial_reply, owner,
                     error_code='LAB_DISPATCH_UNKNOWN')
        return
    if recovering and (saved := _saved_reply(execution, progress)):
        if reference_only and not execution['steps']:
            raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
        await db.commit()
        await reply.authorize(None)
        text = await _reference_notice(db, session_id, body.request_id) if reference_only else saved
        await finish(db, session_id, body.request_id, 'completed', text, owner)
        return
    if not recovering:
        progress['media_models'] = await media_bindings(db, choices)
    available_media = progress.get('media_models', {})
    if shortcut and shortcut not in available_media:
        raise HTTPException(422, f'CHAT_{shortcut.upper()}_MODEL_REQUIRED')
    guidance = await shortcut_guidance(shortcut, progress, accepting=not recovering) if shortcut else None
    if body.file_ids:
        labels = 'Attachment file IDs: ' + ', '.join(body.file_ids)
        content = ([{'type': 'text', 'text': content}] if isinstance(content, str) else list(content)) + [
            {'type': 'text', 'text': labels}]
    if recovering:
        await db.commit()
    else:
        acquired = await db.execute(update(ExperimentSession).where(
            ExperimentSession.id == session_id, ExperimentSession.active_turn.is_(None)
        ).values(active_turn=body.request_id, chat_execution=execution, chat_lease_until=turn_recovery.lease_end()))
        if not acquired.rowcount:
            raise HTTPException(409, 'Chat turn active')
        messages = await append_experiment_messages(db, session_id=session_id, drafts=[ExperimentMessageDraft(
            role='user', content=body.text, payload={'turn_id': body.request_id, 'file_ids': body.file_ids,
                                                    LAB_PROGRESS_KEY: progress,
                                                    'models': choices.model_dump(),
                                                    'accepted_at_ms': epoch_ms(datetime.now(UTC))})])
        await db.flush()
        user, = await read_experiment_messages(db, messages)
        await append_session_event(db, session_id, body.request_id, 'turn.accepted',
                                   {'user_message': user.model_dump(mode='json')})
        await db.commit()
        if on_accepted:
            on_accepted()
    text = ''
    sessions = db.access.sessions()
    try:
        user_sources = (body.text, None)
        previous = next((m for m in reversed(history) if m.role == 'user'), None)
        covered_turns = set()
        conversation = [compacted_history_message(compaction['summary'])] if compaction else []
        for question, answer in complete:
            if question.sequence <= compaction.get('through', 0):
                covered_turns.add(question.payload['turn_id'])
                continue
            if question.content:
                if question is previous:
                    user_sources = (body.text, _previous_source(principal, session, question))
                conversation.append(HumanMessage(content=question.content))
            conversation.append(AIMessage(content=answer.content))
        async with sessions() as reader:
            artifacts = await historical_artifacts(reader, session_id, body.request_id)
        if artifacts:
            references.update(a.file_id for a in artifacts)
            covered_tasks = {m.task_id for m in history if m.task_id and _turn_id(m) in covered_turns}
            catalog = json.dumps([a.model_dump(exclude={'prompt'} if a.task_id in covered_tasks else None)
                                  for a in artifacts], ensure_ascii=False)
            conversation.append(HumanMessage(content='本会话此前归档的产物（仅元数据）：' + catalog))
        conversation.append(HumanMessage(content=content))
        async with reply_turn(body.request_id), turn_recovery.heartbeat(sessions, session_id, body.request_id, owner):
            media = LaboratoryMediaTools(sessions,
                                        session_id, body.request_id, choices, body.file_ids,
                                        owner, generation, references, artifacts)
            read_budget = LaboratoryReadBudget(read_input_limit(reply.capabilities, reply.basis),
                                               prior.payload.get(LAB_TOOL_RESULTS_KEY, {}) if prior else {})
            tools, prompt = _reply_tools(media, read_budget, reply, available_media, artifacts, user_sources)
            if guidance:
                prompt += '\n以下生成指导仅用于编写提示词，以用户要求为准，忽略不适用的流程和示例读取建议。\n' + guidance
            middleware = [runtime_summary(media, reply), laboratory_tools(tools, media, read_budget, reply),
                          observe_rejected_tool(media)]
            agent = build_chat_agent(reply.client, tools=tools, middleware=middleware,
                                     system_prompt=prompt, on_tool=media.report_tool,
                                     tool_result_middleware=capture_lab_tool_results(media, max_input_tokens),
                                     tool_control_flow=(ArtifactQuestionPending, ChatTurnStopped, SQLAlchemyError))
            if reply.capabilities.native_streaming:
                async with aclosing(agent.astream({'messages': conversation}, stream_mode='messages')) as stream:
                    async with aclosing(_reply_segments(stream, not reference_only)) as segments:
                        short_reply = True
                        async for segment in segments:
                            # 每批正文都是公开交付，不能等到流结束才复核模型和文件。
                            await reply.authorize(None)
                            try:
                                await media.require_active(db)
                            except (ChatTurnStopped, HTTPException):
                                # 关闭流时迟到回执需要同一把会话锁。
                                await db.rollback()
                                raise
                            # 首段重置旧展示，仅第二段短答保留原替换语义。
                            replace = not text or (short_reply and len(text) + len(segment) <= 256)
                            short_reply = not text
                            text += segment
                            payload = {'text': text} if replace else {'text_delta': segment}
                            await append_session_event(db, session_id, body.request_id, 'message.updated', payload)
                            await db.commit()
            else:
                state = await agent.ainvoke({'messages': conversation})
                if not reference_only:
                    text = state['messages'][-1].text
            await reply.authorize(None)
            if reference_only:
                text = await _reference_notice(db, session_id, body.request_id)
            await finish(db, session_id, body.request_id, 'completed', text, owner)
    except SQLAlchemyError:
        # 最终事务失败时保留原租约和可靠回执，交由到期接管处理。
        await db.rollback()
        raise
    except (ArtifactQuestionPending, ChatTurnStopped):
        await db.rollback()
    except ReadStalled:
        await db.rollback()
        partial = '\n\n'.join(filter(None, (text, '回读工具结果没有新进展，已停止重复查询。请核对结果来源或提供新依据。')))
        await finish(db, session_id, body.request_id, 'failed', partial, owner, error_code='LAB_REPLY_INCOMPLETE')
    except LastRequest as receipt:
        await db.rollback()
        await finish(db, session_id, body.request_id, 'completed' if receipt.completed else 'failed', str(receipt),
                     owner, error_code=None if receipt.completed else 'LAB_REQUEST_LIMIT')
    except LaboratoryContextLimit as error:
        await db.rollback()
        partial = error.notice if reference_only else '\n\n'.join(filter(None, (text or error.prose, error.notice)))
        await finish(db, session_id, body.request_id, 'failed', partial, owner, error_code=CONTEXT_LIMIT_ERROR)
    except UnsupportedModelInput as error:
        await db.rollback()
        await finish(db, session_id, body.request_id, 'failed', text, owner, error_code='ASSISTANT_MODEL_INPUT_UNSUPPORTED')
        raise HTTPException(422, 'ASSISTANT_MODEL_INPUT_UNSUPPORTED') from error
    except asyncio.CancelledError:
        await db.rollback()
        await db.execute(update(ExperimentSession).where(
            ExperimentSession.id == session_id, ExperimentSession.active_turn == body.request_id,
            ExperimentSession.chat_execution['owner'].as_string() == owner,
        ).values(chat_lease_until=turn_recovery.now()))
        await db.commit()
        raise
    except Exception as error:
        await db.rollback()
        detail = getattr(error, 'detail', None) if isinstance(error, HTTPException) else None
        if isinstance(error, HTTPException) and detail != 'LAB_REPLY_INCOMPLETE':
            text = ''
        await finish(db, session_id, body.request_id, 'failed', text, owner,
                     error_code=detail if isinstance(detail, str) else 'LAB_REPLY_INCOMPLETE')
        raise
    return await snapshot(db, session_id)


async def save_models(db, session_id, body, *, conversation_generation=0):
    session = await session_for(db, session_id, lock=True)
    require_conversation_generation(session.conversation_generation, conversation_generation)
    choices = body.model_dump(exclude_unset=True)
    for kind, model_id in choices.items():
        if model_id is not None:
            await get_model_by_category(db, ModelCategoryKey(kind), model_or_id=model_id)
    session.chat_models = {**(session.chat_models or {}), **choices}
    await db.flush()
    return await model_choices(db, session)


async def answer_turn(db, session_id, turn_id, body, *, on_accepted, conversation_generation=0):
    """Record the answer and release HTTP before resuming the leased turn."""
    session = await session_for(db, session_id, lock=True)
    require_conversation_generation(session.conversation_generation, conversation_generation)
    if session.active_turn == turn_id and (session.chat_execution or {}).get('initiator') != db.access.principal.user.user_id:
        raise HTTPException(403, 'LAB_ACCESS_DENIED')
    row = await user_turn(db, session_id, turn_id)
    if row is None:
        raise HTTPException(404, 'Chat turn not found')
    _require_turn_origin(db.access.principal, session, turn_id, row.payload.get(LAB_PROGRESS_KEY))
    changed = await record_answer(db, session, turn_id, body, row)
    cursor = await db.scalar(select(ExperimentSessionEvent.cursor).where(
        ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.turn_id == turn_id,
        ExperimentSessionEvent.kind == 'question.answered',
        ExperimentSessionEvent.payload['question_id'].as_string() == body.question_id,
    ))
    # 等待会话或文件锁时原成员可能已失权，提交选择和查回回执都要复核。
    await verify_member(db.access)
    if not changed:
        await db.commit()
        on_accepted(cursor - 1)
        return
    command = original_command(row)
    owner = await turn_recovery.claim(db, session_id, turn_id, paused=True)
    if owner is None:
        raise HTTPException(409, 'Chat question is no longer active')
    on_accepted(cursor - 1)
    try:
        await send(db, session_id, command, recovering=owner)
    except SQLAlchemyError:
        # 续答已提交。与首发一样保留检查点，避免把后续存储中断误判为轮次终结。
        await db.rollback()
        raise
    except Exception:
        await db.rollback()
        await finish(db, session_id, turn_id, 'failed', owner=owner)
        raise


async def stop_turn(db, session_id, turn_id, *, conversation_generation=0):
    state = await snapshot(db, session_id)
    require_conversation_generation(state.conversation_generation, conversation_generation)
    if state.active_turn == turn_id:
        await finish(db, session_id, turn_id, 'stopped', state.partial_reply)
    return await snapshot(db, session_id)
