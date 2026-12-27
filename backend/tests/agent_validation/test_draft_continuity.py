"""按原任务重读草案连续性审查与用量。"""
import asyncio
from hashlib import sha256
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, task_cap, wait_for
from .storyboard_receipts import storyboard_workload
from .shooting_baseline import stream_provider
from .test_shooting_batch import data
from .test_shooting_single import seed_reference


@pytest.mark.parametrize('case', ['rule', 'conflict', 'insufficient_basis', 'suggestion', 'clean', 'limited',
                                  'describe', 'neighbor', 'repair', 'repair_last', 'repair_limited', 'new_conflict', 'repeat_repair', 'overshoot'])
def test_draft_continuity(case):
    assert not (BACKEND / '.env').exists()
    first, second = '镜1：固定机位，右手举伞。', '镜2：特写伞柄。'
    raw = first + second
    sent = []
    limit = {'limited': 1, 'repair_limited': 4, 'repair_last': 5}.get(case)
    beat = '镜头推进' if case == 'rule' else '右手举伞'
    repair = case in ('repair', 'repair_last', 'repair_limited', 'new_conflict', 'repeat_repair', 'overshoot')
    close = '左手握伞' if repair or case == 'conflict' else '伞柄特写'
    findings = {
        'conflict': ('hold.beat 右手举伞与 close.beat 左手握伞之间没有换手动作', '保持右手握伞'),
        'insufficient_basis': ('close.beat 伞柄特写未交代能否看清持伞手，无法核实与前镜的衔接', '核实持伞手是否入画'),
        'suggestion': ('close.beat 伞柄特写可呼应前镜举伞动作', '可突出伞柄纹理'),
    }
    issues = [dict(kind=case, shot_ids=['hold', 'close'], requirements=findings[case][0],
                   suggestion=findings[case][1])] if case in findings else []

    if case == 'neighbor':
        issues = [dict(kind='insufficient_basis', shot_ids=['hold'], requirements='前镜伞面颜色不明', suggestion='核对伞面')]
    if repair:
        target = dict(shot_id='close', field_id='beat')
        issues = [dict(kind='conflict', shot_ids=['hold', 'close'], requirements=findings['conflict'][0],
                       suggestion='保持右手握伞', repair_targets=[target])]

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        sent.append(inputs)
        if request.get('tools'):
            if case == 'repeat_repair' and len(sent) == 6:
                return [dict(id='retry', type='function', function=dict(name='repair_storyboard_issue',
                             arguments=json.dumps(dict(issue=0, approach='仍然用右手持伞'))))]
            if repair and request['messages'][-1]['role'] != 'tool':
                return [dict(id='hand', type='function', function=dict(name='repair_storyboard_issue',
                             arguments=json.dumps(dict(issue=0, approach='保持右手握伞'))))]
            return '请先核对持伞手，已保留草案。'
        if 'repair_targets' in inputs:
            edits = [dict(**target, text='右手握伞')]
            if case == 'overshoot':
                edits.append(dict(shot_id='hold', field_id='beat', text='左手举伞'))
            return json.dumps(dict(edits=edits))
        if 'recheck_shot_ids' in inputs:
            new = dict(kind='conflict', shot_ids=['close'], requirements='右手遮挡伞柄特写', suggestion='调整持握位置')
            return json.dumps(dict(issues=[new] if case in ('repeat_repair', 'new_conflict') else []))
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=issues))
        obj = inputs['objects'][0]['id']
        return json.dumps(dict(shots=[
            dict(id='hold', excerpt=first, object_ids=[obj], beat=dict(state='proposal', text=beat)),
            dict(id='close', excerpt=second, object_ids=[obj], beat=dict(state='proposal', text=close))]))

    with storyboard_workload(reply, worker_env=task_cap(limit), provider_handler=stream_provider) as (client, database, receipts, launch):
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
        if repair:
            print(usage['plan'], original['issues'])
            assert usage['plan']['requests'] == len(receipts)
            if case == 'repair_limited':
                assert len(receipts) == 3
                assert usage['plan']['corrections'] == 0
                assert original['review_status'] == 'pending'
                assert original['shot_supplements'] == [[beat], [close]]
                assert not any('repair_targets' in req for req in sent)
                return
            passed = case in ('repair', 'repair_last')
            if passed:
                assert len(receipts) == 5
            assert usage['plan']['corrections'] == 1
            assert original['shots'] == [first, second]
            assert original['review_status'] == ('passed' if passed else 'pending')
            assert original['shot_supplements'] == [[beat], ['右手握伞' if passed else close]]
            if case == 'overshoot':
                assert original['issues'][0]['requirements'] == findings['conflict'][0]
                return
            check, = [req for req in sent if 'recheck_shot_ids' in req]
            assert check['recheck_shot_ids'] == ['hold', 'close']
            assert all(shot['object_ids'] == [manual['id']] for shot in check['storyboard_draft']['shots'])
            if case == 'repeat_repair':
                assert original['status'] == 'succeeded' and original['candidate_revision']
                assert len(receipts) == 6
                assert usage['plan']['tools'] == 2
            if case in ('repeat_repair', 'new_conflict'):
                assert original['issues'][0]['requirements'] == findings['conflict'][0]
                feedback = receipts[-1]['request']['messages'][-1]
                assert feedback['role'] == 'tool' and '右手遮挡伞柄特写' in feedback['content']
            return
        assert usage['plan']['requests'] == len(receipts) == (1 if limit else 2 + int(case in ('conflict', 'insufficient_basis', 'neighbor')))
        if limit:
            assert original['status'] == 'failed' and original['review_status'] is None
            return
        assert sum('storyboard_draft' in req for req in sent) == 1
        assert original['status'] == 'succeeded' and original['candidate_revision']
        assert original['review_status'] == ('passed' if case in ('clean', 'suggestion', 'describe') else 'pending')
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

        if case in ('describe', 'neighbor'):
            description = '右手握住伞柄。'
            data(client.post(path + '/revise', params=query, json=dict(
                revision=read()['revision'], task_id=task, number=2, action='describe', description=description)))
            wait_for(worker, finished)
            revised, = read()['runs']
            assert revised['task_id'] != task
            assert revised['review_status'] == ('pending' if case == 'neighbor' else 'passed')
            assert revised['issues'] == original['issues']
            local = data(client.get('/api/v1/film/tasks/' + revised['task_id'] + '/result'))['usage']
            print(revised['task_id'], local['stages'], [i['size'] for i in receipts])
            assert local['plan']['requests'] == len(receipts) == usage['plan']['requests'] + 1
            assert sent[-1]['recheck_shot_ids'] == ['hold', 'close']
            assert revised['shots'] == [first, second]
            assert revised['manual_descriptions'] == {'1': description}
            assert local['stages']['additional']['requests'] == 1
