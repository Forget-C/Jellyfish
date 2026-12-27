"""M-04，先保存 ab 和 ac，在 bc 外发后接管，最后释放旧响应。"""
import os
import signal
from threading import Event

import pytest

from tests.isolated_mysql import TARGET_ENV
from .controlled import wait_for, workload
from .test_mysql_budget import measured
from .test_mysql_source_reclaim import state
from .test_organization_capacity import batch, independent, organize
from .test_shooting_batch import data


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
@pytest.mark.parametrize('mode', ['cross', 'same'])
def test_takeover(mode):
    release = Event()

    def delayed(request):
        assert release.wait(45)
        return independent(request)

    rounds = iter([('{"clues":[]}', 'stop'), (independent, 'stop'), (independent, 'stop'), (delayed, 'stop')])
    with workload(rounds, provider_handler=measured, mysql=True) as (client, _, calls, launch):
        task, _, _, before, _, overview = organize(client, 13600)
        path = '/api/v1/film/tasks/' + task

        def read():
            return data(client.get(path + '/result'))

        assert launch(interrupt='call-2' if mode == 'same' else 'call-4').wait(timeout=55) == 81
        assert len(calls) == (1 if mode == 'same' else 3)
        old = launch(interrupt='late' if mode == 'cross' else 'organization-reclaim')
        try:
            wait_for(old, lambda: len(calls) == 4)
            subject, owner, pending = state(task)
            saved = pending['objects']['organization']['batches']
            assert len(saved) == 2 and owner
            assert [''.join(sorted(item['scene'] for item in batch(row['request'])))
                    for row in calls[1:]] == ['ab', 'ac', 'bc']
            prior = {item['owner'] for item in pending['calls'].values() if item['status'] == 'received'}
            assert len(prior) == 1 and owner not in prior
            if mode == 'same':
                old.send_signal(signal.SIGUSR1)
                worker = old
            else:
                worker = launch()
            wait_for(worker, lambda: data(client.get(path + '/status'))['status'] == 'failed')
            frozen = read()
            opened = overview()
            print(mode, task, prior, owner, frozen['error'], frozen['usage'], flush=True)
            assert frozen['error_code'] == 'chapter_request_unknown'
            assert frozen['usage']['plan']['unavailable'] == 1
            assert opened['items'] == before and 'response' not in calls[3]
        finally:
            release.set()
        assert old.wait(timeout=15) == 82
        assert len(calls) == 4 and calls[3]['http'] == 200
        after = read()
        current, _, settled = state(task)
        assert after['usage']['stages'] == frozen['usage']['stages']
        assert after == read()
        plan = after['usage']['plan']
        print(plan)
        assert (plan['requests'], plan['input_tokens'], plan['output_tokens'], plan['unavailable']) == (4, 960, 300, 0)
        assert current == subject and overview() == opened
        assert settled['objects']['organization']['batches'] == saved
        for key in ('task_id', 'status', 'result', 'error_code'):
            assert after[key] == frozen[key]
        assert settled['calls'].keys() == pending['calls'].keys()
        late, = [item for item in settled['calls'].values() if item['status'] == 'late']
        assert late['owner'] == owner
        assert late['settled'] == dict(requests=1, input=240, output=75)


async def reclaim():
    """同一进程先接续已存批次，再在外发期间运行启动恢复。"""
    import asyncio
    import threading

    from app.services.directing.task_budget import BudgetedModel
    from app.services.task_claim import maintain_queue
    from app.task_worker import TaskWorker

    class Interrupted(BaseException):
        pass

    count = 0

    def cut(frame, event, _value):
        nonlocal count
        if event == 'call' and frame.f_code is BudgetedModel.invoke.__code__:
            count += 1
            if count == 3:
                raise Interrupted

    worker = TaskWorker()
    resume = asyncio.Event()
    asyncio.get_running_loop().add_signal_handler(signal.SIGUSR1, resume.set)
    await maintain_queue(worker.sessions, restart=worker.worker_id)
    threading.setprofile(cut)
    await worker.tick()
    first, = await asyncio.gather(*worker.jobs.values(), return_exceptions=True)
    threading.setprofile(None)
    assert isinstance(first, Interrupted)
    await maintain_queue(worker.sessions, restart=worker.worker_id)
    await worker.tick()
    job, = worker.jobs.values()
    await asyncio.wait_for(resume.wait(), 45)
    await maintain_queue(worker.sessions, restart=worker.worker_id)
    await job
