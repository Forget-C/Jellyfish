"""章节与工作台从原入口重读同一问题，无法恢复时不等待。"""
from functools import partial
from hashlib import sha256
from uuid import uuid4

import pytest

from tests.simplification_baseline import stop
from .controlled import BACKEND, CHAPTER, task_cap, wait_for
from .storyboard_receipts import storyboard_workload
from .test_shooting_card_baseline import DIRECTING, SOURCE, card_provider, data


def chapter_run(client):
    path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
    params = dict(project_id='project')
    draft = data(client.put(path, params=params, json=dict(revision=0, source_version=sha256(SOURCE.encode()).hexdigest(),
        stage='configure', scenes=[dict(id='a', title='店内', selected=True, span=dict(start=0, end=len(SOURCE)))])))
    client.headers['X-Storyboard-Window'] = str(uuid4())
    data(client.post(path + '/editor', params=params, json=dict(action='open')))
    accepted = data(client.post(path + '/generate', params=params, json=dict(revision=draft['revision'], request_id=str(uuid4()))))

    def read():
        run, = data(client.get(path, params=params))['runs']
        return run['status'], run.get('history') or {}

    task = accepted['runs'][0]['task_id']
    return task, read, path + '/tasks/' + task + '/answer?project_id=project'


def workbench_run(client):
    scene = data(client.post(DIRECTING + '/sequences', json=dict(
        title='店内', position=0, source_version=data(client.get(DIRECTING))['source_version'], span=dict(start=0, end=len(SOURCE)))))
    tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
    task = data(client.post(tasks, json=dict(request_id='question', name='店内分镜', text_model_id='model',
        pending_modality='video', basis_token=data(client.get(tasks + '/basis'))['token'], interactive=True)))['task_id']

    def read():
        status = data(client.get(tasks + '/' + task))['status']
        return status, data(client.get('/api/v1/studio/chat/sessions/storyboard/' + task + '/snapshot'))['history']

    return task, read, '/api/v1/studio/chat/sessions/storyboard/' + task + '/turns/' + task + '/answer'


@pytest.mark.parametrize('start', [workbench_run, chapter_run])
@pytest.mark.parametrize('limit', [4, None])
def test_wait_for_decision(start, limit):
    assert not (BACKEND / '.env').exists()
    with storyboard_workload(False, worker_env=task_cap(limit), provider_handler=partial(card_provider, gate=None, follow_up=True)) as (client, _, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        task, read, answer = start(client)
        worker = launch()
        wait_for(worker, lambda: read()[0] in ('failed', 'succeeded') or read()[1].get('pending_question'))
        status, history = read()
        assert len(receipts) == 4

        def result():
            return data(client.get('/api/v1/film/tasks/' + task + '/result'))

        if limit:
            assert not history.get('pending_question')
            assert status in ('failed', 'succeeded')
            retained = result()
            assert retained['result']['review_draft']['shots'][0]['excerpt'] == SOURCE
            reason = retained['error'] or retained['result']['decision_reason']
            assert '上限' in reason
            return
        question = history['pending_question']
        assert question['id'] and question['draft_revision'] and question['shot_ids'] == ['conversation']
        assert '交谈站位矛盾' in question['evidence'] and question['impact'] == '镜头 1'
        assert question['suggestion'] == '两人面对面坐在桌旁。'
        usage = result()['usage']['plan']
        assert usage['requests'] == 4
        stop(worker)
        other, check, _ = (chapter_run if start == workbench_run else workbench_run)(client)
        worker = launch()
        wait_for(worker, lambda: check()[0] in ('succeeded', 'failed') or check()[1].get('pending_question'))
        assert check()[0] == 'succeeded' and not check()[1].get('pending_question')
        assert data(client.get('/api/v1/film/tasks/' + other + '/result'))['result']['review_state'] == 'passed'
        assert read() == (status, history)
        assert result()['usage']['plan'] == usage
        stop(worker)
        decision = dict(question_id=question['id'], draft_revision=question['draft_revision'], action='agree')
        data(client.post(answer, json=decision))
        queued, answered = read()
        assert queued == 'queued' and not answered.get('pending_question')
        assert answered['messages'][-1]['answered_question'] == question
        data(client.post(answer, json=decision))
        assert read() == (queued, answered)
        assert len(receipts) == 6
