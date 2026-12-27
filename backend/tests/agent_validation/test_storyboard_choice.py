"""从原卡拒绝后，重启 Worker 不能换词重提同一取舍。"""
from functools import partial
import json

import pytest

from tests.simplification_baseline import stop
from .controlled import BACKEND, CHAPTER, task_cap, wait_for, workload
from .test_shooting_card_baseline import SOURCE, card_provider, data
from .test_storyboard_wait import chapter_run, workbench_run


@pytest.mark.parametrize('start', [workbench_run, chapter_run])
def test_reject_reworded_suggestion(start):
    assert not (BACKEND / '.env').exists()
    args = dict(issue=0, question='改成坐着交谈如何？', suggestion='兄弟俩在桌边相对而坐。')
    call = dict(index=0, type='function', id='repeat',
                function=dict(name='ask_storyboard_question', arguments=json.dumps(args)))
    continuation = [
        ([(dict(role='assistant', tool_calls=[call]), 'tool_calls')], 'chunks'),
        ([(dict(role='assistant', content='保留原草案。'), 'stop')], 'chunks'),
    ]
    handler = partial(card_provider, gate=None, continuation=continuation)
    with workload(False, worker_env=task_cap(6), provider_handler=handler) as (client, _, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        task, read, path = start(client)
        worker = launch()
        wait_for(worker, lambda: read()[1].get('pending_question'))
        stop(worker)
        _, history = read()
        question = history['pending_question']
        choice = dict(question_id=question['id'], draft_revision=question['draft_revision'], action='reject')
        for action in ('unknown', 'defer', 'refuse', 'skip'):
            assert client.post(path, json=dict(choice, action=action)).status_code == 422
        for change in (dict(question_id='another'), dict(draft_revision='old'), dict(action='agree', alternative=0)):
            assert client.post(path, json={**choice, **change}).status_code == 409
        assert read()[1] == history
        receipt = data(client.post(path, json=choice))
        assert data(client.post(path, json=choice)) == receipt
        assert client.post(path, json=dict(choice, action='agree')).status_code == 409
        status, answered = read()
        assert status == 'queued' and not answered.get('pending_question')
        assert answered['messages'][-1]['answered_question'] == question
        assert '拒绝建议' in answered['messages'][-1]['text']
        assert len(receipts) == 4
        worker = launch()
        wait_for(worker, lambda: read()[0] in ('failed', 'succeeded') or read()[1].get('pending_question'))
        _, final = read()
        assert not final.get('pending_question')
        assert any(call['name'] == 'ask_storyboard_question' and call['state'] == 'failed' for call in final['tool_calls'])
        result = data(client.get('/api/v1/film/tasks/' + task + '/result'))
        assert result['usage']['plan']['requests'] == len(receipts) == 6
