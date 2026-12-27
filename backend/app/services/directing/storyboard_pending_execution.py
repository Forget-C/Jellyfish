"""确认卡解释沿用待答分镜的任务与操作累计，解释本身不领取 Worker。"""
from copy import deepcopy
from dataclasses import replace
from hashlib import sha256
import json
from time import monotonic

from fastapi import HTTPException

from app.agent_execution import BudgetLayer, admit
from app.core.integrations.media_provider import ProviderDataError
from app.models.task import Task
from app.services.chapters.source_execution import preparation_admission
from app.services.chat.lab_access import has_extra_context, reply_reservation
from app.services.directing.task_budget import ChapterBudget, LIMITS, OUTPUT_LIMIT
from app.services.llm.execution_ledger import has_pending_dispatch, reserve_request, settle_request
from app.services.task_service import save_usage


def remaining_output(task):
    """组装请求时先收紧默认上限，实际报文仍在锁内核准。"""
    if not task.execution_progress or not task.input_snapshot.get('storyboard_limits'):
        raise HTTPException(409, '原分镜缺少执行依据')
    return OUTPUT_LIMIT - task.execution_state['budget_usage']['output']


def _layer(limits, usage):
    caps = {key: limits[key] for key in ('requests', 'input', 'output')}
    return BudgetLayer(caps, {key: usage.get(key, 0) for key in caps})


def _save(task, budget, key, state, delta):
    # 只把本笔增量记回当前累计，迟到回执不能覆盖已经续跑的任务。
    progress = task.execution_progress
    task.execution_progress = {**progress, 'confirmation_feedback': {
        **progress.get('confirmation_feedback', {}), key: state}}
    operation = dict(task.execution_state['operation_usage'])
    for resource, amount in delta.items():
        budget.usage[resource] += amount
        operation[resource] += amount
    seconds = dict(task.execution_state.get('operation_seconds', {}))
    if not task.worker_instance_id:
        seconds[task.id] = budget.used_seconds - budget.previous_task_seconds
    task.execution_state = {**task.execution_state, 'operation_usage': operation, 'operation_seconds': seconds,
                            'used_seconds': budget.used_seconds}
    budget.provider = progress['receipt']['provider']
    budget.model = progress['receipt']['model']
    save_usage(task, budget)


async def reserve_pending_feedback(db, task, submitted, card, basis, profile, body):
    """在原任务锁内核实依据和最终报文，网络请求前提交占用。"""
    key = submitted['feedback_id']
    task_id = task.id
    prior = task.execution_progress.get('confirmation_feedback', {})
    if key in prior or any(has_pending_dispatch(item) for item in prior.values()):
        raise HTTPException(409, '该意见正在处理或回执待核实，请刷新查看，未重复提交')
    budget = ChapterBudget.for_task(task, LIMITS[task.kind][1])
    if budget.operation_root != task_id or task.worker_instance_id or task.target_removed or not budget.remaining_seconds:
        raise HTTPException(409, '原分镜不允许继续解释')
    if (task.input_snapshot['model_execution_basis'] != basis.model_dump(mode='json')
            or has_extra_context(body) or body.get('n', 1) != 1
            or sum(name in body for name in ('messages', 'input')) != 1):
        raise HTTPException(409, '解释请求超出原卡范围')
    try:
        original = preparation_admission(task, db.access.principal, budget)
        digest = sha256(json.dumps([original.context.basis, submitted, card], sort_keys=True).encode()).hexdigest()
        context = replace(original.context, carrier='request', carrier_id=key, basis=digest)
        decision = admit(context, original.policy)
        layers = dict(task=_layer(dict(budget.task_limits, requests=budget.requests), budget.usage),
                      operation=_layer(budget.operation_limits, task.execution_state['operation_usage']))
        state = {'model': {'model_id': basis.model_id}}
        state, ref = reserve_request(state, decision, body, profile, key, None, layers=layers,
                                     reserve=reply_reservation(state, basis))
    except ProviderDataError as error:
        raise HTTPException(409, '解释未获准，请核对原分镜额度和模型') from error
    budget.usage = deepcopy(budget.usage)
    stage = budget.usage['stages'].setdefault('additional', dict(
        requests=0, unavailable=0, input_tokens=0, output_tokens=0, estimated_input=0, estimated_output=0, elapsed_ms=0))
    stage['requests'] += 1
    stage['unavailable'] += 1
    held = state['calls'][ref.call_id]['reserved']
    _save(task, budget, key, state, held)
    await db.commit()
    started = monotonic()

    async def receive(response):
        async with db.access.session() as writer:
            row = await writer.get(Task, task_id, with_for_update=True)
            stored = row.execution_progress['confirmation_feedback'][key]
            settled, reason = settle_request(stored, ref, response, True)
            call = settled['calls'][ref.call_id]
            if reason == 'stop':
                settled['response'] = response.choices[0].text
            current = ChapterBudget.for_task(row, LIMITS[row.kind][1])
            current.usage = deepcopy(current.usage)
            current.started = started
            additional = current.usage['stages']['additional']
            if call['status'] == 'unsent':
                additional['requests'] -= 1
                additional['unavailable'] -= 1
            if not isinstance(response, str):
                additional['unavailable'] -= 1
                for side in ('input', 'output'):
                    usage = call['usage']
                    additional[side + '_tokens'] += usage[side] or 0
                    additional['estimated_' + side] += usage['estimated_' + side] or 0
            delta = {name: call['settled'].get(name, 0) + call['reserved'].get(name, 0) - amount
                     for name, amount in held.items()}
            _save(row, current, key, settled, delta)
            await writer.commit()
        if reason != 'stop':
            raise ProviderDataError(reason)

    return receive
