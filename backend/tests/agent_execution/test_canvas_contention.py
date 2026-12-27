"""V1. 专项只读角色未开放的动作仅在公共调用契约核对。"""

import pytest

from app.agent_execution import BudgetLayer, CallLedger, CallRef, Correction, ExecutionBudget, Problem, record_call


@pytest.mark.parametrize('first, second', [('beat', 'ending'), ('ending', 'beat')])
@pytest.mark.parametrize('resource', ['tools', 'corrections'])
def test_last_unit_is_held_until_the_original_receipt(first, second, resource):
    layers = {name: BudgetLayer({'tools': 3, 'corrections': 3, 'requests': 1} | {resource: 1})
              for name in ('task', 'operation')}
    initial = CallLedger(ExecutionBudget(layers))

    def attempt(ledger, owner):
        problem = Problem('canvas_reply', owner, 'preview', 'duration', 'v1')
        correction = Correction(owner, 'semantic', frozenset({problem}))
        return record_call(ledger, CallRef(owner, owner, 'tool'), 'reserve', approved=True, correction=correction)

    held = attempt(initial, first)
    assert held.reason == 'reserved'
    waiting = attempt(held.ledger, second)
    assert waiting.reason == 'verify'
    assert waiting.ledger == held.ledger
    tool = CallRef(first, first, 'tool')
    used = record_call(held.ledger, tool, 'executed').ledger
    assert attempt(used, second).reason == 'exhausted'
    assert record_call(used, tool, 'executed').ledger == used
    nested = CallRef('nested', first, 'model')
    model = record_call(used, nested, 'reserve', approved=True)
    assert model.reason == 'reserved'
    settled = record_call(model.ledger, nested, 'success').ledger
    assert record_call(settled, nested, 'success').ledger == settled
    for layer in settled.budget.layers.values():
        assert layer.settled == {'tools': 1, 'corrections': 1, 'requests': 1}
        assert not any(layer.reserved.values())
