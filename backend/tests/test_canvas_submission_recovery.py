"""F-02 / F-03 / F-04: public independent canvas, actual Worker and isolated provider/storage boundaries."""
import asyncio
import json

import httpx
import pytest
from sqlalchemy import event
from sqlalchemy.exc import OperationalError

from app.core import storage
from app.core.contracts.storage import StorageFailure
from app.models.generation_canvas import CanvasResultSet

from app.api.v1.routes.studio.files import router
from app.core.identity import IdentityUnavailable
from app.models.task import Task
from app.models.llm import Model, Provider
from app.services.task_claim import TaskClaim, maintain_queue
from app.task_worker import TaskWorker
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'mysql-first-run'], indirect=True)
@pytest.mark.parametrize('interruption', ['before-send', 'remaining-time', 'lost-response', 'cancel-in-flight', 'unsupported', 'poll', 'download', 'save', 'publish', 'failed'])
async def test_canvas_restarts_without_recreating_video(runtime, image_storage, interruption, monkeypatch):
    unsupported = interruption == 'unsupported'
    runtime.app.include_router(router, prefix='/files')
    async with runtime.sessions.begin() as db:
        engine = db.bind
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'video', 'kling-3.0' if unsupported else 'kling-4.0', {}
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
    original = {'request_id': 'run', 'preview_token': preview['preview_token']}
    if engine.dialect.name == 'mysql':
        # Race two request IDs and their retries. Recover the winner independently by receipt.
        rival = {**original, 'request_id': 'rival'}
        commands = [original, rival, original, rival]
        replies = await asyncio.gather(*(runtime.client.post(runtime.url + '/runs', json=item) for item in commands))
        assert sorted(reply.status_code for reply in replies) == [200, 200, 409, 409]
        winners = [item for item, reply in zip(commands, replies) if reply.status_code == 200]
        assert winners[0] == winners[1]
        original = winners[0]
        for reply in replies:
            if reply.status_code == 409:
                assert reply.json()['detail']['code'] == 'RUN_SCOPE_BUSY'
        accepted = (await runtime.client.post(runtime.url + '/run-receipt', json=original)).json()['data']
        assert all(reply.json()['data'] == accepted for reply in replies if reply.status_code == 200)
    else:
        accepted = (await runtime.client.post(runtime.url + '/runs', json=original)).json()['data']
    task_id, = accepted['task_ids']
    calls = []

    async def reread():
        assert (await runtime.client.post(runtime.url + '/run-receipt', json=original)).json()['data'] == accepted
        data = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
        run, = data['runs']
        assert run['id'] == accepted['run_id']
        node, = run['nodes']
        assert node['task_id'] == task_id
        return node

    async def remote(request):
        calls.append((request.method, request.url.path, dict(request.url.params)))
        if request.method == 'POST':
            if interruption == 'remaining-time':
                # 首次领取仅有三秒。新 Worker 默认窗口更长，但不能等到这份迟到回执。
                await asyncio.sleep(5)
            if unsupported:
                raise httpx.ReadError('accepted without lookup')
            assert json.loads(request.content)['options']['external_task_id'] == task_id
            if interruption == 'cancel-in-flight':
                stopped = await runtime.client.post(runtime.url + '/runs/' + accepted['run_id'] + '/cancel')
                assert stopped.status_code == 200, stopped.text
                assert (await reread())['stage'] == 'cancelling'
                raise httpx.ReadError('response lost after local cancellation')
            if interruption == 'lost-response':
                raise httpx.ReadError('accepted before disconnect')
            return httpx.Response(200, json={'data': {'id': 'original'}})
        if request.url.host == 'media.test':
            if interruption == 'download' and len(calls) == 3:
                raise httpx.ReadError('download interrupted')
            return httpx.Response(200, content=b'original video', headers={'Content-Type': 'video/mp4'})
        if interruption == 'poll' and len(calls) == 2:
            raise httpx.ReadError('query interrupted')
        return httpx.Response(200, json={'data': [
            {'id': 'other', 'external_id': 'other', 'status': 'failed'},
            {'id': 'original', 'external_id': task_id, 'status': 'failed' if interruption == 'failed' else 'succeeded',
             'outputs': [{'type': 'video', 'url': 'https://media.test/out.mp4'}]},
        ]})

    class Unavailable:
        async def resolve(self, **binding):
            raise IdentityUnavailable

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as client:
        first_window = None

        async def restart_and_tick(claim_only=False, identities=None, idle=False):
            nonlocal first_window
            worker = TaskWorker(runtime.sessions, client=client, identity_provider=identities)
            try:
                await maintain_queue(runtime.sessions, restart=worker.worker_id)
                if claim_only:
                    claim = TaskClaim(engine, 'default', task_id, worker.worker_id, False)
                    seconds = 3 if interruption == 'remaining-time' else worker.limits.execution_seconds
                    assert await claim.recover(worker.identity_provider, worker.policy, seconds)
                    async with runtime.sessions() as db:
                        claimed = await db.get(Task, task_id)
                        window = claimed.started_at, claimed.deadline_at
                        assert all(window)
                        if first_window is None:
                            first_window = window
                        else:
                            assert window == first_window
                    return
                await worker.tick()
                if idle:
                    assert not worker.jobs
                    return
                # MySQL DATETIME 秒精度可能将 next_poll_at 舍入到下一秒，等到该轮可领取。
                if not worker.jobs:
                    await asyncio.sleep(1)
                    await worker.tick()
                assert worker.jobs
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=False)

        if interruption in ('poll', 'download', 'save', 'publish', 'failed'):
            await restart_and_tick()
            assert (await reread())['stage'] == 'polling'
            upload = storage.upload_file

            async def interrupted_upload(**kwargs):
                await upload(**kwargs)
                raise StorageFailure('upload acknowledgement lost')

            def interrupted_publish(*_):
                raise OperationalError(None, None, OSError('publication interrupted'))

            if interruption == 'publish':
                event.listen(CanvasResultSet, 'before_insert', interrupted_publish)
            try:
                with monkeypatch.context() as patch:
                    if interruption == 'save':
                        patch.setattr(storage, 'upload_file', interrupted_upload)
                    await restart_and_tick()
            finally:
                if interruption == 'publish':
                    event.remove(CanvasResultSet, 'before_insert', interrupted_publish)
            node = await reread()
            if interruption == 'failed':
                assert node['status'] == 'failed' and node['error_message']
                await restart_and_tick(idle=True)
                assert len(calls) == 2 and not image_storage
                return
            assert node['stage'] == ('polling' if interruption == 'poll' else 'saving'), node
            if interruption != 'poll':
                assert '不会重新生成' in node['error_message']
            if interruption in ('save', 'publish'):
                assert image_storage[f'generated/{task_id}/0'][0] == b'original video'
            await asyncio.sleep(16 if interruption == 'poll' else 5)
            await restart_and_tick()
            query = ('GET', '/v1/tasks', {'task_ids': 'original'})
            download = ('GET', '/out.mp4', {})
            assert calls == [
                ('POST', '/v1/omni-video/kling-4.0', {}), query,
                *([query] if interruption == 'poll' else []),
                *([download, query] if interruption == 'download' else []), download,
            ]
            node = await reread()
            assert node['status'] == 'succeeded', node
            output, = node['outputs']
            assert output['available']
            detail = (await runtime.client.get('/files/' + output['file_id'])).json()['data']
            usages = [(u['project_id'], u['usage_kind']) for u in detail['usages']]
            assert usages == [(None, 'canvas_history')]
            assert image_storage[f'generated/{task_id}/0'][0] == b'original video'
            assert (await reread())['outputs'] == [output]
            return

        lost = interruption not in ('before-send', 'remaining-time')
        await restart_and_tick(claim_only=not lost)
        if interruption == 'cancel-in-flight':
            assert (await reread())['stage'] == 'tracking_stopped'
            fresh = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'video'})).json()['data']
            assert fresh['duplicate_charge_task_id'] == task_id
            await restart_and_tick(idle=True)
            assert len(calls) == 1
            return
        assert (await reread())['stage'] == ('submission_unknown' if lost else 'submitting')
        assert len(calls) == int(lost)
        if unsupported:
            async def submit(command):
                return await runtime.client.post(runtime.url + '/runs', json=command)

            assert '可能已收费' in (await reread())['error_message']
            assert (await submit(original)).json()['data'] == accepted
            await restart_and_tick(idle=True)
            assert (await reread())['stage'] == 'submission_unknown'
            stopped = await runtime.client.post(runtime.url + '/runs/' + accepted['run_id'] + '/cancel')
            assert stopped.status_code == 200, stopped.text
            assert (await reread())['stage'] == 'tracking_stopped'
            assert (await submit(original)).json()['data'] == accepted
            fresh = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'video'})).json()['data']
            assert fresh['duplicate_charge_task_id'] == task_id
            batch = await runtime.client.post(runtime.url + '/run-selection', json=[{
                'request_id': 'batch', 'card_id': 'video', 'preview_token': fresh['preview_token'],
            }])
            assert batch.json()['data'][0]['status'] == 'blocked', batch.text
            retry = {'request_id': 'new', 'preview_token': fresh['preview_token']}
            assert (await submit(retry)).status_code == 409
            key = 'acknowledge_duplicate_charge_for_task_id'
            assert (await submit({**retry, key: 'unrelated'})).status_code == 409
            await restart_and_tick(idle=True)
            assert len(calls) == 1
            assert (await submit({**original, 'request_id': 'stale', key: task_id})).status_code == 409
            retry[key] = task_id
            response = await submit(retry)
            assert response.status_code == 200, response.text
            second = response.json()['data']
            assert second['task_ids'] != [task_id]
            assert (await submit(retry)).json()['data'] == second
            await restart_and_tick()
            assert [method for method, *_ in calls] == ['POST', 'POST']
            runs = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']
            by_task = {n['task_id']: n for run in runs for n in run['nodes']}
            assert by_task[task_id]['stage'] == 'tracking_stopped'
            assert by_task[second['task_ids'][0]]['basis'][key] == task_id
            return
        if interruption == 'before-send':
            await restart_and_tick(claim_only=True)
        await restart_and_tick(identities=Unavailable())
        assert len(calls) == int(lost)
        assert (await reread())['stage'] == ('submission_unknown' if lost else 'queued')
        await restart_and_tick()
        if interruption == 'remaining-time':
            assert (await reread())['stage'] == 'submission_unknown'
            assert calls == [('POST', '/v1/omni-video/kling-4.0', {})]
            return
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
