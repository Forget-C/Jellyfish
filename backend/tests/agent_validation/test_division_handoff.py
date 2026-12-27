"""智能划分只调用章节补分析，不启动拍摄任务。"""
import asyncio
import json
from hashlib import sha256

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from app.core.contracts.directing.workspace import DivisionTaskInput
from app.models.task import Task
from app.services.chapters.analysis import supplement_division
from app.services.directing.errors import DirectingOutputError
from app.services.directing.task_budget import BudgetedModel, BudgetExceeded, ChapterBudget


def parent(used=0, completed=None):
    text = '雨。晴。'
    inputs = DivisionTaskInput(
        chapter_id='chapter', script_text=text, source_version=sha256(text.encode()).hexdigest(),
        division_baseline={}, storyboard_division=True, understanding={'classifications': [
            dict(id='manual', start=0, end=2, excerpt='雨。', category='拍摄要求')]})
    task = Task(id='division', project_id='project', target_type='storyboard_division',
                kind='directing_divide', target_id='draft:1',
                input_snapshot={'agent_input': inputs.model_dump(mode='json')},
                storyboard_interaction=dict(budget_usage=dict(requests=used),
                                            analysis=dict(completed=completed) if completed else None))
    return task, inputs


@pytest.mark.asyncio
async def test_cached_supplement_rechecks_owner():
    task, inputs = parent(6, {'events': []})
    budget = ChapterBudget.for_task(task, 180)

    async def revoked():
        raise PermissionError('已失权')

    async def persist(_):
        pytest.fail('失权不得写回')

    budget.verify, budget.persist, budget.worker_id = revoked, persist, 'worker'
    with pytest.raises(PermissionError, match='已失权'):
        await asyncio.to_thread(supplement_division, BudgetedModel(None, budget), inputs)


@pytest.mark.asyncio
@pytest.mark.parametrize('missing', ['task_id', 'worker_id', 'verify', 'persist', 'input', 'permission', 'target'])
async def test_reject_incomplete_handoff(missing):
    task, inputs = parent(6, {'events': []})
    if missing == 'target':
        task.target_type = 'storyboard_objects'
    if missing == 'permission':
        inputs.storyboard_division = False
        task.input_snapshot['agent_input'] = inputs.model_dump(mode='json')
    budget = ChapterBudget.for_task(task, 180)

    async def accept(*_):
        pass

    budget.verify, budget.persist, budget.worker_id = accept, accept, 'worker'
    if missing == 'input':
        inputs.script_text = '改稿'
    elif missing not in ('target', 'permission'):
        setattr(budget, missing, None)
    with pytest.raises(DirectingOutputError, match='补分析'):
        await asyncio.to_thread(supplement_division, BudgetedModel(None, budget), inputs)


@pytest.mark.asyncio
@pytest.mark.parametrize('used,operation_left', [(0, None), (4, None), (5, None), (6, None), (0, 1), (0, 0)])
async def test_supplement_spends_only_parent_requests(used, operation_left):
    task, inputs = parent(used)
    budget = ChapterBudget.for_task(task, 180)
    calls = []
    checkpoints = []

    class Provider(BaseChatModel):
        @property
        def _llm_type(self):
            return 'controlled-division'

        def bind_tools(self, tools, **kwargs):
            return self.bind(tools=tools, **kwargs)

        def _generate(self, messages, **_):
            calls.append(json.loads(messages[-1].content))
            message = AIMessage(response_metadata={'finish_reason': 'stop'},
                                content='{"classifications":[{"excerpt":"晴。","category":"剧情正文"}]}')
            return ChatResult(generations=[ChatGeneration(message=message)])

    async def verify():
        assert budget.task_id == 'division'

    async def persist(pending):
        checkpoints.append((budget.task_id, pending, budget.usage['requests'], budget.analysis))

    budget.verify, budget.persist, budget.worker_id = verify, persist, 'worker'
    model = BudgetedModel(Provider(), budget)
    if operation_left is not None:
        budget.operation_used['requests'] = budget.operation_limits['requests'] - operation_left
    if used >= 6 or operation_left == 0:
        with pytest.raises(BudgetExceeded, match='请求次数'):
            await asyncio.to_thread(supplement_division, model, inputs)
        assert not calls and not checkpoints
        return
    result = await asyncio.to_thread(supplement_division, model, inputs)
    assert [(row['excerpt'], row['start']) for row in result['classifications']] == [('雨。', 0), ('晴。', 2)]
    assert checkpoints == [('division', True, used + 1, None), ('division', False, used + 1, None),
                           ('division', None, used + 1, {'completed': result})]
    task.storyboard_interaction = dict(budget_usage=budget.usage.copy(), analysis=checkpoints[-1][-1])
    budget = ChapterBudget.for_task(task, 180)
    budget.verify, budget.persist, budget.worker_id = verify, persist, 'successor'
    resumed = BudgetedModel(Provider(), budget)
    assert await asyncio.to_thread(supplement_division, resumed, inputs) == result
    assert len(checkpoints) == 3
    assert [(call['raw_text'], call['segment_start']) for call in calls] == [('晴。', 2)]
    assert budget.usage['requests'] == used + 1


def test_division_reopens_execution_checkpoint_with_shared_receipt():
    task, _ = parent(3)
    assert ChapterBudget.for_task(task, 180).usage['requests'] == 3
    task.storyboard_interaction = None
    task.execution_progress = {'format_version': 1, 'division': {'budget_usage': {'requests': 4}},
                               'receipt': {'model': 'test'}}
    budget = ChapterBudget.for_task(task, 240)
    assert budget.usage['requests'] == 4
    assert (budget.requests, budget.limit_seconds) == (6, 180)
    task.execution_state = {'request_state': 'received'}
    assert task.execution_progress == {'format_version': 1, 'division': {'request_state': 'received'},
                                       'receipt': {'model': 'test'}}
    assert task.storyboard_interaction is None


def test_division_preserves_tighter_accepted_limits_on_reclaim():
    task, _ = parent(1)
    task.input_snapshot['division_limits'] = dict(requests=2, seconds=60)
    budget = ChapterBudget.for_task(task, 240)
    assert (budget.requests, budget.limit_seconds) == (2, 60)
    assert ChapterBudget.for_task(task, 30).limit_seconds == 30
