"""正式章候选须经核验、采用、查回，并可在每个边界独立恢复。"""
import json
import os

import pytest

from tests.isolated_mysql import TARGET_ENV
from .controlled import analyze
from .handover import candidate, inputs
from .test_owner_correction import call, feedback


@pytest.fixture(params=[False, pytest.param(True, marks=pytest.mark.skipif(
    not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL'))], ids=['sqlite', 'mysql'])
def mysql(request):
    return request.param


def submit(point, mysql):
    rounds = [(call('submit_events', request='initial', body=candidate(), final=False), 'tool_calls')]
    return analyze(inputs(True), {'done': True}, merge_owner=True, rounds=rounds, verify_scope=True, interrupt=point, mysql=mysql,
                   final_reply=lambda _: json.dumps({'done': True}))


@pytest.mark.parametrize('point', [None, 'verified-2', 'applied-2', 'chapter-committed'])
def test_adoption_receipt(point, mysql):
    with submit(point, mysql) as run:
        assert len(run.requests) == 2
        assert feedback(run.requests[1], 'submit_events')['complete']
        assert run.status['status'] == 'succeeded'
        result = run.result['result']
        assert result['applied'] and result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
        assert result['goal']['adopted_events'] == [[0, 8], [8, 22], [22, 34], [34, 46]]
        assert result['adoption'] == {
            'before': run.before['basis_version'],
            'after': run.after['basis_version'],
        }


def test_execution_without_edit_permission(mysql):
    with submit('without-chapter-edit', mysql) as run:
        assert len(run.requests) == 2
        assert feedback(run.requests[1], 'submit_events')['complete']
        assert run.status['status'] == 'failed'
        assert run.result['error_code'] == 'task_access_denied'
        assert run.after == run.before
        assert not (run.result['result'] or {}).get('adoption')
        assert not (run.result['result'] or {}).get('applied')
