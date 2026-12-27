"""从独立工作台打开原卡，交互任务由仍在用的公开 API 发起。"""
from functools import partial
import json
import subprocess
import sys

from .controlled import BACKEND, CHAPTER, provider, wait_for, workload
from .test_confirmation_revision import revision_responses
from .test_failure_card_retry import failure_responses, stream
from .test_shooting_card_baseline import DIRECTING, SOURCE, card_provider, data


def run(kind):
    front = BACKEND.parent / 'front'
    for root in (BACKEND, front):
        assert not any(f.name != '.env.example' for f in root.glob('.env*'))
    if kind == 'report':
        return check_report(front)
    failed = kind == 'failed'
    correction = '两人靠窗站立交谈。'
    answers = [(json.dumps(dict(intent=intent, reply=reply)), 'stop') for intent, reply in [
        ('answer', '核对交谈时的站位。'), ('clarify', '请说明要调整的站位。')]]
    answers.extend(revision_responses(correction, False)[1:] if kind == 'modify' else [stream('保留原草案。')])
    handler = provider if failed else partial(card_provider, gate=None, continuation=answers)
    if failed:
        # 浏览器先询问再明确修复，API 对照另测将询问误判成修改。
        answers = failure_responses(False)
        answers[2] = (json.dumps(dict(intent='answer', reply='可以补齐关联。')), 'stop')
    with workload(iter(answers) if failed else False, provider_handler=handler) as (client, db, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        path = DIRECTING + '/sequences/' + scene['id']
        canvas = data(client.post(path + '/canvases', json=dict(name='原工作台')))
        tasks = path + '/storyboards'
        created = data(client.post(tasks, json=dict(request_id='browser', name='店内分镜', text_model_id='model',
            pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)))
        task = created['task_id']
        snapshot = '/api/v1/studio/chat/sessions/storyboard/' + task + '/snapshot'
        worker = launch()
        wait_for(worker, lambda: get(tasks + '/' + task)['status'] == 'failed' or get(snapshot)['history'].get('pending_question'))
        original = get(snapshot)['history']
        impact = '' if failed else original['pending_question']['impact']
        url = f"projects/project/chapters/chapter/sequences/{scene['id']}/canvas-workbench?canvas={canvas['id']}"
        subprocess.run(['node', 'tests/storyboardReconnect.mjs', str(client.base_url), str(db.parent),
                        task, kind, url, impact], check=True, cwd=front, timeout=150)
        events = json.loads((db.parent / 'answers.json').read_text())
        target = events[-1]['turn_id']
        detail = tasks + '/' + target
        wait_for(worker, lambda: get(detail)['status'] in ('succeeded', 'failed'))
        result = get(detail)
        history = get(snapshot)['history']
        print(kind, task, target, result['status'], result['review_state'], len(receipts), flush=True)
        assert [event['turn_id'] for event in events[:-1]] == [task] * (1 if failed else 2)
        if failed:
            assert task != target and result['retry_of_task_id'] == task
            assert get(tasks + '/' + task)['status'] == 'failed'
            assert history['failure'] == original['failure']
            assert len(receipts) == 6
        else:
            assert task == target and not history.get('pending_question')
            assert any(m.get('answered_question') == original['pending_question'] for m in history['messages'])
            if kind == 'reject':
                assert any('拒绝建议' in m['text'] for m in history['messages'])
                assert len(receipts) == 7
                return
            assert len(receipts) == 11
            saved = get('/api/v1/studio/generation-canvases/' + created['canvas_id'] + '?project_id=project')
            assert correction in json.dumps(saved['document'], ensure_ascii=False)
            print('saved', saved['revision'])
        assert result['status'] == 'succeeded' and result['review_state'] == 'passed'


def check_report(front):
    draft = dict(shots=[dict(id='conversation', excerpt=SOURCE)])
    passed = dict(issues=[])
    replies = iter(map(stream, [draft, passed, draft, passed, passed]))
    with workload(replies, provider_handler=provider) as (client, db, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        path = DIRECTING + '/sequences/' + scene['id']
        tasks = path + '/storyboards'
        created = data(client.post(tasks, json=dict(request_id='first', name='店内分镜', text_model_id='model',
            pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)))
        worker = launch()
        task = created['task_id']
        wait_for(worker, lambda: get(tasks + '/' + task)['status'] == 'succeeded')
        canvas_id = created['canvas_id']
        canvas = '/api/v1/studio/generation-canvases/' + canvas_id + '?project_id=project'
        saved = get(canvas)
        assert saved['document']['storyboard']['task_id'] == task and saved['revision'] == 1
        target = path + '/canvases/' + canvas_id
        other = data(client.post(target + '/storyboards', json=dict(request_id='again', mode='faithful',
                     text_model_id='model', pending_modality='video')))['task_id']
        wait_for(worker, lambda: get(tasks + '/' + other)['status'] in ('failed', 'succeeded'))
        assert get(tasks + '/' + other)['pending_application'] and get(canvas) == saved
        url = f"projects/project/chapters/chapter/sequences/{scene['id']}/canvas-workbench?canvas={canvas_id}"
        subprocess.run(['node', 'tests/workbenchReport.mjs', str(client.base_url), str(db.parent), url],
                       check=True, cwd=front, timeout=120)
        report = get(target + '/continuity-check')
        print('report', task, other, report['task_id'], len(receipts))
        assert report['review_state'] == 'passed' and report['candidate']['base_revision'] == saved['revision']
        assert get(canvas)['document']['storyboard']['task_id'] == other
        assert get(canvas)['revision'] == saved['revision'] + 1 and len(receipts) == 5


if __name__ == '__main__':
    for case in sys.argv[1:] or ['modify', 'failed', 'reject', 'report']:
        run(case)
