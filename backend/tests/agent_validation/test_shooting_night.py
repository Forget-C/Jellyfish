"""F720。公开任务逐项采用，再从同一人工初态组合、重做与复查。"""
import json
from copy import deepcopy
from time import monotonic
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .shooting_comparison import split_parts, summary
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import Replies, data, lookup, observe

KNOCK = '林渡夜入工厂，身后走廊尽头传来三声敲击。'
TURN = '第三声结束后才转身，只见走廊尽头一道轮廓。'
PATH = '东门沿直道到车间门口'
LIMIT = '转身前背对走廊，转身后只见轮廓，画面、字幕与声音均不揭示身份'
TARGETS = dict(art='mill', camera='mill', sound='knock', performance='lin', blocking='turn', editing='mill')


def initial_plan(client, worker):
    read, _ = setup_script(client, worker, KNOCK + TURN)
    person = dict(id='lin', name='林渡', object_id='actor', position='车间门口')
    mill = dict(id='mill', location='工厂', participants=[person], items=[
        dict(id='knock', kind='action', text=KNOCK, participant_ids=['lin']),
        dict(id='turn', kind='action', text=TURN, participant_ids=['lin'])])
    other = dict(id='sea', items=[dict(id='waves', kind='action', text='海浪起伏。')])
    script = dict(objects=[dict(id='actor', name='林渡', origin='manual')], scenes=[mill, other])
    chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                   structured_script=script)))
    owner, = chapter['structured_script']['identity_basis']['assignments']
    chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=chapter['basis_version'],
                                                   confirm_script_identities=[owner['key']])))
    assert chapter['structured_script']['identity_basis']['status'] == 'confirmed'

    def cue(position, starts, after=''):
        return dict(count=len(starts), after=after, placements=[
            dict(ordinal=i, position=position, start=start, duration=0.5, replay=False)
            for i, start in enumerate(starts, 1)])

    direction = dict(statement=LIMIT, decisions=dict(mill=PATH, sea='交代潮位'),
                     camera=dict(sea=dict(video_ratio='', text='远景海面')),
                     cues=dict(knock=cue('走廊尽头', [1, 2, 3]), turn=cue('车间门口', [4], 'knock')))
    return dict(name='夜入工厂', basis_version=chapter['basis_version'], direction=direction)


def test_factory_night():
    factory_night(None)


def factory_night(route):
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    person = dict(unit=1, name='林渡', excerpt='林渡夜入工厂', reason='直接出现', attributes=dict(kind='person'))
    replies.queue = [(json.dumps(dict(identities=[person])), 'stop')]
    with workload(replies, worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        initial = initial_plan(client, worker)
        for role in (TARGETS if route is None else []):
            run(client, worker, initial, replies, receipts, [role])
        final = run(client, worker, initial, replies, receipts,
                    ['combined', 'performance', 'blocking', 'editing', 'redo', 'conflict'], route)
        assert final['revision'] == 7 and final['design_reviews'] == {'sound': {'knock': ['spaces']}}
        direction = final['direction']
        assert direction['cues'] == initial['direction']['cues']
        assert direction['camera']['sea'] == initial['direction']['camera']['sea']
        assert direction['decisions'] == initial['direction']['decisions']
        assert set(direction['sound']) == {'knock'} and set(direction['blocking']) == {'turn'}
        assert '低机位' in final['direction']['camera']['mill']['text']
        count = 25 if route is None else 13 if route == 'combined' else 17
        assert not replies.queue and len(receipts) == count
        assert replies.paths == ['/v1/chat/completions'] * count


def run(client, worker, initial, replies, receipts, steps, route=None):
    path = CHAPTER + '/shooting-plans/' + str(uuid4())
    save = dict(initial, edit_token=str(uuid4()))
    data(client.put(path, json=dict(save, revision=0)))
    before = data(client.get(path))
    assert before['direction'] == initial['direction']
    if 'combined' in steps:
        for key in ('knock', 'turn'):
            invalid = deepcopy(initial['direction'])
            placements = invalid['cues'][key]['placements']
            if key == 'knock':
                placements.append(dict(placements[-1], start=3.5))
            else:
                placements[0]['start'] = 3.25
            assert client.put(path, json=dict(save, revision=1, direction=invalid)).status_code == 422
        assert data(client.get(path)) == before
    initial_count = len(receipts)
    split = route in ('split', 'adaptive')
    previous = {}
    for index, role in enumerate(steps, 1):
        replies.queue.extend([(lookup, 'tool_calls'), (propose, 'stop')] * (3 if split and role == 'combined' else 1))
        selection = dict(art_place='') if role == 'art' else {role: True}
        if role == 'combined':
            selection = dict(collaboration='split' if split else 'combined')
        if role in ('redo', 'conflict'):
            selection = dict(camera=True, redo=True, reveal_check=True,
                             suggestion='低机位' if role == 'redo' else '提前清晰露脸')
        target = dict(TARGETS, combined='knock', redo='mill', conflict='mill')[role]
        body = dict(target=target, request_id=str(uuid4()), revision=before['revision'],
                    edit_token=save['edit_token'], **selection)
        start = monotonic()
        count = len(receipts)
        accepted = client.post(path + '/direction-tasks', json=body)
        task = execute(client, worker, accepted)
        assert task['task_id'] == data(accepted)['task_id'] and task['operation_key'] == 'shooting_direction'
        assert task['status'] == 'succeeded', task['error']
        total = task['usage']['plan']
        summary(route, receipts[initial_count:], task, monotonic() - start, 16)
        pairs = index + (2 if split else 0)
        assert total['requests'] == 2 * pairs and total['tools'] == pairs
        usage = {key: value - previous.get(key, 0) for key, value in total.items() if value is not None}
        previous = total
        assert sum(stage['requests'] for stage in task['usage']['stages'].values()) == usage['requests']
        print(role, task['task_id'], usage, round((monotonic() - start) * 1000), flush=True)
        if split and role == 'combined':
            scopes, proposals = split_parts(receipts[count:], task['result'], {'art', 'camera', 'sound'})
            assert data(client.get(path)) == before
            direction = dict(before['direction'])
            for key, scope in scopes.items():
                apply(direction, key, scope, task['result']['parts'][key], proposals[key])
        else:
            assert usage['requests'] == 2 and usage['tools'] == 1 and usage['corrections'] == 0
            first, second = receipts[count:]
            assert first['http'] == second['http'] == 200
            call, = first['response']['choices'][0]['message']['tool_calls']
            assert call['function'] == dict(name='read_direction_scope', arguments='{}')
            feedback = second['request']['messages'][-1]
            assert feedback['role'] == 'tool' and feedback['tool_call_id'] == call['id']
            scope = json.loads(feedback['content'])
            proposal = json.loads(second['response']['choices'][0]['message']['content'])
            assert data(client.get(path)) == before
            direction = dict(before['direction'])
            result = task['result']
            roles = {'art', 'sound', 'camera'} if role == 'combined' else {role}
            instruction = first['request']['messages'][0]['content']
            if role in ('redo', 'conflict'):
                roles = {'camera'}
                camera = scope['camera']
                assert scope['redo'] and camera['previous'] == direction['camera']['mill']
                assert camera['blocking'] == direction['blocking']
                assert camera['environment'] == direction['art']['mill']['text']
                assert camera['reveal'] == dict(sound=direction['sound'], editing=direction['editing']['mill'])
                assert result['reveal'] == proposal['reveal']
                proposal = proposal['camera']
            assert {k for k in (*TARGETS, 'objects', 'direction') if k + '：' in instruction} == roles
            assert '海浪' not in json.dumps(second['request'], ensure_ascii=False)
            if role == 'conflict':
                assert result['status'] == 'blocked' and result['reveal']['requires'] == ['reveal']
                invalid = dict(direction, camera=dict(direction['camera'], mill=dict(video_ratio='', text=result['text'])))
                attempt = dict(save, revision=before['revision'], direction=invalid, direction_task_id=task['task_id'])
                assert client.put(path, json=attempt).status_code == 409
                assert data(client.get(path)) == before
                continue
            if role == 'combined':
                assert set(scope['parts']) == set(result['parts']) == set(proposal) == roles
                for key in roles:
                    apply(direction, key, scope['parts'][key], result['parts'][key], proposal[key])
            else:
                apply(direction, next(iter(roles)), scope, result, proposal)
        adopt = dict(save, revision=before['revision'], direction=direction, direction_task_id=task['task_id'])
        if role == 'redo':
            assert before['design_reviews'] == {'camera': {'mill': ['blocking', 'spaces']}, 'sound': {'knock': ['spaces']}}
            assert '低机位' in direction['camera']['mill']['text']
            assert client.put(path, json=dict(adopt, direction=dict(direction, blocking={}))).status_code == 409
        data(client.put(path, json=adopt))
        reopened = data(client.get(path))
        assert reopened['revision'] == before['revision'] + 1
        assert reopened['direction'] == direction
        for key in ('requirements', 'structured_script', 'production_objects', 'shooting_order'):
            assert reopened[key] == before[key]
        before = reopened
        if role == 'combined':
            # 先采用美术，才能人工核定相应场次的共享空间。
            space = dict(targets=['mill'], layout=direction['art']['mill']['text'], passage=PATH,
                         visibility='转身后仅见轮廓', audibility='走廊尽头传到车间门口')
            data(client.put(path, json=dict(save, revision=before['revision'], direction=dict(direction, spaces=[space]))))
            before = data(client.get(path))
            assert {**before['direction'], 'spaces': []} == dict(direction, spaces=[])
    return before


def apply(direction, role, scope, row, proposal):
    scene, = scope['scenes']
    items = scene['items']
    assert scene['id'] == 'mill'
    expected = {'sound': [KNOCK], 'blocking': [TURN]}.get(role, [KNOCK, TURN])
    assert [item['text'] for item in items] == expected
    assert all([p['name'] for p in item['participants']] == ['林渡'] for item in items)
    if role in ('performance', 'editing', 'sound'):
        for item in items:
            assert item['cue'] == direction['cues'][item['id']]
    if 'spaces' in direction and role in ('performance', 'blocking', 'camera'):
        space = scope[role]['space']
        assert space['passage'] == PATH and space['visibility'] == '转身后仅见轮廓'
    if role == 'editing' and 'sound' in direction:
        assert items[0]['sound'] == direction['sound']['knock']
        assert items[1]['participants'][0]['performance'] == direction['performance']['lin']
    if role == 'blocking' and 'performance' in direction:
        assert scope['blocking']['performance'] == direction['performance']
    assert scope['statement'] == LIMIT and scope['decisions'] == {'mill': PATH}
    assert row['target'] == scope['target'] == TARGETS[role]
    assert row['status'] == 'candidate' and row['text'].startswith(proposal['text'])
    assert row['excerpt'] == (TURN if role in ('blocking', 'performance') else KNOCK)
    if role == 'art':
        assert PATH in row['text'] and '走廊' in row['text']
        value = dict(text=row['text'], place_id='')
    elif role == 'camera':
        assert '轮廓' in row['text'] and PATH in row['text'] and LIMIT in row['text']
        for item in proposal.get('coordination', {}).values():
            assert item in row['text']
        value = dict(text=row['text'], video_ratio='')
    elif role == 'performance':
        assert '第4' in row['text'] and TURN in row['text']
        value = row['text']
    else:
        value = row[role]
        assert all(value[key] == item for key, item in proposal[role].items())
        if role == 'sound':
            assert value['coverage'] == '仅一组3声' and value['delivery'] == '走廊尽头'
            assert value['layers'] == '身后走廊尽头传来三声敲击。压低环境声，无人声'
        elif role == 'blocking':
            move, = value['moves']
            assert move['start'] == '车间门口' and move['path'] == '原地转身'
            assert value['trigger'] == '第三声结束后才转身' and value['continuity'] == PATH
        else:
            if 'sound' in direction:
                assert '仅一组3声' in value['coverage']
            assert TURN in value['coverage'] and LIMIT in value['coverage'] and value['continuity'] == KNOCK
    direction[role] = {**direction.get(role, {}), row['target']: value}


def propose(request):
    scope = json.loads(request['messages'][-1]['content'])
    print('反馈', scope, flush=True)
    if 'parts' in scope:
        return json.dumps({key: decide(part) for key, part in scope['parts'].items()}, ensure_ascii=False)
    return json.dumps(decide(scope), ensure_ascii=False)


def decide(part):
    scene, = part['scenes']
    path = part['decisions'][scene['id']]
    items = scene['items']
    row = dict(target=part['target'], status='candidate', excerpt=items[0]['text'])
    if 'art' in part:
        row['text'] = path + '，门口接身后走廊，尽头背光压暗标识'
    elif 'camera' in part:
        row['text'] = '侧后固定机位交代' + path + '，' + items[-1]['text'] + part['statement']
        camera = part['camera']
        if 'reveal' in camera:
            move, = camera['blocking']['turn']['moves']
            conflict = '露脸' in part['suggestion'] and '不揭示' in part['statement']
            review = dict(conflict=part['suggestion'] if conflict else '未见冲突',
                          risk='反光效果待核', hint=camera['space']['visibility'],
                          reference='只读文字', impact=camera['reveal']['sound']['knock']['layers'],
                          requires=['reveal'] if conflict else [])
            if conflict:
                row.update(status='blocked', text='提前露脸违反揭示限制，请导演取舍',
                           attempts='收紧构图仍须露脸', excluded=['crop'])
            else:
                row['text'] = part['suggestion'] + '压暗面部，' + path + '，' + part['statement']
                row['coordination'] = dict(gaze=move['end'], movement=move['path'] + '不出画',
                                           axis=move['start'] + '为轴保持同侧', visibility=review['hint'])
            return dict(camera=row, reveal=review)
    elif 'sound' in part:
        item, = items
        cue = item['cue']
        row['text'] = item['text'].split('，')[1] + '压低环境声，无人声'
        row['sound'] = dict(layers=row['text'], delivery=cue['placements'][0]['position'],
                            coverage=f"仅一组{cue['count']}声")
    elif 'performance' in part:
        row['excerpt'] = items[-1]['text']
        cue = items[-1]['cue']
        row['text'] = f"{part['performance']['name']}屏息至第{cue['placements'][0]['start']}秒，" + row['excerpt']
    elif 'blocking' in part:
        (participant, start), = part['blocking']['positions'].items()
        row['text'] = row['excerpt'].split('，')[0]
        move = dict(participant=participant, start=start, path='原地转身', end='面朝走廊尽头',
                    facing='背对走廊', focus='走廊尽头', speed='第三声结束后', contact='', reaction='屏息', needs_passage=False)
        row['blocking'] = dict(trigger=row['text'], continuity=path, moves=[move], outcome='none')
    elif 'editing' in part:
        sound = items[0].get('sound')
        lead = sound['coverage'] if sound else '按共用时机'
        row['text'] = lead + '，保持长镜头，' + items[-1]['text'] + part['statement']
        row['editing'] = dict(coverage=row['text'], continuity=items[0]['text'])
    return row
