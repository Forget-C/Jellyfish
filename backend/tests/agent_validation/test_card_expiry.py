"""在原卡解释实收后换模型，旧答复不得成为业务决定。"""
from contextlib import closing
from functools import partial
import json
import sqlite3
from pathlib import Path
from time import sleep
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .test_shooting_card_baseline import DIRECTING, SOURCE, card_provider, data


def revocable_api():
    """隔离服务只替换外部授权策略，保留真实任务和项目鉴权路径。"""
    from app.api.permissions import get_permission_policy
    from app.core.permissions import ProjectAccess, SingleUserPermissionPolicy
    from app.main import app

    class RevocablePolicy(SingleUserPermissionPolicy):
        async def access_for(self, principal, project_id):
            access = await super().access_for(principal, project_id)
            if access == ProjectAccess.OPERATE and (Path.home() / 'read-only').exists():
                return ProjectAccess.READ
            return access

    app.dependency_overrides[get_permission_policy] = RevocablePolicy
    return app


@pytest.mark.parametrize('failed', [False, True])
@pytest.mark.parametrize('case', ['model', 'refusal', 'timeout', 'resolved', 'canvas', 'revoke'])
def test_expired_feedback(failed, case):
    assert not (BACKEND / '.env').exists()

    def change_model(_request):
        client.patch('/api/v1/llm/models/model', json=dict(name='other')).raise_for_status()
        return json.dumps(dict(intent='revise'))

    def revoke(_request):
        (database.parent / 'read-only').touch()
        return json.dumps(dict(intent='revise'))

    def edit(_request):
        initial = get(canvas)
        client.put(canvas, json=dict(request_id='rename', expected_revision=initial['revision'],
            document=dict(initial['document'], name='人工更名'))).raise_for_status()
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
        'revoke': [(revoke, 'stop')],
        'canvas': [(edit, 'stop')],
        'model': [(change_model, 'stop')],
        'refusal': [('{', 'stop'), (json.dumps(dict(intent='revise')), 'refusal')],
        'resolved': [(resolve, 'stop')],
        'timeout': [(late, 'stop')],
    }
    handler = partial(card_provider, gate=None, continuation=continuation[case])
    with workload(failed, provider_handler=handler, revocable_access=case == 'revoke') as (client, database, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        accepted = data(client.post(tasks, json=dict(request_id='question', name='店内分镜', text_model_id='model',
            pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)))
        task = accepted['task_id']
        canvas = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'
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

        expected = {'refusal': ['解析', '拒绝'], 'timeout': ['超时'], 'model': [], 'resolved': [], 'canvas': [], 'revoke': []}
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
        for command in (answer, answer, dict(answer, feedback_id=str(uuid4()))):
            response = client.post(path, json=command)
            assert response.status_code == (403 if case == 'revoke' else 409), response.text
            assert len(receipts) == before + 1
            current = get(chat + '/snapshot')['history']
            if case == 'canvas':
                assert get(canvas)['document']['name'] == '人工更名'
                assert current['messages'] == history['messages']
            elif case in ('model', 'revoke'):
                assert current['messages'] == history['messages']
            elif failed:
                assert current['failed_suggestion'] == 'closed'
            else:
                assert get(detail)['status'] == 'cancelled'
        meter()
