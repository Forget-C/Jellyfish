"""多项查证乱序接管。每次运行使用独立空 MySQL。"""
import os

import pytest

from tests.isolated_mysql import TARGET_ENV
from .controlled import analyze
from .handover import inputs
from .test_first_read import call


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
def test_pending_search_does_not_discard_siblings():
    calls = [call(key, query=query) for key, query in
             [('first', '工程师'), ('second', '林渡'), ('third', '不存在')]]
    with analyze(inputs(True), {}, merge_owner=True, mysql=True, interrupt='parallel-1',
                 delivery='tool_calls', final_reply=lambda _: calls, verify_scope=True) as run:
        assert run.result['status'] == 'failed' and '待核实' in str(run.result)
        assert len(run.requests) == 1 and run.before == run.after
        budget = run.result['result']['budget']
        assert budget['search_results'] == ['完整', '范围内无匹配']
        assert budget['pending_searches'] == ['first']
        assert [(r['call_id'], r['received']) for r in budget['delivery']] == [
            ('second', None), ('third', None)]
        for scope in ('task', 'operation'):
            assert budget[scope]['used']['tools'] == 3


def test_conflicting_call_id_rejected_before_search():
    calls = [call('same', query=query) for query in ('工程师', '林渡')]
    with analyze(inputs(True), {}, merge_owner=True, delivery='tool_calls', final_reply=lambda _: calls) as run:
        assert run.result['status'] == 'failed'
        assert len(run.requests) == 1 and run.before == run.after
        assert run.result['result']['budget']['task']['used']['tools'] == 0


@pytest.mark.parametrize('ids', [('second', 'first'), ('first', 'first')])
def test_wrong_delivery_cannot_confirm_sibling(ids):
    import json
    from app.services.chapters.source_evidence import Evidence, delivery_plan
    from app.services.directing.errors import DirectingOutputError

    evidence = Evidence(inputs(True))
    results = [evidence.query(name) for name in ('工程师', '林渡')]
    records = [dict(evidence.obtained(result, 'agent'), call_id=key)
               for key, result in zip(('first', 'second'), results)]
    messages = [dict(role='tool', tool_call_id=key, content=json.dumps(result))
                for key, result in zip(ids, results)]
    with pytest.raises(DirectingOutputError):
        delivery_plan(messages, records)
    assert all(row['received'] is None for row in records)


def test_pending_same_lookup_is_not_repeated():
    calls = [call(key, query='工程师') for key in ('first', 'repeat')]
    with analyze(inputs(True), {}, merge_owner=True, interrupt='search-1',
                 delivery='tool_calls', final_reply=lambda _: calls) as run:
        assert run.result['status'] == 'failed' and '待核实' in str(run.result)
        budget = run.result['result']['budget']
        assert budget['task']['used']['tools'] == 1
        assert not budget['search_results']
