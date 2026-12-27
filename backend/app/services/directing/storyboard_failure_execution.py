"""终态分镜只承载解释记录。每次意见是独立请求，不改变原任务的累计。"""

from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy.orm.attributes import flag_modified

from app.agent_execution import ExecutionContext, ExecutionPolicy, admit
from app.core.integrations.media_provider import ProviderDataError
from app.models.task import Task
from app.services.chat.lab_access import has_extra_context, reply_reservation
from app.services.execution_limits import OPERATION_LIMITS
from app.services.llm.execution_ledger import reserve_request, settle_request


async def _save(db, task, key, state):
    progress = task.execution_progress or {}
    task.execution_progress = {**progress, 'failure_feedback': {**progress.get('failure_feedback', {}), key: state}}
    flag_modified(task, 'updated_at')
    await db.commit()


def failure_basis(task, submitted, card):
    """重连时沿用原任务、意见和所见卡片的请求依据。"""
    identity = [task.tenant_id, task.initiator_user_id, task.project_id, task.target_id, task.id,
                submitted, card, task.input_snapshot['model_execution_basis']]
    return sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()


async def reserve_failure_feedback(db, task, submitted, card, basis, profile, body):
    """在原卡锁内核准最终报文。提交在途或已收未处理时均不允许重新发送。"""
    key = submitted['feedback_id']
    task_id = task.id
    if key in (task.execution_progress or {}).get('failure_feedback', {}):
        raise HTTPException(409, '该意见正在处理或回执待核实，请刷新查看，未重复提交')
    inputs = [body[name] for name in ('messages', 'input') if name in body]
    if (has_extra_context(body) or len(inputs) != 1 or body.get('n', 1) != 1
            or task.input_snapshot['model_execution_basis'] != basis.model_dump(mode='json')):
        raise HTTPException(409, '解释请求超出原卡范围')
    digest = failure_basis(task, submitted, card)
    scope = frozenset({submitted['question_id']})
    operation = f'failure_feedback:{task_id}:{key}'
    context = ExecutionContext(db.access.principal, 'request', key, operation, 'failure_feedback', scope, digest, scope)
    accepted = admit(context, ExecutionPolicy(1, 0, 0))
    state = dict(limits=dict(OPERATION_LIMITS, requests=1, tools=0, corrections=0), model={'model_id': basis.model_id})
    try:
        state, ref = reserve_request(state, accepted, body, profile, key, None,
                                     reserve=reply_reservation(state, basis))
    except ProviderDataError as error:
        raise HTTPException(409, '解释未获准，请核对模型及输入输出限制') from error
    await _save(db, task, key, state)

    async def receive(response):
        async with db.access.session() as writer:
            row = await writer.get(Task, task_id, with_for_update=True)
            stored = row.execution_progress['failure_feedback'][key]
            settled, reason = settle_request(stored, ref, response, True)
            if reason == 'stop':
                settled['response'] = response.choices[0].text
            await _save(writer, row, key, settled)
        if reason != 'stop':
            raise ProviderDataError(reason)

    return receive
