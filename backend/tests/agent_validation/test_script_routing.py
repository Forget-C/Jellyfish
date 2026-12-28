"""共用受理只交付获准的剧本候选或报告。"""
from contextlib import closing
import json
import sqlite3
from uuid import uuid4

import pytest

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider, task_cap
from .test_admission import execute
from .test_script_batches import plan, roster, setup_script


@pytest.mark.parametrize('request_cap', [None, 2])
def test_script_routing(request_cap):
    raw = '场1 山顶\n雪停。'
    answers = [roster(raw), plan('雪停。'), (json.dumps(dict(changes=[dict(index=0, text='雪已停。')])), 'stop'),
               (json.dumps([dict(index=0, finding='等价转述')]), 'stop'), roster(raw), plan('雪停。')]
    endpoint = CHAPTER + '/analysis/tasks'
    with workload(iter(answers), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, database, receipts, launch):
        worker = launch()
        read, body = setup_script(client, worker, raw)
        before = read()
        history = client.get(CHAPTER + '/history').json()

        def submit(request, key):
            accepted = client.post(endpoint, json=request)
            assert accepted.is_success, accepted.text
            task = execute(client, worker, accepted)
            check_receipt(database, task['task_id'], before['basis_version'], 'chapter_analysis', request_cap)
            assert task['status'] == 'succeeded', task['error']
            result = task['result']
            assert result['budget']['task']['limits']['requests'] == (request_cap or 3)
            outputs = {'script_candidate', 'rewrite_report', 'semantic_report'}
            assert outputs.intersection(result) == {key}
            assert result[key] and not result['applied'] and not result['events']
            if key == 'rewrite_report':
                assert result[key]['changes'] == [dict(target='item', text='雪已停。')]
            if key == 'semantic_report':
                assert result[key]['items'][0]['finding'] == '等价转述'
            for layer in ('task', 'operation'):
                assert result['budget'][layer]['used']['requests'] == 1
            assert execute(client, worker, client.post(endpoint, json=request)) == task
            assert read() == before and client.get(CHAPTER + '/history').json() == history
            body['followup'] = dict(task_id=task['task_id'], intent='reanalyze_with_new_budget')
            return json.loads(receipts[-1]['request']['messages'][-1]['content'])

        assert submit(body, 'script_candidate')['raw_text'] == raw
        scene = dict(id='scene', items=[dict(id='item', kind='action', text='雪停了。')])
        rewrite = dict(body, request_id=str(uuid4()), spans=[], rewrite=dict(targets=[dict(position=1, scene=scene)]))
        assert client.post(endpoint, json=dict(rewrite, scope='first')).status_code == 422
        assert client.post(endpoint, json=dict(rewrite, basis_version='stale')).status_code == 409
        change = submit(rewrite, 'rewrite_report')
        assert change['rewrite'] == ['item'] and '山顶' not in json.dumps(change, ensure_ascii=False)
        spans = [dict(start=raw.index('雪'), end=len(raw))]
        review = dict(body, request_id=str(uuid4()), spans=spans,
                      semantic=dict(mode='targeted', items=[dict(text='雪已停。', spans=spans)]))
        assert client.post(endpoint, json=dict(review, spans=body['spans'])).status_code == 422
        checked = submit(review, 'semantic_report')
        assert checked['semantic'] == 'targeted' and 'raw_text' not in checked
        assert checked['items'][0]['sources'] == [dict(start=raw.index('雪'), excerpt='雪停。')]
        assert len(receipts) == 4

        drafts = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
        draft = dict(project_id='project', draft_id=str(uuid4()), raw_text=raw)
        identity = execute(client, worker, client.post(drafts, json=dict(
            draft, scope='identity_reading', request_id=str(uuid4()))))
        assert identity['result']['identity_reading']['complete']
        conversion = dict(draft, scope='script', request_id=str(uuid4()), spans=body['spans'],
                          previous_task_id=identity['task_id'])
        assert client.post(drafts, json=dict(conversion, previous_task_id=body['followup']['task_id'])).status_code == 409
        converted = execute(client, worker, client.post(drafts, json=conversion))
        assert converted['status'] == 'succeeded', converted
        assert converted['result']['script_candidate']['conversion']['task_id'] == converted['task_id']
        assert not converted['result']['applied'] and identity['result']['draft_id'] == draft['draft_id']
        check_receipt(database, converted['task_id'], identity['task_id'], 'chapter_draft_analysis', request_cap)
        assert execute(client, worker, client.post(drafts, json=conversion)) == converted
        wrong = dict(body, request_id=str(uuid4()), followup=dict(body['followup'], task_id=converted['task_id']))
        assert client.post(endpoint, json=wrong).status_code == 409
        assert read() == before and len(receipts) == 6


def check_receipt(database, task, version, target, request_cap):
    with closing(sqlite3.connect(database)) as db:
        kind, owner, snapshot, state = db.execute(
            'SELECT kind, target_type, input_snapshot, execution_progress FROM tasks WHERE id=?', (task,)
        ).fetchone()
    frozen = json.loads(snapshot)
    assert (kind, owner) == ('chapter_analysis', target)
    assert frozen['agent_request']['scope'] == 'script' and frozen['agent_input']['script_basis'] == version
    assert frozen['operation_root'] == task and frozen['source_limits']['task']['requests'] == (request_cap or 3)
    call, = json.loads(state)['calls'].values()
    print(task, target, call['status'], call['operation'])
    assert call['operation'] == task and call['status'] == 'received' and call['settled']['requests'] == 1


@pytest.mark.parametrize('truncated', [False, True])
def test_adopt_then_rewrite(truncated):
    raw = '场1 山顶\n雪停。\n场2 独立情境 海边\n潮涨。'
    answers = [roster(raw), plan('雪停。'), plan('潮涨。'),
               (json.dumps(dict(changes=[dict(index=0, text='雪已停。')])), 'stop')]
    endpoint = CHAPTER + '/analysis/tasks'
    if truncated:
        answers[2:3] = [(answers[2][0], 'length'), plan('雪停。')]
    with workload(iter(answers), provider_handler=provider) as (client, _, receipts, launch):
        worker = launch()
        read, body = setup_script(client, worker, raw)
        before = read()
        task = execute(client, worker, client.post(endpoint, json=body))
        assert task['status'] == 'succeeded' and not task['result']['applied']
        candidate = task['result']['script_candidate']
        assert [json.loads(row['request']['messages'][1]['content'])['raw_text']
                for row in receipts[1:]] == ['场1 山顶\n雪停。', '场2 独立情境 海边\n潮涨。']
        assert read() == before
        saved = client.patch(CHAPTER, json=dict(expected_basis_version=before['basis_version'],
                                                structured_script=candidate))
        if truncated:
            assert saved.status_code == 409 and '先核对' in saved.text
            assert not task['result']['goal']['complete'] and read() == before
            assert task['result']['script_waits'][0]['excerpt'] == '潮涨。'
            assert len(receipts) == 3
            # 只重新授权第一场，未核对的候选不可直接采用。
            partial = task
            request = dict(body, request_id=str(uuid4()), spans=[dict(start=0, end=raw.index('\n场2'))],
                           followup=dict(task_id=partial['task_id'], intent='reanalyze_with_new_budget'))
            task = execute(client, worker, client.post(endpoint, json=request))
            assert task['status'] == 'succeeded', task.get('error')
            assert len(receipts) == 4 and '潮涨' not in json.dumps(receipts[-1]['request'], ensure_ascii=False)
            candidate = task['result']['script_candidate']
            saved = client.patch(CHAPTER, json=dict(expected_basis_version=before['basis_version'],
                                                    structured_script=candidate))
            previous = client.get('/api/v1/film/tasks/' + partial['task_id'] + '/result').raise_for_status()
            assert previous.json()['data']['result']['script_candidate'] == partial['result']['script_candidate']
        if truncated:
            proof = candidate['conversion']
            assert (proof['start'], proof['end']) == (0, raw.index('\n场2'))
        else:
            assert task['result']['goal']['complete']
        assert saved.is_success, saved.text
        adopted = read()
        first, *others = adopted['structured_script']['scenes']
        assert len(others) == int(not truncated)
        rewrite = dict(scope='script', request_id=str(uuid4()), basis_version=adopted['basis_version'],
                       rewrite=dict(targets=[dict(position=1, scene=first)]),
                       followup=dict(task_id=task['task_id'], intent='reanalyze_with_new_budget'))
        revised = execute(client, worker, client.post(endpoint, json=rewrite))
        assert revised['status'] == 'succeeded', revised
        assert read() == adopted
        assert len(receipts) == 4 + int(truncated) and '潮涨' not in json.dumps(receipts[-1]['request'], ensure_ascii=False)
        change, = revised['result']['rewrite_report']['changes']
        item, = candidate['scenes'][0]['items']
        assert change == dict(target=item['id'], text='雪已停。')
        item.update(text=change['text'], revision=dict(task_id=revised['task_id'], generated=change['text'], source=False))
        saved = client.patch(CHAPTER, json=dict(expected_basis_version=adopted['basis_version'],
                                                structured_script=candidate))
        assert saved.is_success, saved.text
        final = read()
        original = client.get('/api/v1/film/tasks/' + task['task_id'] + '/result').raise_for_status().json()['data']
        assert original['result']['script_candidate']['scenes'][0]['items'][0]['text'] == '雪停。'
        assert final['raw_text'] == raw
        assert final['structured_script']['scenes'] == [candidate['scenes'][0], *others]
        assert final['structured_script']['conversion']['task_id'] == task['task_id']
        storyboard_from_saved_script(client, worker, final, answers, receipts)


def storyboard_from_saved_script(client, worker, chapter, answers, receipts):
    """只用已保存的首场及工具实际返回的条目生成镜头。"""
    from .test_shooting_factory import data, lookup

    first = chapter['structured_script']['scenes'][0]
    path = CHAPTER + '/shooting-plans/' + str(uuid4())
    save = dict(edit_token=str(uuid4()), name='山顶', basis_version=chapter['basis_version'])
    initial = data(client.put(path, json=dict(save, revision=0)))

    def propose(request):
        item = json.loads(request['messages'][-1]['content'])['scenes'][0]['items'][0]
        shot = dict(item_ids=[item['id']], picture=item['text'], intent='交代', technique='远景', sound='', duration=4)
        return json.dumps(dict(shots=[shot]))

    start = len(receipts)
    answers.extend([(lookup, 'tool_calls'), (propose, 'stop'), ('{"findings":[]}', 'stop')])
    body = dict(edit_token=save['edit_token'], request_id=str(uuid4()), revision=1, storyboard=True, target=first['id'])
    draft = execute(client, worker, client.post(path + '/direction-tasks', json=body))
    assert draft['status'] == 'succeeded', draft.get('error')
    assert len(receipts) == start + 3
    assert '潮涨' not in json.dumps([r['request'] for r in receipts[start:]], ensure_ascii=False)
    assert data(client.get(path)) == initial
    saved = data(client.put(path, json=dict(save, revision=1, adopt_draft=draft['task_id'])))
    assert data(client.get(path)) == saved and len(receipts) == start + 3
    shot, = saved['shots']
    assert shot['picture'] == '雪已停。' and shot['item_ids'] == [first['items'][0]['id']]
    print(draft['task_id'], saved['revision'], len(receipts))
