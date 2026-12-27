"""整章检查按实收计量，报告固定在所查解释版本。"""
import json

import pytest

from .controlled import provider, wait_for, workload
from .shooting_baseline import DIRECTING, SOURCE, measure, stream_provider, submit


def test_complete_check_can_return_no_issues():
    result, opened, receipts = measure('check')
    assert result['status'] == 'succeeded'
    assert opened['report'] == {'issues': []}
    receipt, = receipts
    assert result['usage']['plan']['requests'] == 1
    assert result['usage']['plan']['estimated_input'] == receipt['size']


def test_check_reclaim_does_not_renew_limits():
    from app.models.task import Task
    from app.services.directing.task_budget import BudgetExceeded, ChapterBudget

    task = Task(id='check', target_type='directing_chapter', kind='directing_shooting_check',
                input_snapshot={}, execution_state={'budget_usage': {'requests': 5}})
    budget = ChapterBudget.for_task(task, 300)
    assert (budget.requests, budget.limit_seconds) == (6, 180)
    budget.start_request(['第六次'])
    with pytest.raises(BudgetExceeded, match='请求次数已达上限'):
        budget.start_request(['第七次'])
    task.execution_state = {'used_seconds': 180}
    with pytest.raises(TimeoutError):
        ChapterBudget.for_task(task, 300).start_request(['超时'])


@pytest.mark.parametrize('content, finish, reason', [
    ('{}', 'stop', 'issues'),
    ('{"issues":[]}', 'length', '截断'),
    ('{"issues":[]}', 'content_filter', '未完成'),
])
def test_invalid_report_does_not_clear_a_chapter(content, finish, reason):
    replies = [([({'content': content}, finish)], 'chunks')] * 2
    with workload(iter(replies), provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        _, task, read = submit(client, get, 'check', 'check')
        assert get(read)['report'] is None
        worker = launch()
        wait_for(worker, lambda: get(read)['status'] in {'succeeded', 'failed'})
        opened = get(read)
        assert opened['status'] == 'failed' and opened['report'] is None
        assert reason in opened['error'], opened
        result = get('/api/v1/film/tasks/' + task + '/result')
        assert result['usage']['plan']['requests'] == len(receipts) == 2


def test_check_tracks_saved_explanation_revision():
    issue = dict(id='light', category='visibility', kind='insufficient_basis', excerpt='前厅点灯',
                 note_id='lighting', problem='原文未说明光源')

    def reply(_request):
        return json.dumps(dict(issues=[issue]))

    with workload(reply, provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch('/api/v1/llm/models/model', json=dict(
            capability_profile=dict(tool_results=False))).raise_for_status()
        task_path = DIRECTING + '/shooting-checks/tasks'
        _, task, read = submit(client, get, 'check', 'check')
        worker = launch()
        wait_for(worker, lambda: get(read)['status'] in {'succeeded', 'failed'})
        original = get(read)
        assert original['status'] == 'succeeded' and original['basis_current']
        version = get(DIRECTING)['source_version']
        preparation = dict(notes=[dict(id='lighting', text='改用烛光', excerpt='前厅点灯')])
        save = dict(request_id='save', expected_version=0, preparation=preparation, source_version=version)
        explanations = DIRECTING + '/shooting-explanations'
        client.put(explanations, json=save).raise_for_status()
        assert get(read) == dict(original, basis_current=False)
        body = dict(request_id='again', preparation=preparation, source_version=version, model_id='model')
        second = client.post(task_path, json=body).raise_for_status().json()['data']['task_id']
        assert second != task
        next_read = DIRECTING + '/shooting-checks/' + second
        wait_for(worker, lambda: get(next_read)['status'] in {'succeeded', 'failed'})
        current = get(next_read)
        assert current['status'] == 'succeeded' and current['basis_current']
        question, = current['report']['issues']
        assert {key: question[key] for key in issue} == issue
        assert client.post(task_path, json=body).raise_for_status().json()['data']['reused']
        assert get(explanations + '?source_version=' + version)['version'] == 1
        assert get(read)['basis_current'] is False
        inputs = [json.loads(row['request']['messages'][-1]['content']) for row in receipts]
        assert [item['script_text'] for item in inputs] == [SOURCE, SOURCE]
        assert [item['shooting_preparation']['notes'][0]['text'] for item in inputs] == ['保持前厅灯光', '改用烛光']


@pytest.mark.parametrize('output, finish, reason', [
    ('{"issues":[]}', 'length', '截断'),
    ('{"issues":[],"partial":true}', 'stop', 'partial'),
    ('not JSON', 'stop', 'JSON'),
])
def test_incomplete_report_never_clears_a_chapter(output, finish, reason):
    from langchain_core.messages import AIMessage
    from app.services.directing.ai import generate_directing_result
    from app.services.directing.errors import DirectingOutputError

    class Provider:
        def invoke(self, _messages):
            return AIMessage(content=output, response_metadata={'finish_reason': finish})

    with pytest.raises(DirectingOutputError, match=reason):
        generate_directing_result('directing_shooting_check', Provider(),
                                  dict(script_text=SOURCE, shooting_preparation=dict(notes=[])))
