"""AR-05 仅用合成部署声明核对章节受理。"""
import json

import pytest

from app.services.directing.task_budget import source_limits


@pytest.mark.parametrize('raw', [
    '{"other":{}}',
    '{"task":{"minutes":1}}',
    '{"operation":{"seconds":null}}',
    '{"task":null}',
    '[]',
])
def test_unmapped_or_unverified_limits_block_admission(raw):
    with pytest.raises(ValueError):
        source_limits(raw)


@pytest.mark.parametrize('raw', [
    '{"task":{"requests":1,"requests":3}}',
    '{"operation":{"tools":0},"operation":{}}',
])
def test_later_duplicate_cannot_erase_stricter_limit(raw):
    with pytest.raises(ValueError, match='重复'):
        source_limits(raw)


@pytest.mark.parametrize(('task_requests', 'operation_requests', 'shortfalls'), [
    (2, 4, ['task.requests']),
    (3, 2, ['operation.requests']),
    (2, 2, ['task.requests', 'operation.requests']),
])
def test_same_chapter_obeys_both_frozen_layers(task_requests, operation_requests, shortfalls):
    from app.services.chapters.analysis_segments import source_plan

    def forecast(limits):
        return source_plan('前甲。乙。后', [[1, 5]], 7, 100, 30, limits, False)

    baseline = forecast(source_limits())
    assert baseline['requests'] == 3 and not baseline['shortfalls']
    deployment = dict(
        task=dict(requests=task_requests, tools=8, corrections=1, seconds=90, input=524288, output=32768),
        operation=dict(requests=operation_requests, tools=6, corrections=0, seconds=60, input=262144, output=16384),
    )
    mapped = source_limits(json.dumps(deployment))
    assert mapped == deployment
    assert sorted(forecast(mapped)['shortfalls']) == sorted(shortfalls)
