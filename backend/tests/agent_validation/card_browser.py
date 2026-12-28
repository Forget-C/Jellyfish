"""真实任务中心从确认卡和终态失败卡重连原提交。"""
from contextlib import closing
from functools import partial
import json
import sqlite3
import subprocess
from uuid import uuid4

from .controlled import BACKEND, CHAPTER, task_cap, wait_for, workload
from .test_shooting_card_baseline import DIRECTING, SOURCE, card_provider, data


def run(failed):
    front = BACKEND.parent / 'front'
    for root in (BACKEND, front):
        assert not any(f.name != '.env.example' for f in root.glob('.env*'))
    with workload(failed, worker_env=task_cap(6), provider_handler=partial(card_provider, gate=None)) as (client, database, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        created = data(client.post(tasks, json=dict(request_id='browser', name='店内分镜', text_model_id='model',
            pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)))
        task = created['task_id']
        snapshot = '/api/v1/studio/chat/sessions/storyboard/' + task + '/snapshot'
        worker = launch()
        wait_for(worker, lambda: get(tasks + '/' + task)['status'] == 'failed' or get(snapshot)['history'].get('pending_question'))
        before = len(receipts)
        path = '/api/v1/film/tasks/' + task + '/result'
        original = get(path)
        history = get(snapshot)['history']
        assert before == (1 if failed else 4)
        assert original['usage']['plan']['requests'] == before
        subprocess.run(['node', 'tests/storyboardReconnect.mjs', str(client.base_url), str(database.parent),
                        task, 'failed' if failed else 'pending'], check=True, cwd=front, timeout=100)
        assert len(receipts) == before + 1
        assert worker.poll() is None
        sent = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert sent['input'] == '为什么需要调整？'
        reopened = get(snapshot)['history']
        current = get(path)
        print(task, original['usage']['plan'], current['usage']['plan'])
        assert current['result'] == original['result']
        if failed:
            assert get(tasks + '/' + task)['status'] == 'failed'
            assert current['error'] == original['error'] == sent['card']['reason']
            assert current['usage'] == original['usage']
            assert reopened['failure'] == history['failure']
            # 仅补充独立请求计量，原回执和解释由浏览器与公开接口核对。
            with closing(sqlite3.connect(database)) as db:
                progress = json.loads(db.execute('SELECT execution_progress FROM tasks WHERE id=?', (task,)).fetchone()[0])
            (key, state), = progress['failure_feedback'].items()
            call, = state['calls'].values()
            print('failure_feedback', key, call['status'], call['settled'], call['reserved'])
            return

        question = history['pending_question']
        assert reopened['pending_question'] == question
        assert sent['card']['draft_revision'] == question['draft_revision']
        assert current['usage']['plan']['requests'] == 5
        canvas = '/api/v1/studio/generation-canvases/' + created['canvas_id'] + '?project_id=project'
        initial = get(canvas)
        data(client.put(canvas, json=dict(request_id=str(uuid4()), expected_revision=initial['revision'],
                                        document=dict(initial['document'], name='人工改稿'))))
        answer = dict(question_id=question['id'], draft_revision=question['draft_revision'], action='agree')
        response = client.post(snapshot.removesuffix('/snapshot') + '/turns/' + task + '/answer', json=answer)
        assert response.status_code == 409, response.text
        assert get(canvas)['document']['name'] == '人工改稿'
        assert get(snapshot)['history']['messages'] == reopened['messages']
        assert len(receipts) == 5


if __name__ == '__main__':
    run(False)
    run(True)
