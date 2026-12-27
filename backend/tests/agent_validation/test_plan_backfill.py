"""分镜补漏沿用对象核对任务，只有另行授权才可继续。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


def test_plan_backfill():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scene = dict(id='mill', participants=[dict(id='p', object_id='n', name='护士长')],
                     items=[dict(id='enter', kind='action', text='护士长进门。', participant_ids=['p']),
                            dict(id='look', kind='action', text='护士长、大姐看着木椅、花瓶和钥匙。')])
        script = dict(scenes=[scene], objects=[dict(id='n', name='护理员', origin='manual')])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=script)))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        save = dict(edit_token=str(uuid4()), name='清晨', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(save, revision=0)))
        shot = dict(id=str(uuid4()), item_ids=['enter'], intent='入场', picture='开门', technique='全景',
                    duration=5, staging=dict(players=[dict(participant_id='p', alias='大姐')]))
        initial = data(client.put(path, json=dict(save, revision=1, add_shot=shot)))
        proposals = [dict(name=name, reason='需要特写') for name in ['护士长', '大姐', '木椅', '花瓶', '钥匙']]

        def check(revision):
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(target='look', proposals=proposals)), 'stop')])
            body = dict(edit_token=save['edit_token'], request_id=str(uuid4()), revision=revision,
                        object_question='missing', target='look')
            task = execute(client, worker, client.post(path + '/direction-tasks', json=body))
            assert task['status'] == 'succeeded', task['error']
            print(task['task_id'], task['usage']['plan'])
            return task

        task = check(2)
        assert [row['name'] for row in task['result']['proposals']] == ['木椅', '花瓶', '钥匙']
        assert data(client.get(path)) == initial
        assert sorted(json.loads(receipts[-1]['request']['messages'][-1]['content'])['objects']['reserved']) == sorted(['护士长', '大姐'])
        review = dict(task_id=task['task_id'], selected=[0], rejected=[1])
        decision = dict(save, revision=2, object_review=review)
        for invalid in [[0], [2, 2], [-1], [3], [True]]:
            assert client.put(path, json=dict(decision, object_review=dict(review, rejected=invalid))).status_code == 422
        changed = data(client.put(path, json=decision))
        assert data(client.get(path)) == changed
        assert [row['name'] for row in changed['production_objects']] == ['护理员', '木椅']
        assert changed['shots'] == initial['shots'] and changed['shared_looks'] == initial['shared_looks']
        assert [row.get('rejected', False) for row in changed['object_reviews']] == [False, True, False]
        assert replies.paths == ['/v1/chat/completions'] * 3
        assert client.put(path, json=dict(decision, revision=3)).status_code == 409
        again = check(3)
        assert [row['name'] for row in again['result']['proposals']] == ['钥匙']
        assert data(client.get(path)) == changed
