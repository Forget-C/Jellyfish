"""章节单场提取的公开回执与接管额度。"""
import asyncio
from hashlib import sha256
import json
from uuid import uuid4

import pytest


async def seed_reference(database):
    from PIL import Image
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models.studio import FileItem, Prop, PropImage

    if database is None:
        import os
        from pathlib import Path
        from tempfile import gettempdir
        from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
        url = isolated_mysql_url(os.environ[TARGET_ENV])
        assert url.host == '127.0.0.1'
        image = Path(gettempdir()) / (url.database + '.png')
    else:
        url = f'sqlite+aiosqlite:///{database}'
        image = database.parent / 'manual.png'
    Image.new('RGB', (8, 8), 'blue').save(image)
    engine = create_async_engine(url)
    try:
        async with async_sessionmaker(engine).begin() as db:
            db.add(Prop(tenant_id='default', id='manual', project_id='project', name='手工道具'))
            db.add(FileItem(tenant_id='default', owner_user_id='admin', id='blue', type='image',
                            name=image.name, storage_key=image.name, content_type='image/png',
                            size_bytes=image.stat().st_size))
            await db.flush()
            db.add(PropImage(prop_id='manual', file_id='blue', view_angle='FRONT', is_primary=True))
    finally:
        await engine.dispose()


@pytest.mark.parametrize('target', ['storyboard_objects', 'directing_sequence'])
def test_single_scene_limits_on_reclaim(target):
    from app.models.task import Task
    from app.services.directing.task_budget import BudgetExceeded, ChapterBudget

    task = Task(id='single', kind='directing_object_extract', target_type=target,
                target_id='scene', input_snapshot={'extraction_limits': dict(requests=9, seconds=200)},
                execution_progress={'objects_basis': 'accepted'} if target == 'directing_sequence' else None)
    task.execution_state = {'budget_usage': {'requests': 4}}
    budget = ChapterBudget.for_task(task, 600)
    assert (budget.requests, budget.limit_seconds) == (5, 120)
    budget.start_request(['修正'])
    with pytest.raises(BudgetExceeded, match='请求次数已达上限'):
        budget.start_request(['再次推理'])
    task.execution_state = {'used_seconds': 120}
    with pytest.raises(TimeoutError):
        ChapterBudget.for_task(task, 600).start_request(['超时'])
    task.input_snapshot['extraction_limits'] = dict(requests=2, seconds=60)
    budget = ChapterBudget.for_task(task, 45)
    assert (budget.requests, budget.limit_seconds) == (2, 45)


@pytest.mark.parametrize('selected', [True, False])
def test_scene_extraction_delivery(selected):
    from .controlled import BACKEND, CHAPTER, provider, workload
    from tests.simplification_baseline import wait_for

    assert not (BACKEND / '.env').exists()
    other = '异地山谷。'
    line = '少年与老年的林渡在镜中对望。'
    voice = '周宁通过终端提到阿明。'
    raw = other + line + voice
    people = [dict(id=key, name=name, excerpt=name, start=raw.index(name), end=raw.index(name) + 2,
                   source='manual', mentioned_only=key == 'ming')
              for key, name in [('lin', '林渡'), ('zhou', '周宁'), ('ming', '阿明')]]
    scenes = [dict(id='a', title='山谷', selected=False, span=dict(start=0, end=len(other))),
              dict(id='b', title='镜中', selected=True, span=dict(start=len(other), end=len(raw)))]
    person = dict(kind='character', name='林渡', excerpt=line, local_group='lin', appearance_kind='age')
    rows = [dict(person, appearance_name='少年'), dict(person, appearance_name='老年'),
            dict(person, appearance_name='老年', description='白发'),
            dict(kind='prop', name='镜子', excerpt=line),
            dict(kind='character', name='周宁', excerpt=voice, voice_device='终端'),
            dict(kind='prop', name='终端', excerpt=voice)]
    responses = [dict(objects=rows)] if selected else [
        dict(objects=rows[:4], issues=[dict(kind='missing', indices=[], excerpt=voice, reason='补语音与设备')]),
        dict(objects=rows[4:])]
    replies = [([({'content': json.dumps(reply)}, 'stop')], 'chunks') for reply in responses]
    with workload(iter(replies), provider_handler=provider) as (client, database, receipts, launch):
        asyncio.run(seed_reference(database))

        def data(response):
            assert response.is_success, response.text
            return response.json()['data']

        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')
        data(client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=people,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                             stage='configure', scenes=scenes)))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=query, json=dict(action='open')))
        edit = dict(revision=draft['revision'], scene_id='b', scope='object', object_id='new',
                    choices={'new': 'manual'}, expected_images={'new': 'blue'},
                    object_kind='prop', object_action='add', object_name='手工道具')
        draft = data(client.put(path + '/context', params=query, json=edit))
        manual, = draft['contexts']['b']['objects']
        assert manual['manual_scene_id'] == 'b'
        assert (manual['asset_id'], manual['image_file_id']) == ('manual', 'blue')
        lin, zhou, ming = draft['production_suggestions']['b']
        assert ming['role'] == '仅被谈论'
        body = dict(revision=draft['revision'], request_id=str(uuid4()), targets={'b': None})
        if selected:
            body.update(suggestion_ids={'b': [lin['id']]})
        accepted = data(client.post(path + '/object-batch', params=query, json=body))
        task = accepted['object_task_ids']['b']
        url = '/api/v1/film/tasks/' + task
        worker = launch()
        wait_for(worker, lambda: data(client.get(url + '/status'))['status'] in {'failed', 'succeeded'})
        outcome = data(client.get(url + '/result'))
        print(task, outcome['usage'])
        assert outcome['status'] == 'succeeded', outcome
        assert len(receipts) == outcome['usage']['plan']['requests'] == len(responses)
        assert outcome['usage']['plan']['corrections'] == (0 if selected else 1)
        for request in receipts:
            inputs = json.loads(request['request']['messages'][-1]['content'])
            assert inputs['script_text'] == line + voice and other not in str(inputs)
            assert inputs.get('known_mentions', []) == ([] if selected else [lin, zhou, ming])
            assert inputs.get('production_suggestions', []) == ([lin] if selected else [])
        objects = outcome['result']['objects']
        assert [item['name'] for item in objects] == ['林渡', '林渡'] + ([] if selected else ['镜子', '周宁', '终端'])
        assert len({item['id'] for item in objects}) == len(objects)
        assert objects[1]['description'] == '白发'
        assignments = outcome['result']['assignments']
        young, old = (assignments[row['id']] for row in objects[:2])
        assert young['story'] == old['story'] and young['appearance'] != old['appearance']
        assert [young['name'], old['name']] == ['少年', '老年']
        assert [row['excerpt'] for row in objects[:2]] == (['林渡'] if selected else [line]) * 2
        if not selected:
            assert '语音角色' in objects[3]['description']
        reopened = data(client.get(path, params=query))
        assert reopened['object_task_ids'] == {'b': task}
        assert reopened['expired_reference_ids'] == []
        assert reopened['contexts']['b']['objects'] == [manual]
        options = data(client.get(path + '/objects', params=dict(query, scene_id='b')))
        assert options['candidate_task_id'] == task
        assert {row['id'] for row in options['candidates']} == {row['id'] for row in objects}
        assert data(client.get(url + '/result'))['result'] == outcome['result']
        assert len(receipts) == len(responses)
