"""前场完成后，后场须在原操作授权及余额内受理。"""
from hashlib import sha256
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .shooting_baseline import stream_provider
from .test_shooting_batch import data


@pytest.mark.parametrize('case', ['exhausted', 'all_waiting', 'proposal', 'cancel', 'withdraw', 'edit'])
def test_waiting_storyboard(case):
    assert not (BACKEND / '.env').exists()
    raw = '起身。挥手。'

    sent = []

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=[]))
        source = inputs['script_text']
        sent.append(inputs)
        visible = dict(state='proposal' if case == 'proposal' else 'fact', text=source, excerpt=source)
        return json.dumps(dict(shots=[dict(id='move', excerpt=source, visible_result=visible)]))

    with workload(reply, provider_handler=stream_provider) as (client, _, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        scenes = [dict(id='a', title='甲', selected=True, span=dict(start=0, end=3)),
                  dict(id='b', title='乙', selected=True, span=dict(start=3, end=6), predecessor_id='a')]
        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')
        draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                             stage='configure', scenes=scenes)))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=query, json=dict(action='open')))
        command = dict(revision=draft['revision'], request_id=str(uuid4()))

        def read():
            return data(client.get(path, params=query))

        def submit(body):
            return data(client.post(path + '/generate', params=query, json=body))

        if case in ('all_waiting', 'edit'):
            command['scene_ids'] = ['b']
            waiting = submit(command)
            assert not waiting['runs'] and waiting['waiting_scene_ids'] == ['b']
            assert read()['waiting_scene_ids'] == ['b'] and not receipts
            if case == 'edit':
                edit = dict(revision=waiting['revision'], scene_id='b', scope='note', note='低机位',
                            expected_impact={'b': None})
                changed = data(client.put(path + '/context', params=query, json=edit))
                assert not changed['waiting_scene_ids']
                assert read()['contexts']['b']['note'] == '低机位' and not receipts
            accepted = submit(dict(revision=read()['revision'], request_id=str(uuid4()), scene_ids=['a']))
        else:
            accepted = submit(command)
        assert accepted['waiting_scene_ids'] == ([] if case == 'edit' else ['b'])
        assert [run['scene_id'] for run in accepted['runs']] == ['a']
        if case in ('withdraw', 'cancel'):
            stopped = data(client.post(path + '/stop', params=query, json=dict(
                revision=accepted['revision'], task_id=accepted['runs'][0]['task_id'] if case == 'cancel' else None)))
            if case == 'cancel':
                assert stopped['runs'][0]['status'] == 'cancelled'
                assert read()['waiting_scene_ids'] == ['b'] and not receipts
                return
            assert not stopped['waiting_scene_ids']
            assert stopped['runs'] == accepted['runs']
        worker = launch(interrupt='storyboard-operation-two' if case == 'exhausted' else None)
        if case == 'all_waiting':
            wait_for(worker, lambda: len(read()['runs']) == 2 and all(
                run['status'] in ('failed', 'succeeded') for run in read()['runs']))
            result = read()
            assert not result['waiting_scene_ids']
            assert all(run['review_status'] == 'passed' for run in result['runs'])
            assert [item['script_text'] for item in sent] == ['起身。', '挥手。']
            assert sent[1]['continuity']['text'] == '起身。'
            assert submit(command)['runs'] == result['runs']
            assert len(receipts) == 4
            return
        wait_for(worker, lambda: read()['runs'][0]['status'] in ('failed', 'succeeded'))
        result = read()
        assert result['runs'][0]['review_status'] == 'passed'
        assert len(receipts) == 2
        assert [run['scene_id'] for run in result['runs']] == ['a']
        if case == 'edit':
            assert not result['waiting_scene_ids'] and not read()['waiting_scene_ids']
            return
        if case == 'proposal':
            assert result['waiting_scene_ids'] == ['b']
            old_confirmation = dict(
                revision=result['revision'], request_id=str(uuid4()), scene_id='b', confirm_continuity=True,
                continuity=dict(scene_id='a', task_id=result['runs'][0]['task_id'], text='起身。'),
            )
            withdrawn = data(client.post(path + '/stop', params=query,
                                         json=dict(revision=result['revision'], task_id=None)))
            assert not withdrawn['waiting_scene_ids'] and withdrawn['runs'] == result['runs']
            assert not submit(command)['waiting_scene_ids']
            renewed = submit(dict(revision=withdrawn['revision'], request_id=str(uuid4()), scene_ids=['b']))
            assert renewed['waiting_scene_ids'] == ['b']
            assert client.post(path + '/generate', params=query, json=old_confirmation).status_code == 409
            assert read()['runs'] == result['runs'] and len(receipts) == 2
            submit({**old_confirmation, 'revision': renewed['revision'], 'request_id': str(uuid4())})
            wait_for(worker, lambda: len(read()['runs']) == 2 and read()['runs'][1]['review_status'] == 'passed')
            assert len(receipts) == 4
            downstream = read()['runs'][1]
            for description in ('起身。', '转身。'):
                current = read()
                updated = data(client.post(path + '/revise', params=query, json=dict(
                    revision=current['revision'], task_id=current['runs'][0]['task_id'],
                    action='describe', description=description)))
                assert updated['runs'][0]['task_id'] != current['runs'][0]['task_id']
                wait_for(worker, lambda: read()['runs'][0]['status'] in ('succeeded', 'failed'))
                repaired = read()
                assert repaired['runs'][0]['review_status'] == 'passed'
                assert repaired['runs'][1:] == ([downstream] if description == '起身。' else [])
            assert len(sent) == 2 and len(receipts) == 6
