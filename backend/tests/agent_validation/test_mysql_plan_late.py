"""74。以提供方实收为同步点，重读任务和正式方案。"""
import json
import os
from threading import Event
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .test_admission import execute
from .test_mysql_budget import measured
from .test_plan_handoff import prepare_handoff
from .test_shooting_factory import Replies, lookup, data


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
def test_late_plan():
    replies = Replies()
    with workload(replies, provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        client.timeout = 30
        worker = launch()
        path, save, key, parts, initial, choice, _, modes = prepare_handoff(client, worker)
        url = path + '/direction-tasks'

        def overlap(params, answer, change, draft=None):
            arrived, release = Event(), Event()

            def pause(request):
                arrived.set()
                assert release.wait(30)
                return json.dumps(answer)

            replies.queue.append((lookup, 'tool_calls'))
            if draft:
                replies.queue.append((json.dumps(dict(shots=[draft])), 'stop'))
            replies.queue.append((pause, 'stop'))
            accepted = client.post(url, json=dict(edit_token=save['edit_token'], request_id=str(uuid4()),
                                                  storyboard=True, **params))
            data(accepted)
            try:
                assert arrived.wait(30)
                saved = change()
            finally:
                release.set()
            task = execute(client, worker, accepted)
            print(task['task_id'], task['status'], task.get('error'), task['usage']['plan'])
            assert data(client.get(path)) == saved
            assert data(client.get(f"/api/v1/film/tasks/{task['task_id']}/result")) == task
            return task, saved

        data(client.post('/api/v1/llm/models', json=dict(id='other', name='替换', category='video',
             provider_id='provider', capability_profile=dict(video_modes=modes))))
        updated = [dict(row, model_id='other') for row in parts]
        old, saved = overlap(dict(revision=3, target='mill', structure=dict(action='handoff', ids=[key],
                             guidance='不要重放第三声')), choice,
                             lambda: data(client.put(path, json=dict(save, revision=3, plan_video=updated))))
        board = json.loads(receipts[-1]['request']['messages'][-1]['content'])['storyboard']
        assert old['status'] == 'succeeded' and not old['metadata']['applicable_parts']
        assert board['positions'] == initial['video_positions']
        assert client.put(path, json=dict(save, revision=4, adopt_structure=old['task_id'])).status_code == 409
        assert data(client.get(path)) == saved and saved['video_positions'][0]['model_id'] == 'other'
        prompt = dict(shot_id=key, approach_id=key, position_id='p0', purpose='segment', text='举手敲两声')
        draft = dict(item_ids=['gate'], picture='门外敲三声后转身', intent='求援', technique='跟拍', duration=5)
        task, current = overlap(dict(revision=4, target='mill'), dict(findings=[]),
                                lambda: data(client.put(path, json=dict(save, revision=4, write_prompt=prompt))), draft)
        assert task['status'] == 'succeeded', task.get('error')
        adopted = data(client.put(path, json=dict(save, revision=5, adopt_draft=task['task_id'])))
        assert adopted['position_prompts'] == current['position_prompts']
        assert adopted['shots'][:-1] == current['shots'] and adopted['shots'][-1]['picture'] == draft['picture']

        revised = dict(prompt, text='两声分明，保留停顿')
        candidate = dict(text='敲门两次', check='保持两声', codes=[])

        def save_newer():
            data(client.put(path, json=dict(save, revision=6, write_prompt=revised)))
            current = dict(edit_token=save['edit_token'], request_id=str(uuid4()), storyboard=True,
                           revision=7, target=key, writing=revised)
            assert client.post(url, json=current).status_code == 409
            second = dict(prompt, position_id='p1', text='第三声')
            reply = dict(text='停半秒后敲第三声', check='接第二声', codes=[])
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(reply), 'stop')])
            newer = execute(client, launch(), client.post(url, json=dict(current, request_id=str(uuid4()), writing=second)))
            assert newer['result']['writing'] == dict(second, text=reply['text'])
            return data(client.put(path, json=dict(save, revision=7, write_prompt=newer['result']['writing'])))

        writing, changed = overlap(dict(revision=6, target=key, writing=prompt), candidate, save_newer)
        sent = json.loads(receipts[-3]['request']['messages'][-1]['content'])['storyboard']['writing']
        assert sent['text'] == prompt['text'] and sent['position']['model_id'] == 'other'
        assert writing['result']['writing'] == dict(prompt, text=candidate['text'])
        stale = dict(save, revision=6, write_prompt=writing['result']['writing'])
        assert client.put(path, json=stale).status_code == 409
        assert {p['position_id']: p['text'] for p in changed['position_prompts']} == {
            'p0': revised['text'], 'p1': '停半秒后敲第三声'}
        assert data(client.get(path)) == changed
        usage = writing['usage']['plan']
        assert (usage['requests'], usage['tools'], usage['input_tokens'], usage['output_tokens']) == (9, 4, 2160, 675)
        assert len(receipts) == 10
