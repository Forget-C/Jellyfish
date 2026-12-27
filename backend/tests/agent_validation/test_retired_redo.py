"""U-10、H-09、R-06 在正式中断旧队列后重做，并逐场核对未知请求。"""
import asyncio
from functools import partial
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.test_execution_preflight import SOURCE as DATABASE, RESTORE, rehearsal
from tests.simplification_baseline import stop
from .controlled import provider, workload
from .lab_mysql_answers import _tool
from .lab_reply import _chat, _finished
from .shooting_baseline import SCENES, SOURCE
from .test_admission import MODEL, execute
from .test_retired_queue import replay, upgrade
from .test_shooting_card_baseline import data

CHAPTER = '/api/v1/studio/chapters/old'
DIRECTING = '/api/v1/studio/projects/old/directing/chapters/old'
TASK = '/api/v1/film/tasks/'


@pytest.mark.skipif(os.getenv('RUN_H09') != '1', reason='requires disposable Docker MySQL')
def test_retired_redo(monkeypatch):
    answer = json.dumps(dict(classifications=[dict(excerpt=SOURCE, category='剧情正文')]))
    with rehearsal() as (sql, dump, url):
        def backup():
            original = dump(DATABASE)
            sql('CREATE DATABASE ' + RESTORE)
            sql(original, RESTORE)
            assert dump(RESTORE) == original

        monkeypatch.setenv(TARGET_ENV, url)
        replies = iter([(answer, 'stop')] + [('', 'unknown')] * 2 + [
            ('实验室答复', 'stop'), _tool('read_canvas'), ('画布答复', 'stop'), ('', 'unknown')])
        snapshot = dict(analysis_order=1, agent_input=dict(raw_text='原稿'),
                        model_execution_basis=dict(model_name='retired'), request_id='submit-running')
        with workload(replies, mysql=True, initialize=partial(upgrade, latest_snapshot=snapshot, backup=backup),
                      provider_handler=provider) as (client, _, calls, launch):
            def get(path):
                return data(client.get(path))

            old = get(TASK + 'running/result')
            assert old['error_code'] == 'upgrade_interrupted'
            asyncio.run(replay(url, latest_snapshot=snapshot))
            data(client.patch(MODEL, json=dict(name='replacement', capability_profile={
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
            })))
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
            _, chat = _chat(client)
            message = dict(request_id='new-chat', text='新实验室提问')
            assert client.post(chat + '/turns', json=message).status_code == 202
            event = _finished(client, chat)[-1]
            assert event['type'] == 'turn.completed', event
            history = get(chat + '/snapshot')['history']
            assert history['messages'][-1]['content'] == '实验室答复'
            assert len(calls) == 4

            canvas = data(client.post('/api/v1/studio/generation-canvases', json=dict(name='新画布')))
            path = '/api/v1/studio/chat/sessions/canvas/' + canvas['id']
            command = dict(request_id='new-canvas', text='新画布提问', context=dict(
                draft=canvas['document'], revision=canvas['revision'], scope='canvas'))
            assert client.post(path + '/turns', json=command).status_code == 202
            event = _finished(client, path)[-1]
            assert event['type'] == 'turn.completed', event
            turn, = get(path + '/snapshot')['history']['turns']
            assert turn['reply'] == '画布答复' and turn['operation']['settled_requests'] == 2
            assert calls[-1]['request']['messages'][-1]['tool_call_id'] == 'read_canvas'
            assert len(calls) == 6

            stop(worker)
            restart = launch()
            assert client.post(chat + '/turns', json=message).status_code == 202
            assert client.post(path + '/turns', json=command).status_code == 202
            assert get(chat + '/snapshot')['history'] == history
            assert get(path + '/snapshot')['history']['turns'] == [turn]
            assert get(TASK + 'running/result') == old
            assert get(TASK + result['task_id'] + '/result') == result
            assert restart.poll() is None and len(calls) == 6

            (first, retry, a), (second, other, b) = risks
            approved = dict(retry, accept_duplicate_for_task_id=a['task_id'])
            assert client.post(first, json=dict(approved, regenerate=True)).status_code == 409
            child = execute(client, restart, client.post(first, json=approved))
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
            assert len(calls) == 7
            assert SCENES[0]['excerpt'] in json.dumps(calls[-1]['request'], ensure_ascii=False)
