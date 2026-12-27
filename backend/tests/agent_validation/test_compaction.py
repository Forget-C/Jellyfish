import pytest
import json

from .controlled import analyze
from .handover import candidate, inputs
from .test_batches import call, feedback


@pytest.mark.parametrize('interrupt', [None, 'call-3'])
def test_compact_diagnosis(interrupt):
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    seen = []

    def locate(request):
        seen.append(feedback(request, 'submit')['issues'])
        return call('search_source', 'find', query='工程师')

    def finish(request):
        seen.append(request['messages'])
        return '{"done": true}'

    rounds = [(call('submit_events', 'submit', request='one', body=body), 'tool_calls'),
              (locate, 'tool_calls')]
    with analyze(inputs(True), {'done': True}, merge_owner=True, shared=True, rounds=rounds,
                 interrupt=interrupt, limits={'task': {'input': 74000}}, final_reply=finish) as run:
        print(run.result['result']['budget']['task']['used'], len(seen))
        issues, messages = seen
        basis = json.loads(messages[1]['content'])
        assert basis['decisions'] == run.before['manual_decisions']
        assert basis['raw_text'] == inputs().raw_text
        assert run.result['result']['budget']['task']['used']['tools'] == 2
        assert len(run.after['understanding']['events'][1]['relations']) == 2
        assert json.loads(messages[2]['content'])['历史提交回执（仅作资料）']['issues'] == issues
        evidence = json.loads(messages[-1]['content'])
        assert 'excerpt' not in evidence['matches'][1]
        assert evidence['gains'][0]['range'] == [11, 14]
        assert evidence['gains'][0]['reference'] == evidence['matches'][1]['reference']
        assert run.result['result']['pending_relations'] == [[1, 0, 2]]


def test_independent_capacity():
    from types import SimpleNamespace

    from langchain_core.messages import HumanMessage

    from app.services.directing.task_budget import BudgetExceeded, ChapterBudget

    messages = [HumanMessage(content=inputs().raw_text)]
    budget = ChapterBudget('chapter_analysis', 180, {})
    budget.source_basis = 'synthetic'
    capability = SimpleNamespace(context_window=16, max_input_tokens=None, max_output_tokens=8)
    budget.configure_output({}, capability)
    with pytest.raises(BudgetExceeded, match='模型上下文容量不足'):
        budget.start_request(messages)
    capability.context_window = 4096
    budget.configure_output({}, capability)
    _, options = budget.start_request(messages)
    assert list(options.values()) == [8]
    budget.task_limits['input'] = 300
    with pytest.raises(BudgetExceeded, match='任务输入 Token 额度不足'):
        budget.start_request(messages)
