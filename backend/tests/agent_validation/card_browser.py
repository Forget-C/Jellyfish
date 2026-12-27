"""真实任务中心从确认卡和终态失败卡重连原提交。"""
from functools import partial
import subprocess

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .test_shooting_card_baseline import DIRECTING, SOURCE, card_provider, data


def run(failed):
    front = BACKEND.parent / 'front'
    for root in (BACKEND, front):
        assert not any(f.name != '.env.example' for f in root.glob('.env*'))
    with workload(failed, provider_handler=partial(card_provider, gate=None)) as (client, database, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        task = data(client.post(tasks, json=dict(request_id='browser', name='店内分镜', text_model_id='model',
            pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)))['task_id']
        snapshot = '/api/v1/studio/chat/sessions/storyboard/' + task + '/snapshot'
        worker = launch()
        wait_for(worker, lambda: get(tasks + '/' + task)['status'] == 'failed' or get(snapshot)['history'].get('pending_question'))
        before = len(receipts)
        subprocess.run(['node', 'tests/storyboardReconnect.mjs', str(client.base_url), str(database.parent),
                        task, 'failed' if failed else 'pending'], check=True, cwd=front, timeout=100)
        assert len(receipts) == before + 1
        assert worker.poll() is None


if __name__ == '__main__':
    run(False)
    run(True)
