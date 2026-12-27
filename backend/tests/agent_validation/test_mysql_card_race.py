"""原卡的决定可以在解释外发前或实收后生效。每例使用独立空库。"""
from concurrent.futures import ThreadPoolExecutor
from functools import partial
import json
import os
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy import create_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import stop
from .controlled import BACKEND, CHAPTER, wait_for, workload
from .test_mysql_edits import hold_chapter, wait_locks
from .test_shooting_card_baseline import SOURCE, card_provider, data
from .test_storyboard_wait import workbench_run

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


def verify_charge(task, group, feedback):
    """业务判定用公开重读。仅补查原调用计量。"""
    engine = create_engine(isolated_mysql_url(os.environ[TARGET_ENV]).set(drivername='mysql+pymysql'))
    try:
        with engine.connect() as db:
            progress = json.loads(db.exec_driver_sql(
                'SELECT execution_progress FROM tasks WHERE id=%s', (task,)).scalar_one())
        call, = progress[group][feedback]['calls'].values()
        print(task, feedback, call['status'], call['settled'], call['reserved'])
        assert call['status'] == 'success' and call['settled']['requests'] == 1
    finally:
        engine.dispose()


@pytest.mark.parametrize('case', ['before', 'during', 'cancel'])
def test_choice(case):
    assert not (BACKEND / '.env').exists()
    received, release = Event(), Event()

    def reply(_request):
        received.set()
        assert release.wait(12)
        return json.dumps(dict(intent='revise'))

    handler = partial(card_provider, gate=None, continuation=[(reply, 'stop')])
    with workload(False, provider_handler=handler, mysql=True) as (client, _, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        task, read, path = workbench_run(client)
        worker = launch()
        wait_for(worker, lambda: read()[1].get('pending_question'))
        stop(worker)
        question = read()[1]['pending_question']
        choice = dict(question_id=question['id'], draft_revision=question['draft_revision'], action='reject')
        answer = dict(choice, action='opinion', opinion='请改为站立交谈。', feedback_id=str(uuid4()))
        with ThreadPoolExecutor(2) as pool:
            if case == 'before':
                with hold_chapter() as gate:
                    first = pool.submit(client.post, path, json=choice)
                    wait_locks(gate, 1)
                    late = pool.submit(client.post, path, json=answer)
                    wait_locks(gate, 2)
                decision = data(first.result())
            else:
                late = pool.submit(client.post, path, json=answer, timeout=20)
                try:
                    assert received.wait(6), late.result().text
                    assert client.post(path, json=answer).status_code == 409
                    if case == 'cancel':
                        client.post('/api/v1/film/tasks/' + task + '/cancel', json={}).raise_for_status()
                    else:
                        decision = data(client.post(path, json=choice))
                finally:
                    release.set()
            response = late.result()
            assert response.status_code == 409, response.text
        assert client.post(path, json=answer).status_code == 409
        assert client.post(path, json=dict(choice, action='agree')).status_code == 409
        status, history = read()
        assert not history.get('pending_question'), history
        if case == 'cancel':
            assert status == 'cancelled'
        else:
            assert data(client.post(path, json=choice)) == decision
            assert status == 'queued'
            assert history['messages'][-1]['answered_question'] == question
            assert '拒绝建议' in history['messages'][-1]['text']
        assert len(receipts) == (4 if case == 'before' else 5)
        print(case, task, status, len(receipts))
        if case != 'before':
            verify_charge(task, 'confirmation_feedback', answer['feedback_id'])


def test_retry():
    """失败原卡等待解释时，另一窗口按原修订确认局部修复。"""
    from .controlled import provider
    from .test_failure_card_retry import stream
    from .test_shooting_card_baseline import DIRECTING

    assert not (BACKEND / '.env').exists()
    received, release = Event(), Event()

    def reply(_request):
        received.set()
        assert release.wait(12)
        return json.dumps(dict(intent='revise'))

    shot = dict(id='conversation', excerpt=SOURCE, designs=[dict(
        id='blocking', topic='blocking', object_id='brothers',
        fields=dict(position=dict(state='proposal', text='保持原地交谈。')))])
    draft = dict(missed_objects=[dict(id='brothers', kind='character', name='兄弟', excerpt='兄弟')], shots=[shot])
    fixed = dict(draft, shots=[dict(shot, object_ids=['brothers'])])
    responses = [stream(draft), stream('保留问题'), (reply, 'stop'), stream(fixed), stream(dict(issues=[]))]
    with workload(iter(responses), provider_handler=provider, mysql=True) as (client, _, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        task = data(client.post(tasks, json=dict(request_id='interactive', name='店内分镜', text_model_id='model',
            pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)))['task_id']
        detail = tasks + '/' + task
        chat = '/api/v1/studio/chat/sessions/storyboard/' + task
        worker = launch()
        wait_for(worker, lambda: get(detail)['status'] == 'failed')
        stop(worker)
        failure = get(chat + '/snapshot')['history']['failure']
        revision = get(detail + '/retry/basis')['basis']['token']
        answer = dict(question_id=task, draft_revision=revision, feedback_id=str(uuid4()),
                      action='opinion', opinion='请立即修复，仅补齐兄弟出镜关联。')
        path = chat + '/turns/' + task + '/answer'
        retry = dict(request_id=str(uuid4()), basis_token=revision, correction_notes='补齐兄弟关联。')
        with ThreadPoolExecutor(1) as pool:
            late = pool.submit(client.post, path, json=answer, timeout=20)
            try:
                assert received.wait(6), late.result().text
                assert client.post(path, json=answer).status_code == 409
                child = data(client.post(detail + '/retry', json=retry))['task_id']
                assert data(client.post(detail + '/retry', json=retry))['task_id'] == child
            finally:
                release.set()
            response = late.result()
            assert response.status_code == 409, response.text
        assert len(receipts) == 3
        verify_charge(task, 'failure_feedback', answer['feedback_id'])
        target = tasks + '/' + child
        worker = launch()
        wait_for(worker, lambda: get(target)['status'] in ('failed', 'succeeded'))
        result = get(target)
        assert result['status'] == 'succeeded' and result['review_state'] == 'passed', result
        assert result['retry_of_task_id'] == task
        assert client.post(path, json=answer).status_code == 409
        assert client.post(detail + '/retry', json=dict(retry, request_id=str(uuid4()))).status_code == 409
        assert data(client.post(detail + '/retry', json=retry))['task_id'] == child
        assert get(detail)['status'] == 'failed'
        assert get(chat + '/snapshot')['history']['failure'] == failure
        assert len(receipts) == 5
        print(task, child, len(receipts))
