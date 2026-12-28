"""I-03。受控成员、真实 Worker 与回环实收，正式方案从另一获准会话重读。"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from threading import Event
import json
import os
from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import stop, workload
from .controlled import CHAPTER
from .test_mysql_budget import measured
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, lookup, data


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
def test_plan_access(monkeypatch):
    from app.api.identity import current_principal
    from app.api.permissions import get_permission_policy
    from app.config import settings
    from app.core import storage
    from .image_api import ImageBucket
    from app.dependencies import get_db
    from app.main import app
    from app.task_worker import TaskWorker
    from tests.test_file_access_api import Members
    from tests.test_task_worker_access import drain

    replies = Replies()
    with workload(replies, provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        client.timeout = 30
        setup = launch()
        read, _ = setup_script(client, setup, TEXT)
        stop(setup)
        scenes = [dict(id='mill', items=[dict(id='dawn', kind='action', text=TEXT)])]
        scenes.append(dict(id='room', participants=[dict(id='left', name='林渡', object_id='lin')],
                           items=[dict(id='watch', kind='action', text='林渡递表。', participant_ids=['left'])]))
        script = dict(scenes=scenes, objects=[dict(id='lin', name='林渡', origin='manual')])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=script)))
        members = Members()
        members.tenant = 'default'
        members.user = 'editor'
        members.operate = {'project'}
        members.read = {'project'}
        engine = create_async_engine(isolated_mysql_url(os.environ[TARGET_ENV]), poolclass=NullPool)
        sessions = async_sessionmaker(engine, expire_on_commit=False)

        pause, committed, release = Event(), Event(), Event()

        async def database():
            async with sessions.begin() as db:
                yield db
            if pause.is_set():
                committed.set()
                assert release.wait(10)

        monkeypatch.setitem(app.dependency_overrides, current_principal, members.current)
        monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: members)
        monkeypatch.setitem(app.dependency_overrides, get_db, database)
        editor = TestClient(app)
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        url = path + '/direction-tasks'
        token = str(uuid4())
        save = dict(edit_token=token, name='清晨', basis_version=chapter['basis_version'])
        data(editor.put(path, json=dict(save, revision=0, video_selection=dict(model_id=None))))
        # 已授权等待解除后、领取之前失去操作资格，恢复权限和重放都不重启旧工作。
        another = CHAPTER + '/shooting-plans/' + str(uuid4())
        data(editor.put(another, json=dict(save, name='接续', revision=0)))
        wait = dict(edit_token=token, request_id=str(uuid4()), revision=1, storyboard=True,
                    target='room', wait_for_scene='mill')
        waiting = data(editor.post(another + '/direction-tasks', json=wait))['task_id']
        source = dict(id=str(uuid4()), item_ids=['dawn'], picture='空厂', technique='全景', intent='交代场地', duration=4)
        data(editor.put(another, json=dict(save, name='接续', revision=1, add_shot=source)))
        status = f'/api/v1/film/tasks/{waiting}/status'
        assert data(editor.get(status))['stage'] == 'queued'
        worker = TaskWorker(sessions, identity_provider=members, policy=members)
        members.operate.clear()
        asyncio.run(drain(worker))
        members.operate.add('project')
        assert data(editor.get(f'/api/v1/film/tasks/{waiting}/result'))['error_code'] == 'task_access_denied'
        assert data(editor.post(another + '/direction-tasks', json=wait))['task_id'] == waiting
        asyncio.run(drain(worker))
        assert len(receipts) == 1

        bucket = ImageBucket()
        monkeypatch.setattr(settings, 's3_bucket_name', 'isolated-images')
        monkeypatch.setattr(storage, '_build_s3_client', lambda: bucket)
        image = BytesIO()
        Image.new('RGB', (2, 2), 'white').save(image, format='PNG')
        files = '/api/v1/studio/files/'
        file_id = data(editor.post(files + 'upload', data=dict(project_id='project'),
                                   files={'file': ('front.png', image.getvalue(), 'image/png')}))['id']
        design = dict(scene_id='room', object_id='script:lin', purposes=['subject'], members=[], relations=[],
                      reference_file_id=file_id, reference_note='体态')
        data(editor.put(path, json=dict(save, revision=1, object_design=design)))
        initial = data(client.get(path))
        locations = data(client.get(files + file_id))['plan_locations']
        assert len(locations) == 1
        body = dict(edit_token=token, request_id=str(uuid4()), revision=2, storyboard=True, target='mill')
        members.operate.clear()
        assert editor.post(url, json=body).status_code == 403
        members.operate.add('project')
        task = data(editor.post(url, json=body))['task_id']
        members.operate.clear()
        asyncio.run(drain(worker))
        members.operate.add('project')
        result = data(editor.get(f'/api/v1/film/tasks/{task}/result'))
        assert result['error_code'] == 'task_access_denied', result
        assert data(editor.post(url, json=body))['task_id'] == task
        asyncio.run(drain(worker))
        assert len(receipts) == 1 and data(client.get(path)) == initial

        shot = dict(item_ids=['dawn'], picture='晨光下空厂', sound='远处一声汽笛', intent='以声衬静',
                    technique='固定全景留白', duration=4)

        def withdraw(request):
            members.operate.clear()
            return lookup(request)

        replies.queue.append((withdraw, 'tool_calls'))
        task = data(editor.post(url, json=dict(body, request_id=str(uuid4()))))['task_id']
        asyncio.run(drain(worker))
        members.operate.add('project')
        result = data(editor.get(f'/api/v1/film/tasks/{task}/result'))
        print(task, result['error_code'], result.get('usage'), len(receipts))
        assert result['status'] == 'failed' and not result.get('result'), result
        assert len(receipts) == 2 and data(client.get(path)) == initial
        assert result['error_code'] == 'task_access_denied'
        usage = result['usage']['stages']['initial']
        assert (usage['requests'], usage['input_tokens'], usage['output_tokens']) == (1, 240, 75)

        def after_lookup(request):
            feedback = request['messages'][-1]
            assert feedback['role'] == 'tool' and TEXT in feedback['content']
            members.operate.clear()
            return json.dumps(dict(shots=[shot]))

        replies.queue.extend([(lookup, 'tool_calls'), (after_lookup, 'stop')])
        task = data(editor.post(url, json=dict(body, request_id=str(uuid4()))))['task_id']
        asyncio.run(drain(worker))
        members.operate.add('project')
        result = data(editor.get(f'/api/v1/film/tasks/{task}/result'))
        print(task, result['error_code'], result.get('usage'), len(receipts))
        assert result['status'] == 'failed' and not result.get('result'), result
        assert len(receipts) == 4 and data(client.get(path)) == initial
        usage = result['usage']['plan']
        assert (usage['requests'], usage['tools'], usage['input_tokens'], usage['output_tokens']) == (3, 1, 720, 225)
        assert result['error_code'] == 'task_access_denied'
        assert result['usage']['stages']['tool']['requests'] == 1

        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop'),
                              ('{"findings":[]}', 'stop')])
        task = data(editor.post(url, json=dict(body, request_id=str(uuid4()))))['task_id']
        asyncio.run(drain(worker))
        receipt = f'/api/v1/film/tasks/{task}/result'
        candidate = data(editor.get(receipt))
        assert candidate['status'] == 'succeeded', candidate
        assert candidate['result']['shots'] == [shot]
        adopt = dict(save, revision=2, adopt_draft=task)
        members.operate.clear()
        assert editor.put(path, json=adopt).status_code == 403
        assert data(client.get(path)) == initial

        for tenant, user, project in [('default', 'peer', 'other'), ('other', 'editor', 'project'),
                                      ('default', 'editor', 'other')]:
            members.tenant, members.user = tenant, user
            members.operate = members.read = {project}
            for denied in [editor.get(path), editor.get(receipt), editor.get(files + file_id),
                           editor.put(path, json=adopt)]:
                assert denied.status_code in (403, 404), denied.text
                assert TEXT not in denied.text and shot['picture'] not in denied.text
        members.tenant = 'default'
        members.operate = {'project'}
        assert data(editor.get(receipt)) == candidate
        assert data(client.get(path)) == initial
        from .test_mysql_edits import hold_chapter
        from .lab_mysql_answers import _blocked
        with ThreadPoolExecutor(1) as pool:
            with hold_chapter() as gate:
                pending = pool.submit(editor.put, path, json=adopt)
                with gate.connection.driver_connection.cursor() as cursor:
                    _blocked(cursor, 1)
                members.operate.clear()
            assert pending.result().status_code == 403
            assert data(client.get(path)) == initial
            members.operate.add("project")
            pause.set()
            pending = pool.submit(editor.put, path, json=adopt)
            try:
                assert committed.wait(10)
                members.operate.clear()
                assert data(client.get(path))["shots"][0]["picture"] == shot["picture"]
            finally:
                release.set()
            saved = data(pending.result())
        assert saved['shots'][0]['picture'] == shot['picture']
        assert data(client.get(path)) == saved and len(receipts) == 7
        assert data(client.get(files + file_id))['plan_locations'] == locations
        assert client.delete(files + file_id).status_code == 409
        usage = candidate['usage']['plan']
        assert (usage['requests'], usage['input_tokens'], usage['output_tokens']) == (6, 1440, 450)
        print(task, usage)
