"""S09a 11。查阅范围以回环实收为准，任务与正式镜头独立重读。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute, MODEL
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


def test_plan_draft():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id='mill', location='工厂', items=[dict(id='dawn', kind='action', text=TEXT)]),
                  dict(id='later', items=[dict(id='end', kind='action', text='车门打开。')])]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        token = str(uuid4())
        save = dict(edit_token=token, name='清晨', basis_version=chapter['basis_version'])
        camera = dict(mill=dict(video_ratio='', text='固定全景'), later=dict(video_ratio='', text='快速推进'))
        data(client.put(path, json=dict(save, revision=0, direction=dict(statement='保留空寂', camera=camera))))
        manual = dict(id=str(uuid4()), item_ids=['dawn'], intent='保留人工版本', picture='微光',
                      technique='人工全景', duration=5)
        data(client.put(path, json=dict(save, revision=1, add_shot=manual)))
        initial = data(client.get(path))
        assert initial['shots'][0]['id'] == manual['id']
        shot = dict(item_ids=['dawn'], picture='晨光下空厂', sound='远处一声汽笛', intent='以声衬静',
                    technique='固定全景留白', duration=4)
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop')])
        body = dict(edit_token=token, request_id=str(uuid4()), revision=2, storyboard=True, target='mill')
        url = path + '/direction-tasks'
        accepted = client.post(url, json=body)
        data(accepted)
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded', (task['error_code'], task['error'])
        assert task['result']['shots'] == [shot]
        assert task["result"]["draft_coverage"] == ["dawn"]
        assert task['metadata']['design_targets'] == {'storyboard': 'mill'}
        assert task['metadata']['applicable_parts'] == ['single']
        assert data(client.post(url, json=body))['task_id'] == task['task_id']
        assert data(client.get(path)) == initial
        assert replies.paths == ['/v1/chat/completions'] * 3
        for row in receipts[1:]:
            text = json.dumps(row['request'], ensure_ascii=False)
            assert all(phrase not in text for phrase in ('车门', '快速推进', '人工版本'))
            assert [t['function']['name'] for t in row['request']['tools']] == ['read_direction_scope']
        feedback = receipts[-1]['request']['messages'][-1]
        assert feedback['role'] == 'tool' and feedback['tool_call_id'] == 'read'
        assert TEXT in feedback['content'] and '固定全景' in feedback['content']
        usage = task['usage']['plan']
        assert usage['requests'] == 2 and usage['tools'] == 1 and usage['corrections'] == 0
        print(task['task_id'], usage)
        for invalid in (dict(camera=True), dict(target=''), dict(target='dawn'), dict(suggestion='改共同方向')):
            assert client.post(url, json=dict(body, request_id=str(uuid4()), **invalid)).status_code == 422
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[dict(shot, item_ids=['end'])])), 'stop')])
        denied = execute(client, worker, client.post(url, json=dict(body, request_id=str(uuid4()))))
        assert denied['status'] == 'failed' and not denied.get('result')
        client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))).raise_for_status()
        unavailable = client.post(url, json=dict(body, request_id=str(uuid4())))
        assert unavailable.status_code == 400 and '工具结果' in unavailable.text
        assert data(client.get(path)) == initial
        assert len(receipts) == 5


def test_mixed_action_batches():
    """一次授权，第二组截断后仅缩小这一组，重读仍保留第一组。"""
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        items = [dict(id='a', kind='action', text=TEXT, attributes=dict(shot_number='07', duration='4秒')),
                 dict(id='b', kind='action', text='灯亮。'),
                 dict(id='c', kind='action', text='灯灭。', attributes=dict(shot_number='08'))]
        scenes = [dict(id='mill', location='工厂', items=items)]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        token = str(uuid4())
        initial = data(client.put(path, json=dict(edit_token=token, name='清晨', revision=0,
                                                 basis_version=chapter['basis_version'],
                                                 direction=dict(statement='保留空寂'))))
        order = [dict(item_ids=[key], beat=beat, before=start, after=end)
                 for key, beat, start, end in [('a', '鸣笛', '静', '暗'), ('b', '灯', '暗', '亮'), ('c', '灯', '亮', '暗')]]
        shots = [dict(item_ids=[item['id']], picture=item['text'], sound='', intent='空寂',
                      technique='固定全景', duration=4) for item in items]
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(order=order)), 'stop'),
                              (json.dumps(dict(shots=shots[:1])), 'stop'), ('{"shots":[', 'length'),
                              (json.dumps(dict(shots=shots[1:2])), 'stop'), (json.dumps(dict(shots=shots[2:])), 'stop')])
        body = dict(edit_token=token, request_id=str(uuid4()), revision=1, storyboard=True, target='mill')
        url = path + '/direction-tasks'
        task = execute(client, worker, client.post(url, json=body))
        assert task['status'] == 'succeeded', (task['error_code'], task['error'])
        assert task['result']['shots'] == shots
        assert task['result']['draft_coverage'] == ['a', 'b', 'c']
        batches = [json.loads(row['request']['messages'][-1]['content']) for row in receipts[3:]]
        assert [batch['positions'] for batch in batches] == [[1], [2, 3], [2], [3]]
        assert all(batch['order'] == order and '保留空寂' in str(batch['basis']) for batch in batches)
        assert batches[-1]['previous'] == shots[1]
        assert data(client.post(url, json=body))['task_id'] == task['task_id']
        assert data(client.get(path)) == initial
        assert replies.paths == ['/v1/chat/completions'] * 7
        print(task['task_id'], task['usage']['plan'])
