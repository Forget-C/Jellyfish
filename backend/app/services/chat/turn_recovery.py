"""A leased, durable model-step journal for the active laboratory tool loop."""
import asyncio
import json
from hashlib import sha256
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, UTC
from uuid import uuid4

from fastapi import HTTPException
from langchain.agents.middleware import ModelResponse
from langchain_core.messages import AIMessage
from sqlalchemy import select, update

from app.core.identity import InvalidMembership, MissingIdentity, UnknownUser
from app.core.tenant_access import TenantAccess
from app.models.experiment_sessions import ExperimentSession
from app.models.task import Task
from app.services.chat.lab_activity import activity_start
from app.services.chat.lab_operations import checkpoint_time
from app.services.studio.experiment_messages import LAB_PROGRESS_KEY, LAB_TOOL_RESULTS_KEY
from app.services.studio.session_events import append_session_event
from app.services.task_claim import scheduler_session


def now():
    return datetime.now(UTC).replace(tzinfo=None)


def lease_end():
    return now() + timedelta(seconds=60)


def new_execution(initiator):
    return {'initiator': initiator, 'owner': uuid4().hex, 'steps': [], 'active_since_ms': activity_start()}


async def record_acceptance(db, session, call_id, task_id, receipt=None):
    """与正式任务及消息同事务，固定受理时的输入和引用。媒体已有原受理事件。"""
    execution = session.chat_execution
    snapshot = await db.scalar(select(Task.input_snapshot).where(Task.id == task_id))
    reference = {'task_id': task_id, 'input': checkpoint_digest(snapshot)}
    if receipt:
        reference['receipt'] = receipt.model_dump(mode='json')
    tasks = {**execution.get('accepted_tasks', {}), call_id: reference}
    session.chat_execution = {**execution, 'accepted_tasks': tasks}


def checkpoint_digest(value):
    """JSON 列的字段顺序可能变化，按稳定顺序核实原决定和送达内容。"""
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _verified_steps(execution, progress):
    # 接管不能凭列表位置推定模型已下过这条指令。核实实收回包绑定的决定及次序。
    expected = {}
    for key, request in progress.get('requests', {}).items():
        if 'step_digest' not in request:
            continue
        if (request.get('finish_reason') != 'tool_calls' or progress['calls'].get(key, {}).get('status') != 'success'
                or request.get('operation') != progress['operation_id'] or request.get('basis') != progress['input']):
            return False
        expected[request.get('step_index')] = request['step_digest']
    return expected == {index: checkpoint_digest(step) for index, step in enumerate(execution['steps'])}


def result_digest(record):
    # delivered_by 是后续主请求结算时才补充的事实，不属于待送达版本。
    return checkpoint_digest({key: value for key, value in record.items() if key != 'delivered_by'})


def _verified_results(execution, original, tasks, calls):
    records = original.payload.get(LAB_TOOL_RESULTS_KEY, {})
    progress = original.payload[LAB_PROGRESS_KEY]
    if not _verified_steps(execution, progress):
        return False
    if execution.get('result_digests', {}) != {key: result_digest(record) for key, record in records.items()}:
        return False
    for key, record in records.items():
        if record['tool'] != calls.get(key) or record.get('task_id') != tasks.get(key, {}).get('task_id'):
            return False
        if (delivery := record.get('delivered_by')) and progress['calls'].get(delivery, {}).get('status') != 'success':
            return False
    return True


async def matches_checkpoint(db, session, history, original):
    """接管先检查原调用、受理引用、任务卡和正式归属。工具结果可能尚未保存。"""
    execution = session.chat_execution
    tasks = execution.get('accepted_tasks', {})
    cards = [row for row in history if row.role == 'task' and row.payload.get('turn_id') == session.active_turn]
    calls = {call['id']: call['name'] for step in execution['steps'] for call in step['tool_calls']}
    if len(cards) != len(tasks) or not _verified_results(execution, original, tasks, calls):
        return False
    if not tasks:
        return True
    rows = await db.execute(select(Task.id, Task.kind, Task.input_snapshot).where(
        Task.id.in_([card.task_id for card in cards]), Task.target_type == 'experiment_session', Task.target_id == session.id,
        Task.tenant_id == session.tenant_id, Task.initiator_user_id == execution['initiator'],
        Task.target_removed.is_(False),
    ))
    facts = {key: (kind, checkpoint_digest(snapshot)) for key, kind, snapshot in rows}
    for row in cards:
        key = row.payload.get('tool_call_id')
        modality = row.payload.get('modality')
        tool = 'submit_analysis_task' if modality == 'analysis' else row.payload.get('tool')
        kind = 'script_simplify' if modality == 'analysis' else f'{modality}_generation'
        ref = tasks.get(key, {})
        if not tool or calls.get(key) != tool or ref.get('task_id') != row.task_id:
            return False
        if facts.get(row.task_id) != (kind, ref.get('input')):
            return False
    return True


async def claim(db, session_id, turn_id, *, paused=False, previous_owner=None):
    """Acquire an abandoned execution. A paused question is claimed only by its answer."""
    session = await db.get(ExperimentSession, session_id, with_for_update=True, populate_existing=True)
    if not session or session.lab_type != 'chat' or session.active_turn != turn_id:
        return None
    if (not session.chat_execution or session.chat_execution.get('owner') != previous_owner
            or session.chat_execution.get('initiator') != db.access.principal.user.user_id):
        return None
    deadline = session.chat_lease_until
    if (deadline is None) != paused or (deadline is not None and deadline > now()):
        return None
    owner = uuid4().hex
    acquired = await db.execute(update(ExperimentSession).where(
        ExperimentSession.id == session_id, ExperimentSession.active_turn == turn_id,
        ExperimentSession.chat_lease_until == deadline,
        ExperimentSession.chat_execution['owner'].as_string() == previous_owner,
    ).values(chat_execution={**session.chat_execution, 'owner': owner, 'active_since_ms': activity_start()},
             chat_lease_until=lease_end()))
    await db.commit()
    return owner if acquired.rowcount else None


def tool_step(execution, choice):
    """和模型回执一起保存可重放的指令，同一轮的调用标识只能绑定一份参数。"""
    try:
        message = AIMessage(content=choice.text, additional_kwargs={'tool_calls': choice.tool_calls})
    except (TypeError, ValueError, KeyError, AttributeError):
        return None
    if not message.tool_calls or len(message.tool_calls) != len(choice.tool_calls):
        return None
    seen = {call['id']: call for step in execution['steps'] for call in step['tool_calls']}
    current = set()
    for call in message.tool_calls:
        identity = call.get('id')
        if not identity or identity in current or (identity in seen and seen[identity] != call):
            return None
        current.add(identity)
    return {'content': choice.text, 'tool_calls': message.tool_calls,
            'response_metadata': {'id': choice.response_id} if choice.response_id else {}}


class ModelSteps:
    """Checkpoint each actual model decision before any associated tool can run."""

    def __init__(self):
        self.position = 0

    async def invoke(self, media, request, handler):
        async with media.sessions.begin() as db:
            session = await media.require_active(db)
            steps = session.chat_execution['steps']
            if self.position < len(steps):
                saved = steps[self.position]
                self.position += 1
                return ModelResponse(result=[AIMessage(**saved)])
        response = await handler(request)
        if response.result and isinstance(response.result[-1], AIMessage) and response.result[-1].tool_calls:
            message = response.result[-1]
            async with media.sessions.begin() as db:
                session = await media.require_active(db)
                state = session.chat_execution
                if self.position < len(state['steps']):
                    if state['steps'][self.position]['tool_calls'] != message.tool_calls:
                        raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
                else:
                    session.chat_execution = {**state, 'steps': [*state['steps'], {
                        'content': message.content, 'tool_calls': message.tool_calls,
                        'response_metadata': {key: value for key, value in message.response_metadata.items()
                                              if key == 'id'},
                    }]}
            self.position += 1
        return response


@asynccontextmanager
async def heartbeat(sessions, session_id, turn_id, owner):
    """Renew across long-running model I/O, releasing promptly if the request is cancelled."""
    async def renew():
        while True:
            await asyncio.sleep(15)
            async with sessions.begin() as db:
                result = await db.execute(update(ExperimentSession).where(
                    ExperimentSession.id == session_id, ExperimentSession.active_turn == turn_id,
                    ExperimentSession.chat_execution['owner'].as_string() == owner,
                ).values(chat_lease_until=lease_end()))
                if not result.rowcount:
                    return
                await checkpoint_time(db, await db.get(ExperimentSession, session_id))

    task = asyncio.create_task(renew())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def abandoned(sessions):
    """调度仅发现到期轮次的原绑定，未能还原发起人的旧轮次不自动恢复。"""
    initiator = ExperimentSession.chat_execution['initiator'].as_string()
    owner = ExperimentSession.chat_execution['owner'].as_string()
    async with sessions() as db:
        return (await db.execute(select(
            ExperimentSession.id, ExperimentSession.active_turn, ExperimentSession.tenant_id, initiator, owner,
        ).where(
            ExperimentSession.lab_type == 'chat', owner.is_not(None),
            ExperimentSession.tenant_id.is_not(None), initiator.is_not(None),
            ExperimentSession.active_turn.is_not(None), ExperimentSession.chat_lease_until <= now(),
        ).order_by(ExperimentSession.chat_lease_until).limit(8))).all()


async def restore_access(worker, session_id, turn_id, tenant_id, initiator, previous_owner):
    """重查原绑定后才可读对话。暂不可核实时保留轮次，明确失权只终止过期执行。"""
    async with worker.sessions() as db:
        engine = db.bind
    try:
        principal = await worker.identity_provider.resolve(tenant_id=tenant_id, user_id=initiator)
        if principal.user.user_id != initiator or principal.membership.tenant_id != tenant_id:
            raise InvalidMembership
        return TenantAccess(principal, engine, policy=worker.policy, identity_provider=worker.identity_provider)
    except (InvalidMembership, UnknownUser, MissingIdentity):
        async with scheduler_session(engine, tenant_id) as db, db.begin():
            stopped = await db.execute(update(ExperimentSession).where(
                ExperimentSession.id == session_id, ExperimentSession.active_turn == turn_id,
                ExperimentSession.chat_execution['initiator'].as_string() == initiator,
                ExperimentSession.chat_execution['owner'].as_string() == previous_owner,
                ExperimentSession.chat_lease_until <= now(),
            ).values(active_turn=None, chat_lease_until=None, chat_execution=None))
            if stopped.rowcount:
                await append_session_event(db, session_id, turn_id, 'turn.failed', {
                    'text': '', 'error': {'code': 'LAB_ACCESS_DENIED', 'message': 'LAB_ACCESS_DENIED'},
                })
        return None
