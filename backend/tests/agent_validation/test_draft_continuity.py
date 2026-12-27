"""按原任务重读草案连续性审查与用量。"""
import asyncio
from hashlib import sha256
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, task_cap, wait_for, workload
from .shooting_baseline import stream_provider
from .test_shooting_batch import data
from .test_shooting_single import seed_reference


@pytest.mark.parametrize('case', ['rule', 'conflict', 'insufficient_basis', 'suggestion', 'clean', 'limited'])
def test_draft_continuity(case):
    assert not (BACKEND / '.env').exists()
    first, second = '镜1：固定机位，右手举伞。', '镜2：特写伞柄。'
    raw = first + second
    sent = []
    limit = 1 if case == 'limited' else None
    beat = '镜头推进' if case == 'rule' else '右手举伞'
    close = '左手握伞' if case == 'conflict' else '伞柄特写'
    findings = {
        'conflict': ('hold.beat 右手举伞与 close.beat 左手握伞之间没有换手动作', '保持右手握伞'),
        'insufficient_basis': ('close.beat 伞柄特写未交代能否看清持伞手，无法核实与前镜的衔接', '核实持伞手是否入画'),
        'suggestion': ('close.beat 伞柄特写可呼应前镜举伞动作', '可突出伞柄纹理'),
    }
    issues = [dict(kind=case, shot_ids=['hold', 'close'], requirements=findings[case][0],
                   suggestion=findings[case][1])] if case in findings else []

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        sent.append(inputs)
        if request.get('tools'):
            return '请先核对持伞手，已保留草案。'
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=issues))
        obj = inputs['objects'][0]['id']
        return json.dumps(dict(shots=[
            dict(id='hold', excerpt=first, object_ids=[obj], beat=dict(state='proposal', text=beat)),
            dict(id='close', excerpt=second, object_ids=[obj], beat=dict(state='proposal', text=close))]))

    with workload(reply, worker_env=task_cap(limit), provider_handler=stream_provider) as (client, database, receipts, launch):
        asyncio.run(seed_reference(database))
        data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')

        def read():
            return data(client.get(path, params=query))

        scene = dict(id='a', title='雨天', selected=True, span=dict(start=0, end=len(raw)), shooting_strategy='original')
        draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                             stage='configure', scenes=[scene])))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=query, json=dict(action='open')))
        edit = dict(revision=draft['revision'], scene_id='a', scope='object', object_id='new',
                    choices={'new': 'manual'}, expected_images={'new': 'blue'},
                    object_kind='prop', object_action='add', object_name='伞')
        draft = data(client.put(path + '/context', params=query, json=edit))
        manual, = draft['contexts']['a']['objects']
        data(client.post(path + '/generate', params=query, json=dict(revision=draft['revision'], request_id=str(uuid4()))))
        worker = launch()

        def finished():
            return read()['runs'][0]['status'] in ('failed', 'succeeded')

        wait_for(worker, finished)
        original, = read()['runs']
        task = original['task_id']
        usage = data(client.get('/api/v1/film/tasks/' + task + '/result'))['usage']
        print(case, task, original['review_status'], [i['size'] for i in receipts])
        assert not data(client.get(CHAPTER + '/canvases', params=query))['items']
        assert usage['plan']['requests'] == len(receipts) == (1 if limit else 2 + int(case in ('conflict', 'insufficient_basis')))
        if limit:
            assert original['status'] == 'failed' and original['review_status'] is None
            return
        assert sum('storyboard_draft' in req for req in sent) == 1
        assert original['status'] == 'succeeded' and original['candidate_revision']
        assert original['review_status'] == ('passed' if case in ('clean', 'suggestion') else 'pending')
        a, b = sent[1]['storyboard_draft']['shots']
        assert [a['beat']['text'], b['beat']['text']] == [beat, close]
        assert a['object_ids'] == b['object_ids'] == [manual['id']]
        assert original['shots'] == [first, second]
        assert original['shot_supplements'] == [[beat], [close]]
        if case == 'rule':
            issue, = original['issues']
            assert issue['kind'] == 'conflict' and issue['shot_ids'] == ['hold']
            assert '固定机位' in issue['requirements'] and beat in issue['requirements']
        else:
            assert original['issues'] == [{**issue, 'prompt_unit_ids': [], 'repair_targets': []} for issue in issues]
