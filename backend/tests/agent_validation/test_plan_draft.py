"""S09a 11。查阅范围以回环实收为准，任务与正式镜头独立重读。"""
import json
import os
from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import BACKEND, stop, workload
from .controlled import CHAPTER
from .storyboard_receipts import storyboard_workload
from .test_admission import execute, MODEL
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


@pytest.mark.parametrize('route', ['direct', 'camera', 'space', 'unknown'])
def test_plan_draft(route):
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    mysql = route == 'unknown' and bool(os.getenv(TARGET_ENV))
    with storyboard_workload(replies, provider_handler=observe, mysql=mysql) as (client, _, receipts, launch):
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
        finding = dict(target='dawn', position=1, severity='risk', basis='清晨空厂', reason='未明确无人',
                       impact='可能出现人物', next_step='注明空镜')
        findings = [finding, dict(finding, target=''), dict(finding, target='end'), dict(finding, extra=True)]
        replies.queue.append((json.dumps(dict(findings=findings)), 'stop'))
        body = dict(edit_token=token, request_id=str(uuid4()), revision=2, storyboard=True, target='mill')
        url = path + '/direction-tasks'
        if route == 'unknown':
            replies.queue[1] = ('', 'unknown')
            task = execute(client, worker, client.post(url, json=body))
            assert task['error_code'] == 'chapter_request_unknown', task
            assert execute(client, worker, client.post(url, json=body)) == task
            assert client.post(url, json=dict(body, request_id=str(uuid4()))).status_code == 409
            assert task['usage']['plan']['unavailable'] >= 1, task['usage']
            assert len(receipts) == 3
            assert data(client.get(path)) == initial
            return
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
        assert task['result']['draft_review'] == dict(findings=[finding], complete=False)
        rejected = client.put(path, json=dict(save, revision=initial['revision'], adopt_draft=task['task_id']))
        assert rejected.status_code == 409 and '通过核对' in rejected.text
        review = receipts[-1]['request']['messages']
        assert [m['role'] for m in review] == ['system', 'user']
        evidence = json.loads(review[1]['content'])
        assert evidence['shots'] == [shot] and evidence['checks']['coverage'] == {'dawn': [1]}
        assert evidence['basis'] == json.loads(receipts[-2]['request']['messages'][-1]['content'])
        assert task['metadata']['design_targets'] == {'storyboard': 'mill'}
        assert task['metadata']['applicable_parts'] == ['single']
        assert data(client.post(url, json=body))['task_id'] == task['task_id']
        assert data(client.get(path)) == initial
        assert replies.paths == ['/v1/chat/completions'] * 4
        for row in receipts[1:-1]:
            text = json.dumps(row['request'], ensure_ascii=False)
            assert all(phrase not in text for phrase in ('车门', '快速推进', '人工版本'))
            assert [t['function']['name'] for t in row['request']['tools']] == ['read_direction_scope']
        feedback = receipts[-2]['request']['messages'][-1]
        assert feedback['role'] == 'tool' and feedback['tool_call_id'] == 'read'
        assert TEXT in feedback['content']
        assert ('固定全景' in feedback['content']) == (route != 'direct')
        assert ('东侧共用门' in feedback['content']) == (route == 'space')
        usage = task['usage']['plan']
        assert usage['requests'] == 3 and usage['tools'] == 1 and usage['corrections'] == 0
        print(task['task_id'], usage)
        for invalid in (dict(camera=True), dict(target=''), dict(target='dawn'), dict(suggestion='改共同方向', shot_review=dict(focus='all')),
                        dict(suggestion='长' * 2001)):
            assert client.post(url, json=dict(body, request_id=str(uuid4()), **invalid)).status_code == 422
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[dict(shot, item_ids=['end'])])), 'stop')])
        denied = execute(client, worker, client.post(url, json=dict(body, request_id=str(uuid4()))))
        assert denied['status'] == 'failed' and not denied.get('result')
        if route == 'direct':
            opening = dict(shot, item_ids=['end'], picture='工厂渐暗', sound='汽笛再响')
            conflict = dict(finding, target='end', basis='前镜微光', reason='开头光线不接')
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[opening])), 'stop'),
                                  (json.dumps(dict(findings=[conflict])), 'stop')])
            follow = execute(client, worker, client.post(url, json=dict(body, target='later', request_id=str(uuid4()))))
            assert follow['result']['draft_review']['findings'] == [conflict]
            assert '微光' not in receipts[-2]['request']['messages'][-1]['content']
            first = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert first['basis']['storyboard']['neighbors']['before']['picture'] == '微光'
            assert first['shots'] == [opening]
            assert data(client.get(path)) == initial
        client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))).raise_for_status()
        unavailable = client.post(url, json=dict(body, request_id=str(uuid4())))
        assert unavailable.status_code == 400 and '工具结果' in unavailable.text
        assert data(client.get(path)) == initial
        assert len(receipts) == (9 if route == 'direct' else 6)


def test_mixed_action_batches():
    """一次授权，第二组截断后仅缩小这一组，重读仍保留第一组。"""
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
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
        review = (json.dumps(dict(findings=[])), 'stop')
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(order=order)), 'stop'),
                              (json.dumps(dict(shots=shots[:1])), 'stop'), ('{"shots":[', 'length'),
                              (json.dumps(dict(shots=shots[1:2])), 'stop'), (json.dumps(dict(shots=shots[2:])), 'stop'), review])
        body = dict(edit_token=token, request_id=str(uuid4()), revision=1, storyboard=True, storyboard_operation_id=str(uuid4()), target='mill',
                    suggestion='保留停顿，先不切反应镜头')
        url = path + '/direction-tasks'
        stop(worker)
        accepted = client.post(url, json=body)
        task_id = data(accepted)['task_id']
        assert launch(interrupt='call-4').wait(timeout=45) == 81
        paused = data(client.get(f'/api/v1/film/tasks/{task_id}/result'))
        assert paused['metadata']['draft_checkpoint'] == dict(shots=shots[:1], remaining=[2, 3])
        assert data(client.post(url, json=body))['task_id'] == task_id
        assert len(receipts) == 4
        assert json.loads(receipts[2]['request']['messages'][-1]['content'])['suggestion'] == body['suggestion']
        worker = launch()
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded', (task['error_code'], task['error'])
        assert task['usage']['plan']['tools'] == 1 and task['usage']['plan']['requests'] == 7
        assert task['result']['shots'] == shots
        assert task['result']['draft_coverage'] == ['a', 'b', 'c']
        batches = [json.loads(row['request']['messages'][-1]['content']) for row in receipts[3:-1]]
        assert [batch['positions'] for batch in batches] == [[1], [2, 3], [2], [3]]
        assert all(batch['basis']['suggestion'] == body['suggestion'] for batch in batches)
        assert all(batch['order'] == order and '保留空寂' in str(batch['basis']) for batch in batches)
        evidence = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert evidence['shots'] == shots and evidence['checks']['seconds'] == 12
        assert task['result']['draft_review'] == dict(findings=[], complete=True)
        assert batches[-1]['previous'] == shots[1]
        assert data(client.post(url, json=body))['task_id'] == task['task_id']
        assert data(client.get(path)) == initial
        assert replies.paths == ['/v1/chat/completions'] * 8
        print(task['task_id'], task['usage']['plan'])

        def submit(arrangement, *answers):
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(order=arrangement)), 'stop'), *answers])
            return execute(client, worker, client.post(url, json=dict(body, request_id=str(uuid4()))))

        single_group = [dict(row, beat='厂房') for row in order]
        assert submit(single_group, (json.dumps(dict(shots=shots)), 'stop'), review)['result']['shots'] == shots
        for invalid in [order[:2], [dict(order[0], item_ids=['a', 'c']), order[1]],
                        [order[0], dict(order[1], before='亮'), order[2]]]:
            assert submit(invalid)['status'] == 'failed'
        assert submit(order, ('{}', 'length'))['status'] == 'failed'
        for wrong in [shots[1], dict(shots[0], duration=2)]:
            changed = [wrong, *shots[1:]]
            assert submit(single_group, (json.dumps(dict(shots=changed)), 'stop'))['status'] == 'failed'
        assert data(client.get(path)) == initial

        finding = dict(target='a', position=1, basis=TEXT, reason='未明确无人', impact='可能出现人物', next_step='注明空镜')
        findings = [dict(finding, severity='risk'), dict(finding, severity='suggestion'),
                    dict(finding, target='b', position=2, severity='error')]
        shots[0]['staging'] = dict(phase='汽笛响起', continuity='灯仍暗')
        candidate = submit(single_group, (json.dumps(dict(shots=shots)), 'stop'),
                           (json.dumps(dict(findings=findings)), 'stop'))
        interrupted = submit(order, (json.dumps(dict(shots=shots[:1])), 'stop'), ('', 'unknown'))
        assert interrupted['status'] == 'failed'
        assert interrupted['metadata']['draft_checkpoint'] == dict(shots=shots[:1], remaining=[2, 3])
        # 未完成的分镜只作检查点，执行回执仍须保留预算。
        assert set(interrupted['result']) == {'budget'}
        assert interrupted['result']['budget']['task']['used']['requests'] > 0
        assert data(client.get(path)) == initial

        save = dict(edit_token=token, name='清晨', revision=1, basis_version=chapter['basis_version'],
                    adopt_draft=candidate['task_id'])
        count = len(receipts)
        saved = data(client.put(path, json=save))
        assert data(client.get(path)) == data(client.put(path, json=save)) == saved
        first, last = saved['shots']
        assert first['staging'] == shots[0]['staging']
        assert first['original_number'] == '07' and last['original_number'] == '08'
        assert first['item_ids'] == ['a'] and last['item_ids'] == ['c']
        assert saved['adopted_drafts'][candidate['task_id']] == [first['id'], None, last['id']]
        assert saved['video_models'] == {'mill': None} and saved['direction'] == initial['direction']
        assert client.put(path, json=dict(save, revision=2)).status_code == 409
        assert data(client.get(path)) == saved and len(receipts) == count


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


def test_missing_action_review():
    """整段遗漏无法依靠模型自报，保留同场合格镜头。"""
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        items = [dict(id='dawn', kind='action', text=TEXT), dict(id='lamp', kind='action', text='灯亮。')]
        scenes = [dict(id='mill', items=items)]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        token = str(uuid4())
        initial = data(client.put(path, json=dict(edit_token=token, name='清晨', revision=0,
                                                 requirements=dict(timings=dict(dawn=dict(exact=5))),
                                                 basis_version=chapter['basis_version'])))
        shot = dict(item_ids=['dawn'], picture='晨光下空厂', sound='远处一声汽笛', intent='以声衬静',
                    technique='固定全景留白', duration=4)
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop'),
                              ('{"findings":[]}', 'stop')])
        body = dict(edit_token=token, request_id=str(uuid4()), revision=1, storyboard=True, target='mill')
        task = execute(client, worker, client.post(path + '/direction-tasks', json=body))
        assert task['status'] == 'succeeded', task.get('error')
        assert task['result']['shots'] == [shot] and task['result']['draft_coverage'] == ['dawn']
        gap, timing = task['result']['draft_review']['findings']
        assert timing['target'] == 'dawn' and timing['position'] == 1 and timing['severity'] == 'error'
        assert timing['reason'] == '明确时长不符'
        assert gap['target'] == 'lamp' and gap['position'] == 0 and gap['severity'] == 'error'
        assert gap['basis'] == '灯亮。'
        assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['checks']['coverage']['lamp'] == []
        assert data(client.get(path)) == initial


def test_adopt_combined_draft():
    """一镜跨两条时独立重读原始分工，不能猜出交接位置。"""
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        items = [dict(id='dawn', kind='action', text=TEXT), dict(id='lamp', kind='action', text='灯亮。')]
        scenes = [dict(id='mill', items=items)]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        token = str(uuid4())
        save = dict(edit_token=token, name='清晨', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(save, revision=0, video_selection=dict(model_id=None))))
        ranges = dict(dawn=dict(scope='晨光下空厂', handoff='汽笛尾音'), lamp=dict(scope='灯亮', handoff='定格'))
        shot = dict(item_ids=['dawn', 'lamp'], picture='晨光下空厂，灯亮', sound='远处一声汽笛', intent='以声衬静',
                    technique='固定全景留白', duration=4, source_ranges=ranges)
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop'),
                              ('{"findings":[]}', 'stop')])
        body = dict(edit_token=token, request_id=str(uuid4()), revision=1, storyboard=True, target='mill')
        task = execute(client, worker, client.post(path + '/direction-tasks', json=body))
        assert task['status'] == 'succeeded', task.get('error')
        saved = data(client.put(path, json=dict(save, revision=1, adopt_draft=task['task_id'])))
        assert data(client.get(path)) == saved
        assert saved['shots'][0]['source_ranges'] == ranges and len(receipts) == 4
        for invalid in ({'dawn': ranges['dawn']}, {}):
            amended = dict(shot, source_ranges=invalid)
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[amended])), 'stop')])
            if not invalid:
                replies.queue.append(('{"findings":[]}', 'stop'))
            retry = dict(body, revision=2, request_id=str(uuid4()))
            task = execute(client, worker, client.post(path + '/direction-tasks', json=retry))
            if invalid:
                assert task['status'] == 'failed' and '声画范围' in task['error']
            else:
                assert task['result']['draft_review']['findings'][0]['reason'] == '未分配各条声画范围'
                assert client.put(path, json=dict(save, revision=2, adopt_draft=task['task_id'])).status_code == 409
            assert data(client.get(path)) == saved


def test_selected_review():
    """手写稿仅主动授权只读审查。按回环核对邻接位置和审查范围。"""
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id='mill', items=[dict(id='a', kind='action', text=TEXT),
                                             dict(id='c', kind='action', text='散场秘密')]),
                  dict(id='later', items=[dict(id='b', kind='action', text='灯亮。')])]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        token = str(uuid4())
        save = dict(edit_token=token, name='清晨', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(save, revision=0)))
        for index, picture in enumerate(['汽笛', '拉灯', '灯亮', '远处']):
            shot = dict(id=str(uuid4()), item_ids=['a' if index == 0 else 'b'], intent='静', picture=picture,
                        technique='手持', duration=3)
            data(client.put(path, json=dict(save, revision=index+1, add_shot=shot)))
        initial = data(client.get(path))
        ids = [shot['id'] for shot in initial['shots']]
        assert len(receipts) == 1
        finding = dict(target='a', position=1, severity='risk', basis=TEXT, reason='汽笛不明确',
                       impact='听不见', next_step='注明音量')
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(findings=[finding])), 'stop')])
        url = path + '/direction-tasks'
        body = dict(edit_token=token, revision=5, storyboard=True, target='mill', request_id=str(uuid4()),
                    shot_review=dict(focus='sound', shot_id=ids[0]))
        accepted = client.post(url, json=body)
        data(accepted)
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded', task.get('error')
        assert task['result']['draft_review'] == dict(findings=[finding], complete=True)
        evidence = json.loads(receipts[-1]['request']['messages'][-1]['content'])['storyboard']['inspection']
        assert evidence['focus'] == 'sound'
        assert [row['id'] for row in evidence['shots']] == ids[:1]
        assert [row['id'] for row in evidence['neighbors']] == ids[1:2]
        assert len(receipts) == 3 and ids[2] not in str(receipts)
        assert '散场秘密' not in str(receipts[-1])
        assert client.put(path, json=dict(save, revision=5, adopt_draft=task['task_id'])).status_code == 409
        assert data(client.get(path)) == initial
        for option in [dict(focus='all', shot_id=ids[-1]), dict(focus='coverage', scenes=['mill'])]:
            assert client.post(url, json=dict(body, request_id=str(uuid4()), shot_review=option)).status_code == 422
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(findings=[
            dict(finding, target='b', position=3, severity='uncertain'), dict(finding, position=4)])), 'stop')])
        multi = dict(body, request_id=str(uuid4()), shot_review=dict(focus='coverage', scenes=['later']))
        accepted = client.post(url, json=multi)
        data(accepted)
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded'
        review = task['result']['draft_review']
        assert not review['complete']
        assert review['findings'][0]['target'] == 'c' and review['findings'][0]['position'] == 0
        assert review['findings'][1:] == [dict(finding, target='b', position=3, severity='uncertain')]
        evidence = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert evidence['storyboard']['inspection']['coverage'] == {'a': [1], 'b': [2, 3, 4], 'c': []}
        assert [scene['id'] for scene in evidence['scenes']] == ['mill', 'later']
        assert data(client.get(path)) == initial
        waiting = dict(body, target='later', request_id=str(uuid4()), wait_for_scene='mill',
                       shot_review=dict(focus='all'))
        assert client.post(url, json=waiting).status_code == 422
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(findings=[])), 'stop')])
        full = dict(body, request_id=str(uuid4()), shot_review=dict(focus='all'))
        task = execute(client, worker, client.post(url, json=full))
        report = task['result']['draft_review']
        assert report['complete']
        assert [(f['target'], f['position'], f['severity']) for f in report['findings']] == [('c', 0, 'error')]


def test_local_correction():
    """一镜补声，独立复核后仍须人工采用。"""
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id='mill', items=[dict(id='a', kind='action', text=TEXT + '清晨。'),
                                         dict(id='b', kind='action', text='门合拢。'),
                                         dict(id='c', kind='action', text='远处秘密')])]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        save = dict(edit_token=str(uuid4()), name='清晨', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(save, revision=0)))
        for index, key in enumerate('abc'):
            shot = dict(id=str(uuid4()), item_ids=[key], intent='静', picture=['厂房', '门动', '远处秘密'][index],
                        technique='手持', duration=3)
            data(client.put(path, json=dict(save, revision=index+1, add_shot=shot)))
        initial = data(client.get(path))
        target, neighbor, distant = initial['shots']
        url = path + '/direction-tasks'
        body = dict(edit_token=save['edit_token'], revision=4, storyboard=True, target='mill', request_id=str(uuid4()),
                    shot_review=dict(focus='sound', shot_id=target['id'], correction='遗漏汽笛'))
        for extra in (dict(structure=dict(action='split', ids=[target['id']])), dict(wait_for_scene='mill')):
            assert client.post(url, json=dict(body, request_id=str(uuid4()), **extra)).status_code == 422
        invalid = dict(body, shot_review=dict(focus='sound', retry=True))
        assert client.post(url, json=invalid).status_code == 422
        partial = dict(findings=[], resolved=False, progress='汽笛')
        for authorize in (False, True):
            request = dict(body, request_id=str(uuid4()), shot_review=dict(body['shot_review'], retry=authorize))
            count = len(receipts)
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(append='汽笛')), 'stop'),
                                  (json.dumps(partial), 'stop')])
            if authorize:
                replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(append='汽笛渐弱')), 'stop'),
                                      (json.dumps(partial), 'stop')])
            stopped = execute(client, worker, client.post(url, json=request))
            reason = stopped['result']['draft_review']['findings'][-1]['next_step']
            assert ('已达两次' if authorize else '未授权') in reason
            assert stopped['usage']['stages']['semantic']['corrections'] == (2 if authorize else 1)
            assert data(client.post(url, json=request))['task_id'] == stopped['task_id']
            assert len(receipts) == count + (6 if authorize else 3)
            assert data(client.get(path)) == initial
        for quote, retry in [('编造的证据', False), ('清晨', False), ('汽笛', False), ('汽笛。', False),
                             ('汽笛。清晨。', False), ('远处一声汽笛', True)]:
            request = dict(body, request_id=str(uuid4()), shot_review=dict(body['shot_review'], retry=True))
            count = len(receipts)
            unresolved = dict(findings=[], resolved=False, evidence=quote)
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(append='响声')), 'stop'),
                                  (json.dumps(unresolved), 'stop')])
            if retry:
                replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(append='响声')), 'stop')])
            stopped = execute(client, worker, client.post(url, json=request))
            assert len(receipts) == count + (5 if retry else 3)
            assert stopped['result']['shots'][0]['sound'] == '响声'
            reason = stopped['result']['draft_review']['findings'][-1]['next_step']
            assert ('重复' if retry else '没有可核实') in reason
            assert data(client.get(path)) == initial
        baseline = len(receipts)
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(append='远处汽笛')), 'stop'),
                              (json.dumps(dict(findings=[], resolved=True)), 'stop')])
        stop(worker)
        body['storyboard_operation_id'] = str(uuid4())
        body['shot_review']['retry'] = True
        accepted = client.post(url, json=body)
        task_id = data(accepted)['task_id']
        result_url = f'/api/v1/film/tasks/{task_id}/result'
        assert launch(interrupt='call-3').wait(timeout=45) == 81
        paused = data(client.get(result_url))
        checkpoint = paused['metadata']['draft_checkpoint']
        assert checkpoint['shots'][0]['sound'] == '远处汽笛' and checkpoint['remaining'] == []
        assert paused['usage']['stages']['semantic']['corrections'] == 1
        assert data(client.post(url, json=body))['task_id'] == task_id
        assert len(receipts) == baseline + 2 and data(client.get(path)) == initial
        worker = launch()
        if os.getenv(TARGET_ENV):
            launch()
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded', task.get('error')
        assert task['usage']['plan']['corrections'] == 11
        assert len(receipts) == baseline + 3 and distant['id'] not in str(receipts) and '远处秘密' not in str(receipts)
        review = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert review['shots'][0]['sound'] == '远处汽笛'
        assert review['basis']['storyboard']['inspection']['neighbors'] == [neighbor]
        assert data(client.get(path)) == initial
        renamed = dict(body, request_id=str(uuid4()), shot_review=dict(body['shot_review'], correction='漏掉远处笛声'))
        assert client.post(url, json=renamed).status_code == 409
        data(client.put(path, json=dict(save, revision=4, adopt_draft=task['task_id'])))
        body.pop('storyboard_operation_id')
        assert data(client.get(path))['shots'] == [dict(target, sound='远处汽笛'), neighbor, distant]
        assert len(receipts) == baseline + 3

        action = dict(focus='blocking', shot_id=neighbor['id'], correction='上次停在门动，缺关门收尾')
        saved = data(client.get(path))
        for invalid in (dict(action, correction=' '), dict(action, shot_id=None), dict(action, focus='all')):
            assert client.post(url, json=dict(body, revision=5, request_id=str(uuid4()), shot_review=invalid)).status_code == 422
        finding = dict(target='b', position=1, severity='conflict', basis='门动', reason='提前转身',
                       impact='前后不接', next_step='保留原方向')
        for proposal, outcome in [
            (dict(append='门动'), None),
            (dict(append='转身关门'), dict(findings=[finding], resolved=True)),
            (dict(append='门半掩'), dict(findings=[], resolved=False)),
            (dict(append='合拢', shots=[]), None),
            (dict(order=['b', 'a']), None),
            (dict(delete='a'), None),
            (dict(decision='需要更改重要决定'), None),
            (dict(append='门合拢'), dict(findings=[], resolved=True)),
        ]:
            count = len(receipts)
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(proposal), 'stop')])
            if outcome:
                replies.queue.append((json.dumps(outcome), 'stop'))
            assert data(client.post(path + '/editor', json=dict(action='renew', edit_token=save['edit_token'])))['writable']
            request = dict(body, revision=5, request_id=str(uuid4()), shot_review=action)
            if proposal == dict(append='门合拢'):
                request['shot_review'] = dict(action, restart=True)
            accepted = client.post(url, json=request)
            assert accepted.is_success, (proposal, accepted.text)
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded'
            if proposal == dict(append='门合拢'):
                assert '转身关门' not in str(receipts[count:]) and '门半掩' not in str(receipts[count:])
            assert len(receipts) == count + (3 if outcome else 2)
            if proposal == dict(append='门半掩'):
                evidence = json.loads(receipts[count+1]['request']['messages'][-1]['content'])
                assert '提前转身' in str(evidence) and '转身关门' in str(evidence)
                assert '遗漏汽笛' not in str(evidence)
            assert data(client.get(path)) == saved
            report = task['result']['draft_review']
            adopted = client.put(path, json=dict(save, revision=5, adopt_draft=task['task_id']))
            if proposal == dict(append='门合拢'):
                data(adopted)
                assert data(client.get(path))['shots'] == [saved['shots'][0], dict(neighbor, picture='门动；门合拢'), distant]
            else:
                assert adopted.status_code == 409 and data(client.get(path)) == saved
                assert report['findings'], proposal
                if outcome and outcome['findings']:
                    assert report['findings'] == [finding]
            assert len(receipts) == count + (3 if outcome else 2)
def test_paired_corrections():
    """跨镜共同修改不可单独采用。"""
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id='mill', items=[dict(id='a', kind='action', text=TEXT),
                                         dict(id='b', kind='action', text='门合拢。'),
                                         dict(id='c', kind='action', text='远处秘密')])]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        save = dict(edit_token=str(uuid4()), name='清晨', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(save, revision=0)))
        for index, key in enumerate('abc'):
            shot = dict(id=str(uuid4()), item_ids=[key], intent='静', picture=['厂房', '门动', '远处秘密'][index],
                        technique='手持', duration=3)
            data(client.put(path, json=dict(save, revision=index+1, add_shot=shot)))
        initial = data(client.get(path))
        target, neighbor, distant = initial['shots']
        url = path + '/direction-tasks'
        body = dict(edit_token=save['edit_token'], revision=4, storyboard=True, target='mill', request_id=str(uuid4()),
                    shot_review=dict(focus='sound', shot_id=target['id'], correction='遗漏汽笛'))
        pair = [dict(shot_id=target['id'], focus='sound'), dict(shot_id=neighbor['id'], focus='blocking')]

        def propose(location, append, group, revision=4):
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(append=append)), 'stop'),
                                  (json.dumps(dict(findings=[], resolved=True)), 'stop')])
            request = dict(body, request_id=str(uuid4()), revision=revision,
                           shot_review=dict(location, correction='关门衔接', package=group))
            task = execute(client, worker, client.post(url, json=request))
            assert task['status'] == 'succeeded'
            return task['task_id']

        sound = propose(pair[0], '门响', pair)
        assert client.put(path, json=dict(save, revision=4, adopt_draft=sound)).status_code == 409
        choice = dict(task_ids=[sound], action='adopt')
        assert client.put(path, json=dict(save, revision=4, corrections=choice)).status_code == 409
        assert data(client.get(path)) == initial
        action = propose(pair[1], '门关紧', pair)
        payload = dict(save, revision=4, corrections=dict(choice, task_ids=[sound, action]))
        data(client.put(path, json=payload))
        assert data(client.get(path))['shots'] == [dict(target, sound='门响'), dict(neighbor, picture='门动；门关紧'), distant]
        assert len(receipts) == 7
        data(client.put(path, json=payload))
        before = data(client.get(path))
        one = propose(pair[0], '余音', [], 5)
        two = propose(dict(shot_id=distant['id'], focus='sound'), '远处回响', [], 5)
        batch = dict(task_ids=[one, two], action='defer', reason='等声音核对')
        for invalid in (dict(batch, reason=' '), dict(batch, task_ids=[one, one]), dict(batch, task_ids=[])):
            assert client.put(path, json=dict(save, revision=5, corrections=invalid)).status_code == 422
        data(client.put(path, json=dict(save, revision=5, corrections=batch)))

        def metadata(key):
            return data(client.get('/api/v1/film/tasks/' + key + '/result'))['metadata']

        for key in (one, two):
            assert metadata(key)['choice'] == dict(action='defer', reason='等声音核对')
        alternative = propose(pair[0], '余音', [], 6)
        decline = dict(task_ids=[alternative], action='reject', reason='无需余音')
        data(client.put(path, json=dict(save, revision=6, corrections=decline)))
        assert metadata(one)['choice'] == dict(action='reject', reason='无需余音')
        assert not metadata(one).get('eligible_shots')
        assert client.put(path, json=dict(save, revision=7, adopt_draft=one)).status_code == 409
        assert data(client.get(path))['shots'] == before['shots']
        duplicate = propose(pair[0], '余音', [], 7)
        assert not metadata(duplicate).get('eligible_shots')
        assert metadata(two)['eligible_shots']
        old = dict(save, revision=7, corrections=dict(task_ids=[two], action='adopt'))
        data(client.put(path, json=dict(save, revision=7, edit_shot=dict(distant, sound='手写风声'))))
        assert client.put(path, json=old).status_code == 409
        assert client.put(path, json=dict(old, revision=8)).status_code == 409
        assert data(client.get(path))['shots'][2]['sound'] == '手写风声'
        assert len(receipts) == 19

        for parts in ([pair[0]], [pair[1], pair[1]], [pair[0], dict(pair[1], shot_id=str(uuid4()))]):
            invalid = dict(body, revision=8, request_id=str(uuid4()), shot_review=dict(body['shot_review'], package=parts))
            assert client.post(url, json=invalid).status_code == 422
        first = propose(pair[0], '小雨', [], 8)
        last = propose(dict(shot_id=distant['id'], focus='sound'), '脚步', [], 8)
        data(client.put(path, json=dict(save, revision=8, corrections=dict(choice, task_ids=[first, last]))))
        assert [row['sound'] for row in data(client.get(path))['shots']] == ['门响；小雨', '', '手写风声；脚步']
        assert len(receipts) == 25


def test_reveal_review():
    """F-03 和 D-03 同一倒叙设计，只有第二镜越过观众的揭示时点。"""
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe, isolated_images=True) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        rule = '倒叙与现在交叉。黑衣人是林渡，阿旧当时不知，观众到车站才见脸。'
        scene = dict(id='mill', participants=[dict(id='black', name='黑衣人', object_id='lin')],
                     items=[dict(id='a', kind='action', text=rule, participant_ids=['black'])])
        script = dict(scenes=[scene], objects=[dict(id='lin', name='林渡', origin='manual')])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=script)))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        save = dict(edit_token=str(uuid4()), name='倒叙', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(save, revision=0)))
        image = BytesIO()
        Image.new('RGB', (2, 2), 'black').save(image, format='PNG')
        file_id = data(client.post('/api/v1/studio/files/upload', data=dict(project_id='project'),
                                   files={'file': ('front.png', image.getvalue(), 'image/png')}))['id']
        ref = dict(file_id=file_id, purpose='正面体态参考', source='shot', object_id='script:lin')
        staging = dict(players=[dict(participant_id='black', reference=ref)])
        pictures = ['倒叙，帽檐遮脸', '切回现在，进站前第二秒镜中露出全脸']
        for i, picture in enumerate(pictures):
            shot = dict(id=str(uuid4()), item_ids=['a'], intent='暂不揭示身份', picture=picture,
                        technique='近景', duration=3, staging=staging)
            data(client.put(path, json=dict(save, revision=i+1, add_shot=shot)))
        initial = data(client.get(path))
        baseline = read()
        finding = dict(target='a', position=2, severity='conflict', basis=rule, reason=pictures[1],
                       impact='观众提前认出林渡', next_step='调整反射角度')
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(findings=[finding])), 'stop')])
        body = dict(edit_token=save['edit_token'], revision=3, storyboard=True, target='mill',
                    request_id=str(uuid4()), shot_review=dict(focus='all'))
        task = execute(client, worker, client.post(path + '/direction-tasks', json=body))
        assert task['status'] == 'succeeded', task.get('error')
        messages = receipts[-1]['request']['messages']
        evidence = json.loads(messages[-1]['content'])
        assert rule in str(evidence)
        assert [s['picture'] for s in evidence['storyboard']['inspection']['shots']] == pictures
        assert task['result']['draft_review'] == dict(findings=[finding], complete=True)
        assert initial == data(client.get(path)) and baseline == read()
        for concept in ['正面体态参考', '台词提及', '固定身份', '人物当时认知', '观众已知信息', '泄露时点']:
            assert concept in messages[0]['content']
