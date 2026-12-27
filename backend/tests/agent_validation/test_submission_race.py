"""同号交错受理、丢失响应和换主体重放。"""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
from uuid import uuid4

from sqlalchemy import create_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from .controlled import BACKEND, CHAPTER, wait_for
from .shooting_baseline import stream_provider
from .storyboard_receipts import storyboard_workload
from .test_shooting_batch import data

QUERY = dict(project_id='project')


def competing_drafts(client, *, generation):
    raw = '红伞落地。蓝帽落地。绿鞋落地。雪花落地。'
    data(client.patch(CHAPTER, json=dict(raw_text=raw,
                expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
    scenes = [dict(id=key, title=key, selected=key != 'c', span=dict(start=i * 5, end=i * 5 + 5))
              for i, key in enumerate('abcd')]
    if generation:
        scenes[-1].update(predecessor_id='c', continuity_source='manual')
    client.headers['X-Storyboard-Window'] = str(uuid4())
    chapters = CHAPTER.removesuffix('/chapter')
    data(client.post(chapters, json=dict(id='other', project_id='project', index=2, title='另一章', raw_text=raw)))
    paths = [chapter + '/storyboard-drafts/' + str(uuid4()) for chapter in (CHAPTER, chapters + '/other', CHAPTER)]
    for path in paths:
        draft = data(client.put(path, params=QUERY, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                              stage='configure', scenes=scenes)))
        data(client.post(path + '/editor', params=QUERY, json=dict(action='open')))
    command = dict(revision=draft['revision'], request_id=str(uuid4()))
    if not generation:
        command['targets'] = {'a': None, 'b': None}
    return paths, command


def race(client, paths, command, endpoint):
    """按同稿原发、同稿重放、异章异稿顺序排队，另验同章异稿。"""
    def post(path, **changes):
        return client.post(path + endpoint, params=QUERY, json={**command, **changes})

    def submit(path, lose=False):
        if lose:
            with client.stream('POST', path + endpoint, params=QUERY, json=command, timeout=20) as response:
                assert not response.is_stream_consumed
                return response.status_code
        return client.post(path + endpoint, params=QUERY, json=command, timeout=20)

    if os.getenv(TARGET_ENV):
        from .test_mysql_edits import wait_locks
        engine = create_engine(isolated_mysql_url(os.environ[TARGET_ENV]).set(drivername='mysql+pymysql'))
        try:
            with ThreadPoolExecutor(3) as pool:
                with engine.connect() as gate:
                    gate.exec_driver_sql("SELECT id FROM model_settings FOR UPDATE")
                    futures = []
                    for target in [paths[0], paths[0], paths[1]]:
                        futures.append(pool.submit(submit, target, not futures))
                        wait_locks(gate, len(futures), 'model_settings', 'default')
                lost, replay, conflict = [future.result() for future in futures]
        finally:
            engine.dispose()
    else:
        with ThreadPoolExecutor(2) as pool:
            first = pool.submit(submit, paths[0], True)
            replay = submit(paths[0])
            lost = first.result()
        conflict = submit(paths[1])
    assert [lost, replay.status_code, conflict.status_code] == [200, 200, 409], conflict.text
    path = paths[0]
    accepted = data(post(path))
    field = 'runs' if endpoint == '/generate' else 'object_task_ids'
    assert data(replay)[field] == accepted[field]
    if field == 'object_task_ids':
        assert data(replay)['clue_tasks'] == accepted['clue_tasks']
        assert data(replay)['organization_tasks'] == accepted['organization_tasks']
    assert post(paths[2]).status_code == 409
    for other in paths[1:]:
        assert not data(client.get(other, params=QUERY))[field]
    def take(headers):
        editor = path + '/editor'
        status = data(client.post(editor, params=QUERY, headers=headers, json=dict(action='check')))
        assert not status['editable']
        taken = data(client.post(editor, params=QUERY, headers=headers, json=dict(action='take', epoch=status['epoch'])))
        assert taken['editable']

    peer = {'X-Test-Peer': '1'}
    take(peer)
    foreign = client.post(path + endpoint, params=QUERY, json=command, headers=peer)
    assert foreign.status_code == 409 and not foreign.json().get('data'), foreign.text
    take({})
    assert post(path, revision=command['revision'] + 1).status_code == 409
    changes = (dict(scene_ids=['a']), dict(confirm_continuity=True)) if field == 'runs' else (
        dict(targets={'d': None}), dict(discard_candidate_scenes=['a']))
    for change in changes:
        assert post(path, **change).status_code == 409
    return path, accepted


def test_generation_race():
    assert not (BACKEND / '.env').exists()

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=[]))
        return json.dumps(dict(shots=[dict(id='fall', excerpt=inputs['script_text'], object_ids=[])]))

    with storyboard_workload(reply, provider_handler=stream_provider, mysql=bool(os.getenv(TARGET_ENV)), competing_users=True) as sample:
        client, _, receipts, launch = sample
        paths, command = competing_drafts(client, generation=True)
        path, accepted = race(client, paths, command, '/generate')
        assert '承接' in accepted['blocked_scenes']['d']
        ids = {run['scene_id']: run['task_id'] for run in accepted['runs']}
        print(ids)
        assert ids.keys() == {'a', 'b'} and not receipts
        worker = launch()

        def read():
            return data(client.get(path, params=QUERY))['runs']

        wait_for(worker, lambda: all(run['status'] in ('failed', 'succeeded') for run in read()))
        assert {run['scene_id']: run['task_id'] for run in read() if run['review_status'] == 'passed'} == ids
        for task in ids.values():
            result = data(client.get('/api/v1/film/tasks/' + task + '/result'))
            assert result['usage']['plan']['requests'] == len(receipts) == 4


def submission_api():
    from fastapi import Header
    from app.api.identity import get_identity_provider
    from app.api.permissions import get_permission_policy
    from app.core.identity import SingleUserIdentityProvider, UserIdentity
    from app.core.permissions import ProjectAccess, SingleUserPermissionPolicy
    from app.main import app

    class Peer(SingleUserIdentityProvider):
        async def current(self):
            principal = await super().current()
            return principal.model_copy(update=dict(user=UserIdentity(user_id='peer', display_name='Peer')))

    class Collaborators(SingleUserPermissionPolicy):
        async def access_for(self, principal, project_id):
            if principal.user.user_id == 'peer' and project_id == 'project':
                return ProjectAccess.OPERATE
            if (Path.home() / 'read-only').exists() and project_id == 'project':
                return ProjectAccess.READ
            return await super().access_for(principal, project_id)

    def identity(x_test_peer: bool = Header(False)):
        return Peer() if x_test_peer else SingleUserIdentityProvider()

    app.dependency_overrides[get_identity_provider] = identity
    app.dependency_overrides[get_permission_policy] = Collaborators
    return app
