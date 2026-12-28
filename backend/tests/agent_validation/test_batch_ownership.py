"""两份独立章史沿用一次选章授权，逐笔核对真实 Worker 实收。"""
from contextlib import closing
from hashlib import sha256
import json
import sqlite3
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from tests.simplification_baseline import stop, workload, wait_for
from .receipt_audit import audited_workload
from .controlled import provider
from .test_identity_clues import PEOPLE, lookup

BASE = '/api/v1/studio/chapters/'
URL = BASE + 'analysis-batches?project_id=project'
NAMES = ('林渡', '沈宁')


def seed(client, database):
    from app.models.studio_projects import Chapter, ChapterHistory

    engine = create_engine(f'sqlite:///{database}')
    with Session(engine) as db:
        for index, name in enumerate(NAMES, 2):
            person = client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=name, kind='person'))).raise_for_status().json()['data']
            local = dict(id=str(uuid4()), name=name, excerpt=name, start=0, end=2, reason='正在招手', attributes=dict(kind='person'))
            state = dict(identity_reading=dict(identities=[local]), project_matches=[dict(owner=local['id'],
                         project_identity_id=person['id'], needs_review=True)])
            content = dict(raw_text=name + '正在招手。', understanding=state)
            key = f'chapter{index}'
            db.add(Chapter(id=key, title=name, project_id='project', index=index, **content))
            db.add(ChapterHistory(chapter_id=key, content=content))
        db.commit()
    engine.dispose()


def answer(request):
    name, = [name for name in NAMES if name in str(request)]
    row = dict(name=name, unit=1, excerpt=name, reason='正在招手', attributes=dict(kind='person'))
    return json.dumps(dict(identities=[row]))


@pytest.mark.parametrize('mode', ['default', 'normal', 'changed', 'limited'])
def test_shared_operation(mode):
    run_shared_operation(mode)


def run_shared_operation(mode, endpoint=None):
    def query(request):
        name, = [name for name in NAMES if name in str(request)]
        return lookup(dict(name=name, project=True), dict(name='未选身份', project=True))[0]

    replies = iter([(query, 'tool_calls'), (answer, 'stop')] * 2)
    limit = {'default': 144, 'limited': 3}.get(mode, 4)
    env = {} if mode == 'default' else dict(tighten=json.dumps(dict(operation=dict(requests=limit))))
    run = audited_workload if mode == "limited" else workload
    with run(replies, api_env=endpoint, worker_env={**(endpoint or {}), **env}, provider_handler=provider) as (client, database, receipts, launch):
        seed(client, database)
        questions = client.get(BASE + 'project-impacts?project_id=project').raise_for_status().json()['data']
        assert len(questions) == 2
        body = dict(request_id=str(uuid4()), questions=questions)
        accepted = client.post(URL, json=body)
        assert accepted.status_code == 201, accepted.text
        second = next(r for r in accepted.json()['data'] if r['questions'][0]['name'] == NAMES[1])

        def control(pause):
            client.post(BASE + 'analysis-batches/control?project_id=project', json=dict(
                batch_id=body['request_id'], revisions={second['task_id']: int(not pause)}, pause=pause
            )).raise_for_status()

        control(True)
        worker = launch()

        def read():
            return client.get(URL).raise_for_status().json()['data']

        wait_for(worker, lambda: any(r['status'] in ('failed', 'succeeded') for r in read()))
        stop(worker)
        assert len(receipts) == 2 and any(r['stop'] == 'paused' for r in read())
        first = next(r for r in read() if r['task_id'] != second['task_id'])
        assert first['status'] == 'succeeded' and first['findings']
        control(False)
        if mode == 'changed':
            edited = client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=1,
                identity_id=second['questions'][0]['project_identity_id'],
                attributes=dict(display_name='沈某', kind='person')))
            assert edited.is_success, edited.text
        worker = launch()
        wait_for(worker, lambda: all(r['status'] in ('failed', 'succeeded') for r in read()))
        rows = read()
        print([(r['task_id'], r['status'], r['failure'], r['findings']) for r in rows], len(receipts))
        expected = {'changed': 2, 'limited': 3}.get(mode, 4)
        complete = mode in ('default', 'normal')
        assert len(rows) == 2 and len(receipts) == expected
        assert client.post(URL, json=body).json()['data'] == rows
        owners = set()
        with closing(sqlite3.connect(database)) as db:
            for row in rows:
                name = row['questions'][0]['name']
                selected = name == NAMES[0]
                count = 2 if selected else expected - 2
                if selected or complete:
                    assert row['status'] == 'succeeded' and name in str(row['findings'])
                    assert row['draft_id']
                else:
                    assert row['status'] == 'failed' and not row['draft_id']
                    if mode == 'changed':
                        assert '依据已变化' in str(row['unresolved'])
                    else:
                        assert row['stop'] == 'batch' and not row['retryable']
                assert row['chapter_usage']['used']['requests'] == count
                assert row['batch_usage']['used']['requests'] == expected
                assert row['batch_usage']['remaining']['requests'] == limit - expected
                progress, user, tenant, target = db.execute(
                    'SELECT execution_progress, initiator_user_id, tenant_id, target_id FROM tasks WHERE id=?',
                    (row['task_id'],)).fetchone()
                assert (user, tenant) == ('admin', 'default')
                state = json.loads(progress)
                if selected:
                    assert state['chapter']['operation_usage']['requests'] == expected
                    assert row['findings'] == first['findings']
                requests = [item['request'] for item in receipts if name in str(item)]
                assert len(requests) == count
                if count == 2:
                    tool = requests[-1]['messages'][-1]
                    assert tool['role'] == 'tool' and '超出批次范围' in str(tool) and '批次已确认依据' in str(tool)
                    assert row['chapter_usage']['used']['tools'] == 1
                for request, call in zip(requests, state.get('calls', {}).values(), strict=True):
                    owners.add(call['owner'])
                    assert call['operation'] == first['task_id']
                    assert call['scope'] == [f'{target}:0:7'] and call['status'] == 'received'
                    payload = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode()
                    assert sha256(payload).hexdigest() == call['digest']
        assert len(owners) == (1 if mode == 'changed' else 2)
        assert rows[0]['batch_usage']['used']['tools'] == (2 if complete else 1)
        if complete:
            save = dict(request_id=first['task_id'], expected_basis_version=first['basis_version'],
                        draft_analysis=dict(task_id=first['task_id'], draft_id=first['draft_id']))
            foreign = BASE + second['questions'][0]['chapter_id']
            before = client.get(foreign).raise_for_status().json()['data']
            assert client.patch(foreign, json=save).status_code == 409
            chapter = BASE + first['questions'][0]['chapter_id']
            saved = client.patch(chapter, json=save).raise_for_status().json()['data']
            assert client.patch(chapter, json=save).json()['data'] == saved
            assert client.patch(foreign, json=save).status_code == 409
            assert client.get(foreign).json()['data'] == before
        assert len(receipts) == expected
        return [row['task_id'] for row in rows]
