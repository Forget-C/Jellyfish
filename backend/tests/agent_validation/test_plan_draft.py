"""S09a 11。查阅范围以回环实收为准，任务与正式镜头独立重读。"""
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute, MODEL
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


@pytest.mark.parametrize('route', ['direct', 'camera', 'space'])
def test_plan_draft(route):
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
        data(client.put(path, json=dict(save, revision=0, direction=dict(statement='保留空寂', camera=camera if route != 'direct' else {}))))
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
        if route == 'space':
            space = dict(targets=['mill'], layout='东侧共用门', conflict=True)
            design = dict(statement='保留空寂', camera=camera, art=dict(mill=dict(text='暗厂房')), spaces=[space])
            data(client.put(path, json=dict(save, revision=2, direction=design)))
            pending = data(client.get(path))
            blocked = client.post(url, json=dict(body, revision=3))
            assert blocked.status_code == 409 and '空间' in blocked.text
            assert data(client.get(path)) == pending and len(receipts) == 1
            space['conflict'] = False
            data(client.put(path, json=dict(save, revision=3, direction=design)))
            initial = data(client.get(path))
            body.update(revision=4, request_id=str(uuid4()))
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
        assert TEXT in feedback['content']
        assert ('固定全景' in feedback['content']) == (route != 'direct')
        assert ('东侧共用门' in feedback['content']) == (route == 'space')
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


def test_required_passage():
    """走位明确依赖通道时，只有本场已核实的通行安排可以解除等待。"""
    from .test_shooting_night import initial_plan, PATH
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    person = dict(unit=1, name='林渡', excerpt='林渡夜入工厂', reason='直接出现', attributes=dict(kind='person'))
    replies.queue = [(json.dumps(dict(identities=[person])), 'stop')]
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        initial = initial_plan(client, launch())
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        token = str(uuid4())
        direction = initial['direction']
        move = dict(participant='lin', start='车间门口', path='进入车间', end='门内', needs_passage=True)
        direction['blocking'] = dict(turn=dict(trigger='第三声后', outcome='none', moves=[move]))
        body = dict(edit_token=token, storyboard=True, target='mill')
        direction['art'] = dict(mill=dict(text='暗厂房'))
        for revision in range(3):
            data(client.put(path, json=dict(initial, edit_token=token, revision=revision)))
            response = client.post(path + '/direction-tasks', json=dict(body, revision=revision + 1, request_id=str(uuid4())))
            if revision == 2:
                assert data(response)['task_id']
                break
            assert response.status_code == 409 and '通行' in response.text
            direction['spaces'] = [dict(targets=['mill'], layout='车间东门', passage=PATH if revision else '')]
        assert len(receipts) == 1
