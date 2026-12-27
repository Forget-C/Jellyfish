"""交互新建分镜的工具条件和指定画布首次应用。"""
import json
import shutil
from threading import Event
from time import monotonic

import pytest

from tests import worker_process
from .controlled import BACKEND, CHAPTER, task_cap, wait_for
from .storyboard_receipts import storyboard_workload
from .shooting_baseline import DIRECTING, count_updates, rss, stream_provider, update_metrics

SOURCE = '兄弟在店中交谈'


def reply(request):
    inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
    if 'storyboard_draft' in inputs:
        return json.dumps(dict(issues=[]))
    assert inputs['script_text'] == SOURCE and inputs['mode'] == 'complete'
    return json.dumps(dict(shots=[dict(id='conversation', excerpt=SOURCE)]))


@pytest.mark.parametrize('missing', [None, 'tool_results', 'tool_calling', 'method', 'capacity', 'context'])
def test_interactive_creation(missing, tmp_path, monkeypatch):
    assert not (BACKEND / '.env').exists()
    limits = task_cap(1 if missing == 'capacity' else None)
    with storyboard_workload(reply, worker_env=limits, provider_handler=stream_provider) as (client, database, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        scene = client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'],
            span=dict(start=0, end=len(SOURCE)))).raise_for_status().json()['data']
        path = DIRECTING + '/sequences/' + scene['id']
        tasks = path + '/storyboards'
        command = dict(request_id='interactive', name='店内分镜', text_model_id='model',
                       pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)
        if missing == 'method':
            shutil.copytree(BACKEND / 'app', tmp_path / 'app', ignore=shutil.ignore_patterns('__pycache__'))
            (tmp_path / 'tests').symlink_to(BACKEND / 'tests', target_is_directory=True)
            (tmp_path / 'app/assistant_skills/storyboard-creation/SKILL.md').unlink()
            monkeypatch.setattr(worker_process, 'BACKEND', tmp_path)
        elif missing == 'context':
            client.patch('/api/v1/llm/models/model', json=dict(capability_profile=dict(
                max_input_tokens=6000, tool_calling=dict(declaration='supported')))).raise_for_status()
        elif missing in ('tool_calling', 'tool_results'):
            client.patch('/api/v1/llm/models/model', json=dict(capability_profile={missing: False})).raise_for_status()
            rejected = client.post(tasks, json=command)
            assert rejected.status_code == 400 and '工具' in rejected.text, rejected.text
            assert not get(path + '/canvases')['canvases']
            client.post(path + '/canvases', json=dict(name='手工画布')).raise_for_status()
            assert not receipts
            return
        with count_updates(database) as db:
            started = monotonic()
            accepted = client.post(tasks, json=command).raise_for_status().json()['data']
            task = accepted['task_id']
            canvas = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'
            initial = get(canvas)
            assert not initial['document'].get('storyboard')
            worker = launch()
            detail = tasks + '/' + task
            wait_for(worker, lambda: get(detail)['status'] in ('failed', 'succeeded'))
            result = get(detail)
            if missing == 'context':
                assert result['status'] == 'failed' and not receipts, result
                assert get(canvas)['revision'] == initial['revision']
                return
            if missing != 'method':
                usage = get('/api/v1/film/tasks/' + task + '/result')['usage']
                assert usage['plan']['requests'] == len(receipts)
            if missing == 'capacity':
                assert len(receipts) == 1
                assert get(canvas)['revision'] == initial['revision']
                assert result['review_state'] != 'passed'
                return
            if missing == 'method':
                assert result['status'] == 'failed' and '专业技能' in result['error'], result['error']
                assert not receipts and get(canvas)['revision'] == initial['revision']
                client.post(path + '/canvases', json=dict(name='手工画布')).raise_for_status()
                return
            assert result['review_state'] == 'passed', result
            saved = get(canvas)
            assert saved['revision'] == initial['revision'] + 1
            assert saved['document']['storyboard']['task_id'] == task
            assert result['frozen_basis']['source_text'] == SOURCE
            document = saved['document']
            cards = {card['id']: card for card in document['cards']}
            shot, = document['storyboard']['shots']
            source = document['fixed_source']['card_id']
            assert cards[source]['text'] == SOURCE and shot['card_id'] in cards
            assert document['storyboard']['origins'][shot['card_id']]['sources'][0]['card_id'] == source
            application = dict(expected_revision=initial['revision'], overwrite_card_ids=[])
            original = client.post(detail + '/receipt', json=application).raise_for_status().json()['data']
            receipt = client.post(detail + '/apply', json=application).raise_for_status().json()['data']
            assert original == receipt and receipt['id'] == accepted['canvas_id']
            assert receipt['document'] == saved['document'] and receipt['revision'] == saved['revision']
            assert len(receipts) == 2
            print(task, monotonic()-started, update_metrics(db, task), rss(worker.pid), rss(launch.api_pid),
                  [(r['size'], json.dumps(r['request'], ensure_ascii=False).count(SOURCE)) for r in receipts])
            # 同一场次上另建画布属于新操作。重读原任务，累计不受新操作影响。
            second = client.post(tasks, json=dict(command, request_id='separate', name='新画布',
                basis_token=get(tasks + '/basis')['token'])).raise_for_status().json()['data']
            assert second['canvas_id'] != accepted['canvas_id']
            second_task = second['task_id']
            wait_for(worker, lambda: get(tasks + '/' + second_task)['status'] in ('failed', 'succeeded'))
            assert len(receipts) == 4
            for task_id in (task, second_task):
                assert get('/api/v1/film/tasks/' + task_id + '/result')['usage']['plan']['requests'] == 2


@pytest.mark.parametrize('changed', ['source', 'canvas'])
def test_first_application_changed_basis(changed):
    """在真实审查返回前变更原文或画布，过期启动授权不能自动或手动首存。"""
    reviewing, release = Event(), Event()

    def controlled_reply(request):
        response = reply(request)
        if json.loads(response).get('issues') == []:
            reviewing.set()
            assert release.wait(15)
        return response

    assert not (BACKEND / '.env').exists()
    with storyboard_workload(controlled_reply, provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        def edit(text):
            client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()

        edit(SOURCE)
        scene = client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'],
            span=dict(start=0, end=len(SOURCE)))).raise_for_status().json()['data']
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        accepted = client.post(tasks, json=dict(request_id='interactive', name='店内分镜', text_model_id='model',
            pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)).raise_for_status().json()['data']
        canvas = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'
        initial = get(canvas)
        detail = tasks + '/' + accepted['task_id']
        worker = launch()
        try:
            wait_for(worker, reviewing.is_set)
            if changed == 'source':
                edit('姐妹在店中交谈')
            else:
                client.put(canvas, json=dict(request_id='rename', expected_revision=initial['revision'],
                    document=dict(initial['document'], name='人工更名'))).raise_for_status()
            before = get(canvas)
        finally:
            release.set()
        wait_for(worker, lambda: get(detail)['status'] in ('failed', 'succeeded'))
        result = get(detail)
        print(accepted['task_id'], result['status'], result.get('error'), [r['size'] for r in receipts])
        assert get(canvas)['revision'] == before['revision']
        assert get(canvas)['document'] == before['document']
        assert result['candidate'] and result['error'] and result['pending_application']
        application = dict(expected_revision=initial['revision'], overwrite_card_ids=[])
        assert client.post(detail + '/apply', json=application).status_code == 409
        assert client.post(detail + '/receipt', json=application).raise_for_status().json()['data'] is None
        assert len(receipts) == 2
