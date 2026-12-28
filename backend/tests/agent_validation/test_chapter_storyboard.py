"""章节多场生成的受理、累计、重放和交付边界。"""
import asyncio
from hashlib import sha256
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, task_cap, wait_for
from .storyboard_receipts import storyboard_workload
from .shooting_baseline import stream_provider
from .test_shooting_batch import data
from .test_shooting_single import seed_reference


@pytest.mark.parametrize('limit', [1, None])
def test_selected_storyboards(limit):
    selected_storyboards(limit)


def selected_storyboards(limit, timing=None, endpoint=None):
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

    with storyboard_workload(reply, api_env=endpoint, worker_env={**(endpoint or {}), **task_cap(limit)},
                             provider_handler=stream_provider,
                             mysql=bool(timing), interrupt_delivery=timing) as (client, database, receipts, launch):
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
        if not limit:
            def deliver(**changes):
                return client.post(path + '/deliver', params=query, json={**delivery, **changes})

            delivery = dict(revision=read()['revision'], task_ids=list(ids.values()), canvas_id=accepted['canvas_id'])
            assert deliver().status_code == 409  # d 尚未就绪
            for scene in scenes:
                scene['selected'] = scene['id'] == 'b'
            data(client.put(path, params=query, json=dict(revision=read()['revision'], scenes=scenes,
                stage='configure', source_version=sha256(raw.encode()).hexdigest())))
            delivery.update(revision=read()['revision'], task_ids=[ids['b']])
            assert deliver(task_ids=list(ids.values())).status_code == 409
            assert deliver(canvas_id=str(uuid4())).status_code == 409
            if timing:
                interrupted = deliver()
                print(ids['b'], timing, interrupted.status_code, len(receipts))
                assert interrupted.status_code == 500
                if timing == 'before':
                    assert not data(client.get(CHAPTER + '/canvases', params=query))['items']
                    assert read()['revision'] == delivery['revision']
            if timing != 'after':
                assert deliver().is_success  # 丢弃首个响应正文
            checked = data(client.post(path + '/delivery-check', params=query, json=delivery))
            assert checked['delivered_tasks'] == {'b': ids['b']}
            canvas = '/api/v1/studio/generation-canvases/' + accepted['canvas_id']
            saved = data(client.get(canvas, params=query))
            document = saved['document']
            assert [s['task_id'] for s in document['fixed_source']['delivery']['scenes']] == [None, ids['b'], None, None]
            assert any(card.get('file_id') == 'blue' for card in document['cards'])
            source = data(client.get('/api/v1/film/tasks/' + ids['b'] + '/result'))['result']['document']
            shot, = [card for card in document['cards'] if card['type'] == 'direction.shot']
            original = next(card for card in source['cards'] if card['id'] == shot['id'])
            assert shot['visible_result'] == original['visible_result']
            document['name'] = '交付后手动更名'
            edited = data(client.put(canvas, params=query, json=dict(request_id='rename',
                          expected_revision=saved['revision'], document=document)))
            assert edited['revision'] > saved['revision']
            receipt = data(deliver())
            assert receipt['canvas_id'] == accepted['canvas_id'] and receipt['revision'] == saved['revision']
            assert data(client.get(canvas, params=query))['document'] == document
            other = data(client.get('/api/v1/film/tasks/' + ids['a'] + '/result'))
            assert other['result']['document']['storyboard']['task_id'] == ids['a']
            assert len(data(client.get(CHAPTER + '/canvases', params=query))['items']) == 1
            assert len(receipts) == 4
        if limit:
            command = dict(revision=read()['revision'], request_id=str(uuid4()), scene_id='a', retry_task_id=ids['a'])
            retry = next(run['task_id'] for run in submit()['runs'] if run['scene_id'] == 'a')
            assert retry != ids['a']
            wait_for(worker, lambda: all(run['status'] in ('failed', 'succeeded') for run in read()['runs']))
            result = next(run for run in submit()['runs'] if run['scene_id'] == 'a')
            # 触限重试沿用原场次额度，不能替用户追加一次复核。
            assert result['status'] == 'failed' and result['review_status'] != 'passed', result
            assert len(receipts) == len(sent) == 2
            retried = data(client.get('/api/v1/film/tasks/' + retry + '/result'))
            assert retried['error_code'] == 'chapter_budget_exhausted'
        return ids


@pytest.mark.parametrize('action', ['repair', 'reject', 'pending'])
def test_storyboard_backfill(action):
    backfill(action)


def backfill(action, timing=None):
    assert not (BACKEND / '.env').exists()
    first, second = '蓝帽落地。', '红伞沾满雨滴。'
    raw = first + second + '红伞收起。'
    sent = []

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        sent.append(inputs)
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=[]))
        return json.dumps(dict(
            missed_objects=[dict(id='hat', name='蓝帽', kind='prop', excerpt=first),
                            dict(id='umbrella', name='红伞', kind='prop', excerpt=second, importance='required'),
                            dict(id='drops', name='雨滴', kind='prop', excerpt=second, importance='detail')],
            shots=[dict(id='fall', excerpt=first, object_ids=[inputs['objects'][0]['id']]),
                   dict(id='rain', excerpt=second, object_ids=['umbrella'])]))

    with storyboard_workload(reply, provider_handler=stream_provider, mysql=bool(timing)) as (client, database, receipts, launch):
        asyncio.run(seed_reference(database))
        data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')

        def read():
            return data(client.get(path, params=query))

        scene = dict(id='a', title='雨天', selected=True, span=dict(start=0, end=12))
        other = dict(id='b', title='天晴', selected=False, span=dict(start=12, end=len(raw)))
        draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                             stage='configure', scenes=[scene, other])))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=query, json=dict(action='open')))
        edit = dict(revision=draft['revision'], scene_id='a', scope='object', object_id='new',
                    choices={'new': 'manual'}, expected_images={'new': 'blue'},
                    object_kind='prop', object_action='add', object_name='蓝帽')
        draft = data(client.put(path + '/context', params=query, json=edit))
        manual, = draft['contexts']['a']['objects']
        if action == 'pending':
            edit.update(revision=draft['revision'], scene_id='b', object_name='红伞')
            draft = data(client.put(path + '/context', params=query, json=edit))
        data(client.post(path + '/generate', params=query, json=dict(revision=draft['revision'], request_id=str(uuid4()))))
        worker = launch(interrupt='formal-repair-' + timing if timing else None)

        def finished():
            return read()['runs'][0]['status'] in ('failed', 'succeeded')

        wait_for(worker, finished)
        original, = read()['runs']
        print(original['task_id'], len(receipts))
        assert original['status'] == 'succeeded', original
        existing, missed = original['backfill']
        assert existing['member_id'] == manual['id']
        options = data(client.get(path + '/objects', params={**query, 'scene_id': 'a'}))
        candidate, = options['candidates']
        assert candidate['id'] == missed['member_id'] and candidate['backfill_task_id'] == original['task_id']
        assert candidate['excerpt'] == second and candidate['span'] == dict(start=5, end=12)
        assert missed['excerpt'] == second and missed['shot_ids'] == ['rain'] and not missed['choice']
        assert read()['contexts']['a']['objects'] == [manual]

        def choose(choice):
            command = dict(revision=read()['revision'], task_id=original['task_id'], action='backfill',
                           missed_id='umbrella', backfill_choice=choice)
            return data(client.post(path + '/revise', params=query, json=command))

        if action == 'pending':
            command = dict(revision=read()['revision'], task_ids=[original['task_id']], canvas_id=read()['canvas_id'])
            blocked = client.post(path + '/deliver', params=query, json=command)
            assert blocked.status_code == 409 and '必要引用' in blocked.text, blocked.text
            assert read()['runs'] == [original]
            assert not data(client.get(CHAPTER + '/canvases', params=query))['items']
            assert len(receipts) == 2

        if action != 'repair':
            if action == 'reject':
                choose('reject')
            assert len(receipts) == 2
            command = dict(revision=read()['revision'], task_id=original['task_id'], action='scene')
            data(client.post(path + '/revise', params=query, json=command))
            wait_for(worker, finished)
            repeated, = read()['runs']
            assert repeated['task_id'] != original['task_id'] and repeated['status'] == 'succeeded'
            candidates = data(client.get(path + '/objects', params={**query, 'scene_id': 'a'}))['candidates']
            if action == 'reject':
                assert not repeated['backfill'][1]['member_id'] and not candidates
            else:
                assert repeated['backfill'][1]['member_id'] == candidate['id']
                assert candidates == [candidate]
                items = data(client.get(path + '/cross-scene-objects', params=query))['items']
                peers = {item['scene_id']: item for item in items if item['candidate']['name'] == '红伞'}
                assert peers['b']['adopted'] and peers['b']['image_file_id'] == 'blue'
                assert not peers['a']['adopted'] and not peers['a']['image_file_id']
                assert peers['a']['story_id'] == peers['b']['story_id']
            assert len(receipts) == 4
            return

        choose('confirm')
        confirmed = read()
        assert confirmed['runs'][0]['task_id'] == original['task_id']
        assert confirmed['runs'][0]['backfill'][1]['choice'] == 'confirm'
        objects = confirmed['contexts']['a']['objects']
        assert manual in objects and len(objects) == 2
        assert not next(obj for obj in objects if obj['id'] == missed['member_id'])['image_file_id']
        assert len(receipts) == 2
        repair = dict(revision=confirmed['revision'], task_id=original['task_id'], action='backfill',
                      missed_id='umbrella', backfill_choice='repair')
        data(client.post(path + '/revise', params=query, json=repair))
        if timing:
            assert worker.wait(timeout=40) == (81 if timing == 'before' else 82)
            at_stop, = read()['runs']
            print(at_stop['task_id'], at_stop['status'], len(receipts))
            assert (at_stop['status'] == 'succeeded') == (timing == 'after')
            assert len(receipts) == 3
            worker = launch()
        wait_for(worker, finished)
        revised, = read()['runs']
        print(revised['task_id'], len(receipts))
        if timing:
            replay = client.post(path + '/revise', params=query, json=repair)
            assert replay.status_code == 409 and '当前候选' in replay.text
            assert read()['runs'] == [revised]
            assert revised['task_id'] == at_stop['task_id']
            if timing == 'after':
                assert revised == at_stop
        assert revised['status'] == 'succeeded', revised
        assert revised['backfill'][1]['choice'] == 'repair'
        assert len(receipts) == 3 and sent[-1]['recheck_shot_ids'] == ['rain']
        assert sent[-1]['storyboard_draft']['shots'][0] == sent[1]['storyboard_draft']['shots'][0]
        assert sent[-1]['storyboard_draft']['shots'][1]['object_ids'] == [missed['member_id']]
        assert read()['contexts']['a']['objects'] == objects
        for run, expected in ((original, 2), (revised, 1)):
            usage = data(client.get('/api/v1/film/tasks/' + run['task_id'] + '/result'))['usage']
            assert usage['plan']['requests'] == expected
