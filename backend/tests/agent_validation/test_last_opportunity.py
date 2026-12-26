"""正式章末次外发后的工具与交付。"""
import pytest

from .controlled import analyze
from .handover import candidate, inputs
from .test_owner_correction import call


def last(tool, **args):
    return analyze(inputs(True), {}, merge_owner=True, limits={'task': {'requests': 1}},
                   delivery='tool_calls', final_reply=lambda _: call(tool, **args))


def test_last_submission_can_finish():
    with last('submit_events', request='initial', body=candidate()) as run:
        assert len(run.requests) == 1
        result = run.result['result']
        assert result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']


@pytest.mark.parametrize('resource,label', [('input', '输入'), ('output', '输出'), ('requests', '请求')])
@pytest.mark.parametrize('tool', ['event_progress', 'search_source'])
def test_only_independent_evidence_survives(resource, label, tool):
    limits = dict(input=32000, output=500, requests=1)
    args = {'query': '工程师'} if tool == 'search_source' else {}
    with analyze(inputs(True), {}, merge_owner=True, limits={'task': {resource: limits[resource]}},
                 usage=dict(prompt_tokens=32000, completion_tokens=500, total_tokens=32500),
                 delivery='tool_calls', final_reply=lambda _: call(tool, **args)) as run:
        assert len(run.requests) == 1
        budget = run.result['result']['budget']
        assert run.before == run.after
        assert not budget.get('reading')
        assert budget['task']['remaining'][resource] == 0
        if args:
            record, = budget['delivery']
            assert record['received'] is None
            assert budget['search_ranges'][0]['matches'] == [[0, 3], [11, 14], [42, 45]]
        else:
            assert label + '缺口1' in run.result['error']
        for scope in ('task', 'operation'):
            assert budget[scope]['used']['tools'] == int(bool(args))
            assert not any(budget[scope]['reserved'].values())


def test_last_diagnosis_keeps_partial_delivery_without_output():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    with analyze(inputs(True), {}, merge_owner=True, limits={'task': {'output': 2500}},
                 usage=dict(prompt_tokens=32000, completion_tokens=2500, total_tokens=34500),
                 delivery='tool_calls', final_reply=lambda _: call('submit_events', request='a', body=body)) as run:
        assert len(run.requests) == 1
        result = run.result['result']
        assert result['pending_relations'] == [[1, 0, 2]]
        assert not result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
