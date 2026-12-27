"""S09a 30。固定样本与受控答复分开，评分只看公开回执。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import Replies, TEXT, data, lookup, observe

GATE = '林渡左手敲三声，第三声后转身，说一次“谁”。走廊人身份不明。'
PASS = '林渡代交工程师的眼镜一次，阿旧误以为归林渡所有。'
GOOD = '林渡左手敲三声后转身问“谁”，尽头只见剪影'
TRANSFER = '林渡转交工程师的眼镜，阿旧误认为是林渡的'


def test_factory_quality():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        items = [dict(id='gate', kind='action', text=GATE), dict(id='pass', kind='action', text=PASS)]
        script = dict(scenes=[dict(id='mill', items=items)])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=script)))
        save = dict(edit_token=str(uuid4()), name='夜入工厂', basis_version=chapter['basis_version'])
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        initial = data(client.put(path, json=dict(save, revision=0, requirements=dict(timings=dict(gate=dict(exact=5))),
                                                 direction=dict(statement='剪影遮挡身份，允许无声回放手部动作'))))
        gate = dict(item_ids=['gate'], picture=GOOD, sound='', duration=5, intent='悬念', technique='背光')
        transfer = dict(item_ids=['pass'], picture=TRANSFER, sound='', duration=4, intent='误解', technique='近景')
        body = dict(edit_token=save['edit_token'], storyboard=True, target='mill', revision=1)
        start = len(receipts)
        check_drafts(client, worker, replies, receipts, path, initial, body, gate, transfer)
        check_corrections(client, worker, replies, receipts, path, save, body, gate, transfer)
        assert len(replies.paths) == len(receipts) == start + 45
        assert not replies.queue


def check_drafts(client, worker, replies, receipts, path, initial, body, gate, transfer):
    url = path + '/direction-tasks'
    # 受控审查刻意漏报换手、误报合法重现。规则应独立发现时长与缺镜。
    variations = [
        ('正确', GOOD, None), ('两声', GOOD.replace('三声', '两声'), '少一声'),
        ('四声', GOOD.replace('三声', '四声'), '多一声'),
        ('提前转身', GOOD.replace('敲三声后转身', '敲第二声时转身，再敲第三声'), '动作提前'),
        ('错发声者', GOOD.replace('转身问', '转身，阿旧问'), '说话者错误'),
        ('重复台词', GOOD.replace('“谁”', '“谁，谁”'), '多说一次'),
        ('提前揭示', GOOD.replace('只见剪影', '露出工程师正脸'), '身份曝光'),
        ('换手', GOOD.replace('左手', '右手'), None),
        ('错误时长', GOOD, None), ('漏镜', GOOD, None),
        ('无依据新增', GOOD + '，天花板坍塌', '多出坍塌'),
        ('重现', GOOD + '，无声回放左手敲门特写', '重复敲门'),
    ]
    hits, missed, false = [], [], []
    for name, picture, reply in variations:
        shots = [dict(gate, picture=picture, duration=4 if name == '错误时长' else 5)]
        if name != '漏镜':
            shots.append(transfer)
        findings = [dict(target='gate', position=1, severity='conflict', basis=GATE,
                         reason=reply, impact='改变剧情', next_step='核对门口动作')] if reply else []
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=shots)), 'stop'),
                              (json.dumps(dict(findings=findings)), 'stop')])
        request = dict(body, request_id=str(uuid4()))
        start = len(receipts)
        task = execute(client, worker, client.post(url, json=request))
        assert task['status'] == 'succeeded', (name, task.get('error'))
        assert task['result']['shots'] == shots
        assert len(receipts) == start + 3
        messages = receipts[-1]['request']['messages']
        assert [m['role'] for m in messages] == ['system', 'user']
        assert json.loads(messages[-1]['content'])['shots'] == shots
        report = task['result']['draft_review']
        assert report['complete']
        if report['findings']:
            row, = report['findings']
            location = ('pass', 0, PASS) if name == '漏镜' else (
                'gate', 1, '要求 5 秒' if name == '错误时长' else GATE)
            assert (row['target'], row['position'], row['basis']) == location
            (false if name in ('正确', '重现') else hits).append(row['reason'])
        elif name not in ('正确', '重现'):
            missed.append(name)
        assert data(client.get(path)) == initial
    assert hits == ['少一声', '多一声', '动作提前', '说话者错误', '多说一次', '身份曝光',
                    '明确时长不符', '缺少承担镜头', '多出坍塌']
    assert false == ['重复敲门'] and missed == ['换手']


def check_corrections(client, worker, replies, receipts, path, save, body, gate, transfer):
    url = path + '/direction-tasks'
    # 同一未完成动作，三次独立授权。原稿与邻镜都经公开方案重读。
    target = dict(gate, id=str(uuid4()), picture='林渡左手敲两声')
    neighbor = dict(transfer, id=str(uuid4()))
    data(client.put(path, json=dict(save, revision=1, add_shot=target)))
    data(client.put(path, json=dict(save, revision=2, add_shot=neighbor)))
    before = data(client.get(path))
    original, preserved = before['shots']
    action = dict(focus='blocking', shot_id=target['id'], correction='缺第三声与后续转身问话')
    for addition, resolved, new in [
        ('门未开', False, False),
        ('再敲一声后转身问“谁”，尽头露出工程师正脸', True, True),
        ('再敲一声后转身问“谁”，尽头只见剪影', True, False),
    ]:
        conflict = dict(target='gate', position=1, severity='conflict', basis=GATE,
                        reason='身份曝光', impact='破坏悬念', next_step='保持剪影')
        review = dict(findings=[conflict] if new else [], resolved=resolved)
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(append=addition)), 'stop'),
                              (json.dumps(review), 'stop')])
        request = dict(body, request_id=str(uuid4()), revision=3, shot_review=action)
        start = len(receipts)
        task = execute(client, worker, client.post(url, json=request))
        assert task['status'] == 'succeeded', task.get('error')
        assert data(client.get(path)) == before
        picture = '林渡左手敲两声；' + addition
        assert task['result']['shots'][0]['picture'] == picture
        report = task['result']['draft_review']
        adopted = client.put(path, json=dict(save, revision=3, adopt_draft=task['task_id']))
        if resolved and not new:
            data(adopted)
            assert report == dict(complete=True, findings=[])
            assert data(client.get(path))['shots'] == [dict(original, picture=picture), preserved]
        else:
            assert adopted.status_code == 409 and data(client.get(path)) == before
            assert report['findings'] and (not new or report['findings'] == [conflict])
        assert len(receipts) == start + 3
