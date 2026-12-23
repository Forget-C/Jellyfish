"""无模型规则。每层只有被测资源紧张，其余维度不能抵扣。"""
import pytest

from app.services.directing.task_budget import effective_capacity


@pytest.mark.parametrize('scope', ['task', 'operation'])
@pytest.mark.parametrize('resource', ['requests', 'tools', 'seconds', 'corrections', 'input', 'output'])
@pytest.mark.parametrize('limit, available, decision', [
    (4, 1, 'verify'), (5, 2, 'allow'), (3, 0, 'exhausted'),
])
def test_capacity(scope, resource, limit, available, decision):
    resources = ('requests', 'tools', 'seconds', 'corrections', 'input', 'output')
    for layer in ('task', 'operation'):
        limits = dict.fromkeys(resources, 100)
        if scope == layer:
            limits[resource] = limit
        view = effective_capacity(limits, {resource: 2}, {resource: 1}, {resource: 2})
        if layer == scope:
            assert view['remaining'][resource] == available
            assert view['balance'][resource] == available + 1
            assert view['decision'][resource] == decision
        else:
            assert view['remaining'][resource] == 97
            assert view['decision'][resource] == 'allow'
