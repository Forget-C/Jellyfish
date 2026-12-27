"""章节多场生成的受理、累计、重放和交付边界。"""
import asyncio
from hashlib import sha256
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, task_cap, wait_for, workload
from .shooting_baseline import stream_provider
from .test_shooting_batch import data
from .test_shooting_single import seed_reference


@pytest.mark.parametrize('limit', [1, None])
def test_selected_storyboards(limit):
    assert not (BACKEND / '.env').exists()
    lines = dict(a='镜1：伞。', b='蓝帽落地。', c='绿鞋落地。', d='雪花落地。')
    raw = ''.join(lines.values())
    sent = []

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=[]))
        sent.append(inputs)
        return json.dumps(dict(shots=[dict(id='fall', excerpt=inputs['script_text'],
                                           object_ids=[item['id'] for item in inputs['objects']])]))

    with workload(reply, worker_env=task_cap(limit), provider_handler=stream_provider) as (client, database, receipts, launch):
        asyncio.run(seed_reference(database))
        data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        scenes = [dict(id=key, title=key, selected=key != 'c', span=dict(start=i * 5, end=i * 5 + 5))
                  for i, key in enumerate(lines)]
        scenes[0]['shooting_strategy'] = 'original'
        scenes[-1].update(predecessor_id='c', continuity_source='manual')
        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')
        draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                             stage='configure', scenes=scenes)))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=query, json=dict(action='open')))
        note = dict(revision=draft['revision'], scene_id='a', scope='note', note='保持伞面朝上')
        draft = data(client.put(path + '/context', params=query, json=note))
        edit = dict(revision=draft['revision'], scene_id='b', scope='object', object_id='new',
                    choices={'new': 'manual'}, expected_images={'new': 'blue'},
                    object_kind='prop', object_action='add', object_name='手工道具')
        draft = data(client.put(path + '/context', params=query, json=edit))
        manual, = draft['contexts']['b']['objects']
        assert manual['image_file_id'] == 'blue'
        command = dict(revision=draft['revision'], request_id=str(uuid4()))

        def submit():
            return data(client.post(path + '/generate', params=query, json=command))

        def read():
            return data(client.get(path, params=query))

        accepted = submit()
        assert '承接' in accepted['blocked_scenes']['d']
        ids = {run['scene_id']: run['task_id'] for run in accepted['runs']}
        assert ids.keys() == {'a', 'b'}
        worker = launch()
        wait_for(worker, lambda: all(run['status'] in ('failed', 'succeeded') for run in read()['runs']))
        first, second = sorted(sent, key=lambda item: item['source_start'])
        assert first['script_text'] == lines['a'] and first['original_shots'] == [lines['a']]
        assert first['shooting_notes'][0]['text'] == '保持伞面朝上' and not first['objects']
        assert second['script_text'] == lines['b'] and not second['shooting_notes']
        obj, = second['objects']
        assert obj['id'] == manual['id'] and obj['name'] == '手工道具'
        assert len(receipts) == (2 if limit else 4)
        for run in submit()['runs']:
            assert ids[run['scene_id']] == run['task_id']
            usage = data(client.get('/api/v1/film/tasks/' + run['task_id'] + '/result'))['usage']
            assert usage['plan']['requests'] == len(receipts)
            if not limit:
                assert run['candidate_revision'] and run['review_status'] == 'passed', run
        assert not data(client.get(CHAPTER + '/canvases', params=query))['items']
        if limit:
            command = dict(revision=read()['revision'], request_id=str(uuid4()), scene_id='a', retry_task_id=ids['a'])
            retry = next(run['task_id'] for run in submit()['runs'] if run['scene_id'] == 'a')
            assert retry != ids['a']
            wait_for(worker, lambda: all(run['status'] in ('failed', 'succeeded') for run in read()['runs']))
            result = next(run for run in submit()['runs'] if run['scene_id'] == 'a')
            assert result['review_status'] == 'passed', result
            assert len(receipts) == 3 and len(sent) == 2
            assert data(client.get('/api/v1/film/tasks/' + retry + '/result'))['usage']['plan']['requests'] == 3
