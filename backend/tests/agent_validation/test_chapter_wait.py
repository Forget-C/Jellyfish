"""前场完成后，后场须在原操作授权及余额内受理。"""
from hashlib import sha256
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .shooting_baseline import stream_provider
from .test_shooting_batch import data


@pytest.mark.parametrize('case', ['exhausted', 'all_waiting', 'proposal'])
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

        if case == 'all_waiting':
            command['scene_ids'] = ['b']
            waiting = submit(command)
            assert not waiting['runs'] and waiting['waiting_scene_ids'] == ['b']
            assert read()['waiting_scene_ids'] == ['b'] and not receipts
            accepted = submit(dict(revision=waiting['revision'], request_id=str(uuid4()), scene_ids=['a']))
        else:
            accepted = submit(command)
        assert accepted['waiting_scene_ids'] == ['b']
        assert [run['scene_id'] for run in accepted['runs']] == ['a']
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
        if case == 'proposal':
            assert result['waiting_scene_ids'] == ['b']
