"""M-06 在提供方实收后撤销原发起人的项目许可。"""
from hashlib import sha256
import json
import os
from pathlib import Path
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from .controlled import CHAPTER, wait_for, workload
from .shooting_baseline import stream_provider
from .test_shooting_batch import data
from .test_submission_race import QUERY

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='需要独立 MySQL')


async def revocable_worker():
    from app.core.permissions import ProjectAccess, SingleUserPermissionPolicy
    from app.task_worker import TaskWorker

    class ProjectPolicy(SingleUserPermissionPolicy):
        async def access_for(self, principal, project_id):
            if (Path.home() / 'withdrawn').exists():
                return ProjectAccess.NONE
            return await super().access_for(principal, project_id)

    await TaskWorker(policy=ProjectPolicy()).run()


@pytest.mark.parametrize('early', [True, False])
def test_wait_recheck(early):
    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=[]))
        source = inputs['script_text']
        if early:
            (launch.root / 'withdrawn').touch()
        visible = dict(state='proposal', text=source, excerpt=source)
        return json.dumps(dict(shots=[dict(id='move', excerpt=source, visible_result=visible)]))

    with workload(reply, mysql=True, competing_users=True, provider_handler=stream_provider) as sample:
        client, _, receipts, launch = sample
        raw = '起身。挥手。'
        data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        scenes = [dict(id='a', title='甲', selected=True, span=dict(start=0, end=3)),
                  dict(id='b', title='乙', selected=True, span=dict(start=3, end=6), predecessor_id='a')]
        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        draft = data(client.put(path, params=QUERY, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                             stage='configure', scenes=scenes)))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=QUERY, json=dict(action='open')))
        command = dict(revision=draft['revision'], request_id=str(uuid4()))
        accepted = data(client.post(path + '/generate', params=QUERY, json=command))
        assert accepted['waiting_scene_ids'] == ['b']
        task = '/api/v1/film/tasks/' + accepted['runs'][0]['task_id']
        worker = launch(interrupt='revocable-project')
        wait_for(worker, lambda: data(client.get(task + '/status'))['status'] in ('failed', 'succeeded'))
        outcome = data(client.get(task + '/result'))
        saved = data(client.get(path, params=QUERY))
        assert outcome['usage']['plan']['requests'] == len(receipts)
        assert saved['waiting_scene_ids'] == ['b']
        if early:
            assert '资格已失效' in outcome['error']
        assert outcome['status'] == ('failed' if early else 'succeeded')
        assert len(receipts) == (1 if early else 2)
        assert [run['scene_id'] for run in saved['runs']] == ['a']
        if not early:
            (launch.root / 'read-only').touch()
            assert client.post(path + '/generate', params=QUERY, json=command).status_code == 403
            peer = {'X-Test-Peer': '1', 'X-Storyboard-Window': str(uuid4())}
            editor = path + '/editor'
            status = data(client.post(editor, params=QUERY, headers=peer, json=dict(action='check')))
            taken = data(client.post(editor, params=QUERY, headers=peer, json=dict(action='take', epoch=status['epoch'])))
            assert taken['editable']
            confirm = dict(revision=saved['revision'], request_id=str(uuid4()), scene_id='b', confirm_continuity=True,
                           continuity=dict(scene_id='a', task_id=saved['runs'][0]['task_id'], text='起身。'))
            (launch.root / 'read-only').unlink()
            for headers in ({}, peer):
                response = client.post(path + '/generate', headers=headers, params=QUERY, json=confirm)
                assert response.status_code == 409, response.text
            reopened = data(client.get(path, params=QUERY))
            assert reopened['runs'] == saved['runs'] and reopened['waiting_scene_ids'] == ['b']
            assert len(receipts) == 2


@pytest.mark.parametrize('access', ['edit', 'deny'])
def test_asset(access):
    from functools import partial
    from itertools import repeat
    from tests.simplification_baseline import USAGE
    from .controlled import provider
    from .test_admission import execute

    base = '/api/v1/studio/entities/prop'
    path = base + '/local'

    def reply(_request):
        data(client.patch(path, json=dict(name='新名')))
        suggestion = dict(field='prop_type', value='怀表', source='explicit', evidence='怀表')
        return json.dumps(dict(suggestions=[suggestion], issues=[]))

    with workload(repeat((reply, 'stop')), mysql=True, provider_handler=partial(provider, usage=USAGE)) as sample:
        client, _, receipts, launch = sample
        for key, project in [('local', 'project'), ('library', None)]:
            data(client.post(base, json=dict(id=key, name='同名', project_id=project)))
        before = data(client.get(base + '/library'))
        body = dict(request_id='analysis', description='怀表', context='钟楼')
        accepted = client.post(path + '/analysis/tasks', json=body)
        if access == 'deny':
            result = execute(client, launch(interrupt='withdrawn'), accepted)
            assert result['status'] == 'failed' and result['error_code'] == 'task_access_denied', result
            assert not receipts
            assert data(client.get(path))['name'] == '同名'
            assert data(client.get(base + '/library')) == before
            return
        result = execute(client, launch(), accepted)
        assert result['status'] == 'succeeded', result['error']
        assert result['metadata']['asset_changed'] is True
        assert result['result']['suggestions'][0]['value'] == '怀表'
        stage, = result['usage']['stages'].values()
        assert (stage['requests'], stage['input_tokens'], stage['output_tokens']) == (1, 120, 30)
        assert data(client.post(path + '/analysis/tasks', json=body))['reused']
        assert data(client.get(path))['name'] == '新名'
        assert data(client.get(base + '/library')) == before
        assert len(receipts) == 1
