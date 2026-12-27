"""确认卡直接解释沿用当前任务额度，未确认意见不改变草案。"""
from functools import partial
import json
import sqlite3
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, task_cap, wait_for, workload
from .test_shooting_card_baseline import SOURCE, card_provider, data
from .test_storyboard_wait import workbench_run


@pytest.mark.parametrize('limit', [None, 5])
def test_explain_pending_card(limit):
    assert not (BACKEND / '.env').exists()
    cases = [
        ('为什么要拆镜', 'answer', '站位冲突，可以分开呈现。'),
        ('再看看', 'clarify', '请说明要调整的站位。'),
        ('为什么要拆镜？改为站立', 'revise', '请说明'),
        ('有什么影响？', 'invalid', '未能核实'),
        ('依据是什么？', 'unknown', '未确认'),
    ]
    continuation = [('', 'unknown') if intent == 'unknown' else
                    (json.dumps(dict(intent=intent, reply=reply)), 'stop') for _, intent, reply in cases]
    usage = dict(prompt_tokens=10, completion_tokens=0, prompt_tokens_details=dict(cached_tokens=4)) if limit else None
    handler = partial(card_provider, gate=None, continuation=continuation, usage=usage)
    with workload(False, worker_env=task_cap(limit), provider_handler=handler) as (client, database, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        task, read, path = workbench_run(client)
        worker = launch()
        wait_for(worker, lambda: read()[1].get('pending_question'))
        status, history = read()
        question = history['pending_question']

        def result():
            return data(client.get('/api/v1/film/tasks/' + task + '/result'))

        original = result()
        for count, (text, _, reply) in enumerate(cases, 5):
            command = dict(feedback_id=str(uuid4()), action='opinion', opinion=text,
                           question_id=question['id'], draft_revision=question['draft_revision'])
            if count == 5:
                assert client.post(path, json=dict(command, draft_revision='stale')).status_code == 409
                assert len(receipts) == 4
                if limit is None:
                    # 原解释落库后阻断会话写入。再次提交同一意见只能补交回执。
                    with sqlite3.connect(database) as db:
                        db.execute("""CREATE TRIGGER stop_card BEFORE UPDATE OF storyboard_interaction ON tasks
                                      BEGIN SELECT RAISE(ABORT, 'interrupted'); END""")
                    assert client.post(path, json=command).status_code == 500
                    assert len(receipts) == 5
                    assert read()[1]['messages'] == history['messages']
                    with sqlite3.connect(database) as db:
                        db.execute('DROP TRIGGER stop_card')
                    print(task, command['feedback_id'], 'interrupted')
            if limit and count > limit:
                assert client.post(path, json=command).status_code == 409
                assert len(receipts) == limit
                assert result()['usage']['plan']['requests'] == limit
                assert read()[1]['pending_question'] == question
                return
            receipt = data(client.post(path, json=command))
            assert data(client.post(path, json=command)) == receipt
            assert len(receipts) == count
            body = receipts[-1]['request']
            assert body['model'] == 'gpt-4o'
            sent = json.loads(body['messages'][-1]['content'])
            assert sent['input'] == text
            assert sent['card']['evidence'] == question['evidence']
            assert sent['card']['question'] == question['question']
            assert sent['card']['draft_revision'] == question['draft_revision']
            current, reopened = read()
            assert status == current and reopened['pending_question'] == question
            assert reply in reopened['messages'][-1]['text']
            after = result()
            assert after['result'] == original['result']
            assert after['usage']['plan']['requests'] == count
            stage = after['usage']['stages']['additional']
            assert stage['unavailable'] == (0 if limit else count - 4)
            if limit:
                assert (stage['input_tokens'], stage['output_tokens'], stage['cached_tokens']) == (10, 0, 4)


def test_pending_card_deadline():
    """原任务仅余一秒，慢解释不得转成已批准修改。"""
    from time import sleep

    def slow(_request):
        sleep(3)
        return json.dumps(dict(intent='revise'))

    handler = partial(card_provider, gate=None, continuation=[(slow, 'stop')])
    with workload(False, provider_handler=handler) as (client, database, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        task, read, path = workbench_run(client)
        worker = launch()
        wait_for(worker, lambda: read()[1].get('pending_question'))
        question = read()[1]['pending_question']
        with sqlite3.connect(database) as db:
            db.execute("UPDATE tasks SET execution_progress=json_set(execution_progress, '$.storyboard.used_seconds',599) WHERE id=?", (task,))
        command = dict(feedback_id=str(uuid4()), action='opinion', opinion='改为站立',
                       question_id=question['id'], draft_revision=question['draft_revision'])
        receipt = data(client.post(path, json=command))
        assert data(client.post(path, json=command)) == receipt
        history = read()[1]
        assert history['pending_question'] == question
        assert '未确认' in history['messages'][-1]['text']
        assert client.post(path, json=dict(command, feedback_id=str(uuid4()))).status_code == 409
        assert len(receipts) == 5
