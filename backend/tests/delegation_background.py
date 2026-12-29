"""Independent chat and Worker clocks using the actual laboratory submission tool."""
import json

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, _submit
from tests.agent_validation.lab_compaction import ask, profile
from tests.agent_validation.lab_reply import _chat
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, RESULT, TEXT, wait_for, workload


def test_reply_precedes_independent_execution(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    turn_id = 'b' * 32
    submission = _submit(TEXT)
    submission[0]['id'] = 'call_1'
    cases = [(submission, 'tool_calls'), ('后台精简已受理。', 'stop'), (json.dumps(RESULT), 'stop')]
    with workload(iter(cases), api_env=endpoint, worker_env=endpoint, provider_handler=provider) as (
            client, database, receipts, launch):
        profile(database)
        _, url = _chat(client)
        ask(client, url, turn_id, '只提交后台精简，取得任务号即可。\n' + TEXT)
        history = _history(client, url)
        assert not history['active_turn'] and history['messages'][-1]['content'] == '后台精简已受理。'
        task, = [m for m in history['messages'] if m['role'] == 'task']
        assert task['status'] == 'queued' and task['payload']['turn_id'] == turn_id
        assert task['payload']['tool_call_id'] == 'call_1'
        assert len(receipts) == 2
        reply = receipts[-1]
        assert json.loads(reply['request']['messages'][-1]['content'])['task_id'] == task['task_id']
        worker = launch()

        def finished():
            entry, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
            return entry['id'] == task['id'] and entry['status'] == 'succeeded'

        wait_for(worker, finished)
        result = client.get('/api/v1/film/tasks/' + task['task_id'] + '/result').raise_for_status().json()['data']
        assert result['status'] == 'succeeded' and result['result'] == RESULT
        assert len(receipts) == 3 and TEXT in str(receipts[-1]['request']['messages'])

    spans = [s for b in batches for r in b.resource_spans for scope in r.scope_spans for s in scope.spans]
    execution, = [s for s in spans if s.name == 'task.execute']
    submit, = [s for s in spans if s.name == 'tool.request'
               and attributes([s], s.name).get('tool.call.id') == task['payload']['tool_call_id']]
    assert attributes([submit], submit.name)['tool.name'] == 'submit_analysis_task'
    assert attributes(spans, 'task.execute')['task.id'] == task['task_id']
    assert execution.trace_id == submit.trace_id and execution.parent_span_id == submit.span_id
    replies = [s for s in spans if attributes([s], s.name).get('turn.id') == turn_id]
    assert any(submit.end_time_unix_nano <= s.start_time_unix_nano < s.end_time_unix_nano
               <= execution.start_time_unix_nano for s in replies)
    worker_call, = [s for s in spans if s.trace_id == execution.trace_id and
                    attributes([s], s.name).get('openinference.span.kind') == 'LLM'
                    and execution.start_time_unix_nano <= s.start_time_unix_nano <= execution.end_time_unix_nano]
    assert 'turn.id' not in attributes([worker_call], worker_call.name)
