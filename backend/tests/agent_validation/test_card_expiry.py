"""在原卡解释实收后换模型，旧答复不得成为业务决定。"""
from contextlib import closing
from functools import partial
import json
import sqlite3
from time import sleep
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .test_shooting_card_baseline import DIRECTING, SOURCE, card_provider, data


@pytest.mark.parametrize('failed', [False, True])
@pytest.mark.parametrize('case', ['model', 'refusal', 'timeout', 'resolved'])
def test_expired_feedback(failed, case):
    assert not (BACKEND / '.env').exists()

    def change_model(_request):
        client.patch('/api/v1/llm/models/model', json=dict(name='other')).raise_for_status()
        return json.dumps(dict(intent='revise'))

    def resolve(_request):
        if failed:
            data(client.post(path, json=dict(question_id=question, draft_revision=revision,
                                             action='reject', feedback_id=str(uuid4()))))
        else:
            client.post('/api/v1/film/tasks/' + task + '/cancel', json={}).raise_for_status()
        return json.dumps(dict(intent='revise'))

    def late(_request):
        sleep(21)
        return json.dumps(dict(intent='revise'))

    continuation = {
        'model': [(change_model, 'stop')],
        'refusal': [('{', 'stop'), (json.dumps(dict(intent='revise')), 'refusal')],
        'resolved': [(resolve, 'stop')],
        'timeout': [(late, 'stop')],
    }
    handler = partial(card_provider, gate=None, continuation=continuation[case])
    with workload(failed, provider_handler=handler) as (client, database, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        task = data(client.post(tasks, json=dict(request_id='question', name='店内分镜', text_model_id='model',
            pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)))['task_id']
        detail = tasks + '/' + task
        chat = '/api/v1/studio/chat/sessions/storyboard/' + task
        worker = launch()
        wait_for(worker, lambda: get(detail)['status'] == 'failed' or get(chat + '/snapshot')['history'].get('pending_question'))
        history = get(chat + '/snapshot')['history']
        if failed:
            question, revision = task, get(detail + '/retry/basis')['basis']['token']
        else:
            card = history['pending_question']
            question, revision = card['id'], card['draft_revision']
        answer = dict(question_id=question, draft_revision=revision, feedback_id=str(uuid4()),
                      action='opinion', opinion='改为两人站立交谈。')
        path = chat + '/turns/' + task + '/answer'
        before = len(receipts)
        def meter():
            # 仅作补充计量，业务结果由原卡重读及实收验证。
            with closing(sqlite3.connect(database)) as db:
                progress = json.loads(db.execute('SELECT execution_progress FROM tasks WHERE id=?', (task,)).fetchone()[0])
            entries = progress['failure_feedback' if failed else 'confirmation_feedback']
            print('feedback', task, case, failed, [(key, call['status'], call['settled'], call['reserved'])
                  for key, state in entries.items() for call in state['calls'].values()])

        expected = {'refusal': ['解析', '拒绝'], 'timeout': ['超时'], 'model': [], 'resolved': []}
        for count, reason in enumerate(expected[case], 1):
            original = dict(answer, feedback_id=str(uuid4()))
            receipt = data(client.post(path, json=original, timeout=30))
            assert data(client.post(path, json=original)) == receipt
            assert len(receipts) == before + count
            reopened = get(chat + '/snapshot')['history']
            assert reason in reopened['messages'][-1]['text']
            assert reopened.get('pending_question') == history.get('pending_question')
        if expected[case]:
            meter()
            return
        for _ in range(2):
            response = client.post(path, json=answer)
            assert response.status_code == 409, response.text
            assert len(receipts) == before + 1
            current = get(chat + '/snapshot')['history']
            if case == 'model':
                assert current['messages'] == history['messages']
            elif failed:
                assert current['failed_suggestion'] == 'closed'
            else:
                assert get(detail)['status'] == 'cancelled'
        meter()
