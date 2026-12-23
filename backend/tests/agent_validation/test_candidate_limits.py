"""隔离 API 受理候选额度，普通 Worker 从已固定的任务读取。"""
import json
import pytest

from tests.simplification_baseline import workload
from app.services.directing.task_budget import source_limits
from .controlled import CHAPTER, analyze
from .handover import inputs, candidate


def test_server_can_only_tighten():
    for value, expected in [(1, 1), (8, 3), (12, 3)]:
        assert source_limits(json.dumps(dict(task=dict(requests=value))))['task']['requests'] == expected


@pytest.mark.parametrize('cap', [8, 12, 3])
def test_candidate(cap):
    with analyze(inputs(True), candidate(), merge_owner=True, shared=True, candidate_requests=cap) as run:
        report = run.result['result']['budget']
        assert report['task']['limits'] == dict(requests=cap, seconds=180, tools=16, corrections=2,
                                                input=1048576, output=65536)
        assert report['operation']['limits'] == dict(requests=144, seconds=1800, tools=32, corrections=12,
                                                     input=8388608, output=1048576)
        assert report['task']['used']['requests'] == report['operation']['used']['requests'] == 1
        assert f'任务预算：模型请求 0/{cap}，' in run.first_system


@pytest.mark.parametrize('cap', [True, 8.0, '8', 4, 5, 6, 9, -1])
def test_invalid_candidate(cap):
    with pytest.raises(ValueError, match='固定候选额度'):
        with workload(iter(()), candidate_requests=cap, worker_env={'JELLYFISH_SOURCE_AGENT': '1'}):
            pytest.fail('不应启动')


def test_public_request_cannot_raise_cap():
    with workload(iter(()), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}) as (client, _, receipts, _):
        for field, value in [('candidate_requests', 8), ('source_limits', {'task': {'requests': 12}})]:
            response = client.post(CHAPTER + '/analysis/tasks', json={'request_id': 'probe', field: value})
            assert response.status_code == 422, response.text
        assert not receipts
