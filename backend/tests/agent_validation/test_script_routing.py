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


def test_adopt_then_rewrite():
    raw = '场1 山顶\n雪停。\n场2 独立情境 海边\n潮涨。'
    answers = [roster(raw), plan('雪停。'), plan('潮涨。'),
               (json.dumps(dict(changes=[dict(index=0, text='雪已停。')])), 'stop')]
    endpoint = CHAPTER + '/analysis/tasks'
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
        assert saved.is_success, saved.text
        adopted = read()
        first, other = adopted['structured_script']['scenes']
        rewrite = dict(scope='script', request_id=str(uuid4()), basis_version=adopted['basis_version'],
                       rewrite=dict(targets=[dict(position=1, scene=first)]),
                       followup=dict(task_id=task['task_id'], intent='reanalyze_with_new_budget'))
        revised = execute(client, worker, client.post(endpoint, json=rewrite))
        assert revised['status'] == 'succeeded', revised
        assert read() == adopted
        assert len(receipts) == 4 and '潮涨' not in json.dumps(receipts[-1]['request'], ensure_ascii=False)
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
        assert final['structured_script']['scenes'] == [candidate['scenes'][0], other]
        assert final['structured_script']['conversion']['task_id'] == task['task_id']
