"""原卡解释已返回、会话提交中断，按原提交重连。"""
from contextlib import closing
from functools import partial
import sqlite3
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .test_shooting_card_baseline import DIRECTING, OPINION, REPLY, SOURCE, card_provider, data


@pytest.mark.parametrize('failed', [False, True])
def test_card_reconnect(failed):
    assert not (BACKEND / '.env').exists()
    handler = partial(card_provider, gate=None)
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

        def history():
            return get(chat + '/snapshot')['history']

        worker = launch()
        wait_for(worker, lambda: get(detail)['status'] == 'failed' or history().get('pending_question'))
        initial = history()
        if failed:
            question, revision = task, get(detail + '/retry/basis')['basis']['token']
        else:
            card = initial['pending_question']
            question, revision = card['id'], card['draft_revision']
        command = dict(question_id=question, draft_revision=revision, feedback_id=str(uuid4()),
                       action='opinion', opinion=OPINION)
        path = chat + '/turns/' + task + '/answer'
        before = len(receipts)
        # 仅在临时库注入写入故障，回执与业务结果均从公开入口核实。
        with closing(sqlite3.connect(database)) as db:
            db.execute("""CREATE TRIGGER interrupt_chat BEFORE UPDATE OF storyboard_interaction ON tasks
                          BEGIN SELECT RAISE(ABORT, 'disconnect'); END""")
            response = client.post(path, json=command)
            db.execute('DROP TRIGGER interrupt_chat')
        assert response.status_code == 500, response.text
        assert history()['messages'] == initial['messages']
        assert len(receipts) == before + 1
        for change in (dict(opinion='换个问题'), dict(question_id='other'), dict(draft_revision='stale'),
                       dict(action='reject', opinion=None)):
            assert client.post(path, json=dict(command, **change)).status_code == 409
        receipt = data(client.post(path, json=command))
        assert data(client.post(path, json=command)) == receipt
        reopened = history()
        assert [m['text'] for m in reopened['messages'][len(initial['messages']):]] == [OPINION, REPLY]
        assert reopened.get('pending_question') == initial.get('pending_question')
        assert len(receipts) == before + 1
        print(task, command['feedback_id'], receipt, len(receipts))
