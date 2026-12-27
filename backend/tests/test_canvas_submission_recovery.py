"""F-02: public independent canvas, actual Worker and isolated provider/storage boundaries."""
import asyncio
import json

import httpx
import pytest

from app.api.v1.routes.studio.files import router
from app.core.identity import IdentityUnavailable
from app.models.llm import Model, Provider
from app.services.task_claim import TaskClaim, maintain_queue
from app.task_worker import TaskWorker
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'mysql-first-run'], indirect=True)
@pytest.mark.parametrize('interruption', ['before-send', 'lost-response'])
async def test_canvas_restarts_without_recreating_video(runtime, image_storage, interruption):
    runtime.app.include_router(router, prefix='/files')
    async with runtime.sessions.begin() as db:
        engine = db.bind
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'video', 'kling-4.0', {}
        (await db.get(Provider, runtime.provider_id)).provider_key = 'kling'
    runtime.document['cards'][0].update(id='video', type='model.video', config={
        'ratio': '16:9', 'seconds': 5, 'resolution': '720p',
    })
    saved = await runtime.client.put(runtime.url, json={
        'request_id': 'video', 'expected_revision': 1, 'document': runtime.document,
    })
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'video'})).json()['data']
    assert preview['can_run'], preview['diagnostics']
    accepted = (await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'run', 'preview_token': preview['preview_token'],
    })).json()['data']
    task_id, = accepted['task_ids']
    calls = []

    async def reread():
        data = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
        run, = data['runs']
        assert run['id'] == accepted['run_id']
        node, = run['nodes']
        assert node['task_id'] == task_id
        return node

    def remote(request):
        calls.append((request.method, request.url.path, dict(request.url.params)))
        if request.method == 'POST':
            assert json.loads(request.content)['options']['external_task_id'] == task_id
            if interruption == 'lost-response':
                raise httpx.ReadError('accepted before disconnect')
            return httpx.Response(200, json={'data': {'id': 'original'}})
        if request.url.host == 'media.test':
            return httpx.Response(200, content=b'original video', headers={'Content-Type': 'video/mp4'})
        return httpx.Response(200, json={'data': [
            {'id': 'other', 'external_id': 'other', 'status': 'failed'},
            {'id': 'original', 'external_id': task_id, 'status': 'succeeded',
             'outputs': [{'type': 'video', 'url': 'https://media.test/out.mp4'}]},
        ]})

    class Unavailable:
        async def resolve(self, **binding):
            raise IdentityUnavailable

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as client:
        async def restart_and_tick(claim_only=False, identities=None):
            worker = TaskWorker(runtime.sessions, client=client, identity_provider=identities)
            try:
                await maintain_queue(runtime.sessions, restart=worker.worker_id)
                if claim_only:
                    claim = TaskClaim(engine, 'default', task_id, worker.worker_id, False)
                    assert await claim.recover(worker.identity_provider, worker.policy, worker.limits.execution_seconds)
                    return
                await worker.tick()
                # MySQL DATETIME 秒精度可能将 next_poll_at 舍入到下一秒，等到该轮可领取。
                if not worker.jobs:
                    await asyncio.sleep(1)
                    await worker.tick()
                assert worker.jobs
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=False)

        lost = interruption == 'lost-response'
        await restart_and_tick(claim_only=not lost)
        assert (await reread())['stage'] == ('submission_unknown' if lost else 'submitting')
        assert len(calls) == int(lost)
        await restart_and_tick(identities=Unavailable())
        assert len(calls) == int(lost)
        assert (await reread())['stage'] == ('submission_unknown' if lost else 'queued')
        await restart_and_tick()
        assert (await reread())['stage'] == 'polling', calls
        await restart_and_tick()

    assert calls == [
        ('POST', '/v1/omni-video/kling-4.0', {}),
        *([('GET', '/v1/tasks', {'external_task_ids': task_id})] if lost else []),
        ('GET', '/v1/tasks', {'task_ids': 'original'}),
        ('GET', '/out.mp4', {}),
    ]
    node = await reread()
    assert node['status'] == 'succeeded', node
    output, = node['outputs']
    assert output['available']
    detail = await runtime.client.get('/files/' + output['file_id'])
    assert detail.status_code == 200, detail.text
    assert (await reread())['outputs'] == [output]
