"""H-09、R-06 在正式中断旧队列后重做，并逐场核对未知请求。"""
from functools import partial
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.test_execution_preflight import rehearsal
from .controlled import provider, workload
from .shooting_baseline import SCENES, SOURCE
from .test_admission import MODEL, execute
from .test_retired_queue import upgrade
from .test_shooting_card_baseline import data

CHAPTER = '/api/v1/studio/chapters/old'
DIRECTING = '/api/v1/studio/projects/old/directing/chapters/old'
TASK = '/api/v1/film/tasks/'


@pytest.mark.skipif(os.getenv('RUN_H09') != '1', reason='requires disposable Docker MySQL')
def test_retired_redo(monkeypatch):
    answer = json.dumps(dict(classifications=[dict(excerpt=SOURCE, category='剧情正文')]))
    with rehearsal() as (_, _, url):
        monkeypatch.setenv(TARGET_ENV, url)
        replies = iter([(answer, 'stop')] + [('', 'unknown')] * 3)
        snapshot = dict(analysis_order=1, agent_input=dict(raw_text='原稿'),
                        model_execution_basis=dict(model_name='retired'), request_id='submit-running')
        with workload(replies, mysql=True, initialize=partial(upgrade, latest_snapshot=snapshot),
                      provider_handler=provider) as (client, _, calls, launch):
            def get(path):
                return data(client.get(path))

            old = get(TASK + 'running/result')
            assert old['error_code'] == 'upgrade_interrupted'
            data(client.patch(MODEL, json=dict(name='replacement')))
            data(client.patch(CHAPTER, json=dict(
                raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
            assert not calls
            worker = launch()
            path = CHAPTER + '/analysis/tasks'
            body = dict(request_id=str(uuid4()))
            blocked = client.post(path, json=body)
            assert blocked.status_code == 409 and '费用未知' in blocked.text, blocked.text
            body['followup'] = dict(task_id='running', intent='reanalyze_with_new_budget')
            accepted = client.post(path, json=body)
            assert accepted.is_success, accepted.text
            result = execute(client, worker, accepted)
            assert result['status'] == 'succeeded', result
            assert get(CHAPTER)['source_classifications'][0]['excerpt'] == SOURCE
            assert result['task_id'] != 'running' and result['result']['budget']['operation']['used']['requests'] == 1
            assert len(calls) == 1 and calls[0]['request']['model'] == 'replacement'
            assert json.loads(calls[0]['request']['messages'][-1]['content'])['raw_text'] == SOURCE
            assert get(TASK + 'running/result') == old

            risks = []
            for index, scene in enumerate(SCENES):
                start = SOURCE.index(scene['excerpt'])
                sequence = data(client.post(DIRECTING + '/sequences', json=dict(
                    title=scene['title'], position=index, source_version=get(DIRECTING)['source_version'],
                    span=dict(start=start, end=start + len(scene['excerpt'])))))
                path = DIRECTING + '/sequences/' + sequence['id'] + '/storyboards'
                basis = get(path + '/basis')
                assert basis['source_text'] == scene['excerpt']
                command = dict(request_id=str(uuid4()), name=scene['title'], text_model_id='model',
                               pending_modality='video', basis_token=basis['token'], interactive=True)
                unknown = execute(client, worker, client.post(path, json=command))
                assert unknown['error_code'] == 'chapter_request_unknown', unknown
                detail = path + '/' + unknown['task_id']
                retry = dict(request_id=str(uuid4()), basis_token=get(detail + '/retry/basis')['basis']['token'])
                risks.append((detail + '/retry', retry, unknown))
                for target, body in [(detail + '/retry', retry), (path, dict(command, request_id=str(uuid4())))]:
                    denied = client.post(target, json=body)
                    assert denied.status_code == 409 and '重复计费' in denied.text, denied.text

            assert len(calls) == 3
            (first, retry, a), (second, other, b) = risks
            approved = dict(retry, accept_duplicate_for_task_id=a['task_id'])
            assert client.post(first, json=dict(approved, regenerate=True)).status_code == 409
            child = execute(client, worker, client.post(first, json=approved))
            assert child['usage']['plan']['requests'] == 2
            assert data(client.post(first, json=approved))['task_id'] == child['task_id']
            assert client.post(first, json=dict(approved, request_id=str(uuid4()))).status_code == 409
            for body in [other, dict(other, accept_duplicate_for_task_id=a['task_id'])]:
                assert client.post(second, json=body).status_code == 409
            for original, count in [(a, 2), (b, 1)]:
                reread = get(TASK + original['task_id'] + '/result')
                assert reread['usage']['plan']['requests'] == count
                for key in ('status', 'error_code', 'error', 'result'):
                    assert reread[key] == original[key]
            assert len(calls) == 4
            assert SCENES[0]['excerpt'] in json.dumps(calls[-1]['request'], ensure_ascii=False)
