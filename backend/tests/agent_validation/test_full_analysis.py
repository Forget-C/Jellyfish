"""正式章全章重做保留人工决定，已采用的自动判断仍需重查。"""
import json
import subprocess
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider, task_cap
from .handover import passage
from .test_admission import execute


@pytest.mark.parametrize('pending', [False, True])
@pytest.mark.parametrize('request_cap', [None, 2])
def test_full_analysis(pending, request_cap):
    run(False, pending, request_cap)


def run(browser, pending=False, request_cap=None):
    text = '雨停了。风起了。近景。'
    fixed = dict(id='fixed', category='拍摄要求', start=8, end=11, excerpt='近景。')
    seed = dict(classifications=[dict(start=0, excerpt='雨停了。', category='背景设定')])
    full = dict(classifications=[passage('雨停了。', '雨停了'), passage('风起了。', '风起了'),
                                 dict(excerpt='近景。', category='背景设定')])
    if pending:
        full['classifications'][0] = dict(excerpt='雨停了。', category='待定事项', question='是否为实景？')
    replies = [(json.dumps(item), 'stop') for item in (seed, full)]
    if pending:
        replies.append((json.dumps(dict(classifications=[passage('雨停了。', '雨停了')])), 'stop'))
    with workload(iter(replies), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, db, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read()['basis_version'],
                                        source_classifications=[fixed])).raise_for_status()
        worker = launch()
        path = CHAPTER + '/analysis/tasks'
        if browser:
            mode = 'pending' if pending else 'full'
            subprocess.run(['node', 'tests/redoChapter.mjs', str(client.base_url).rstrip('/'),
                            str(db.parent / 'vite'), mode], cwd=BACKEND.parent / 'front', check=True)
            assert len(calls) == 2 and read()['source_classifications'][-1]['id'] == 'fixed'
            return
        first = execute(client, worker, client.post(path, json=dict(
            request_id='seed', scope='classification', basis_version=read()['basis_version'])))
        assert first['status'] == 'succeeded'
        prior, manual = read()['source_classifications']
        assert prior['category'] == '背景设定' and prior['id'].startswith('auto-')
        redo = dict(request_id='redo', scope='full', basis_version=read()['basis_version'],
                    followup=dict(task_id=first['task_id'], intent='reanalyze_with_new_budget'))
        assert client.post(path, json=dict(redo, spans=[dict(start=0, end=4)])).status_code == 422
        task = execute(client, worker, client.post(path, json=redo))
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        print(first['task_id'], task['task_id'], task.get('error'), task['result'].get('goal'))
        assert task['task_id'] != first['task_id']
        assert len(calls) == 2
        assert json.loads(calls[1]['request']['messages'][1]['content'])['raw_text'] == text
        assert task['result']['budget']['operation']['used']['requests'] == 1
        assert task['result']['goal']['target'] == [[0, 11]]
        goal = task['result']['goal']
        assert goal['complete'] is not pending
        assert goal['remaining'] == ([[0, 4]] if pending else [])
        assert goal['adopted_events'] == ([[4, 8]] if pending else [[0, 4], [4, 8]])
        saved = read()
        assert saved['source_classifications'][-1] == manual
        assert saved['understanding']['events'] == task['result']['events']

        if pending:
            update = dict(request_id='update', scope='update', basis_version=saved['basis_version'],
                          spans=[dict(start=0, end=11)], followup=dict(task_id=task['task_id'], intent='revise'))
            resumed = execute(client, worker, client.post(path, json=update))
            result = resumed['result']
            print(resumed['task_id'], resumed.get('error'), result.get('goal'))
            assert result['goal']['target'] == [[0, 4]]
            assert result['budget']['operation']['used']['requests'] == 2
            assert len(calls) == 3
            assert json.loads(calls[2]['request']['messages'][1]['content'])['raw_text'] == '雨停了。'
            assert read()['source_classifications'][-1] == manual


@pytest.mark.parametrize('request_cap', [None, 2])
def test_full_draft(request_cap):
    endpoint = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
    body = dict(request_id='draft', project_id='project', draft_id=str(uuid4()), raw_text='雨停了。', scope='full')
    response = json.dumps(dict(classifications=[passage('雨停了。', '雨停了')]))
    with workload(iter([(response, 'stop')]), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        before = client.get(CHAPTER).raise_for_status().json()['data']
        task = execute(client, launch(), client.post(endpoint, json=body))
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        assert task['status'] == 'succeeded', task['error']
        result = task['result']
        print(task['task_id'], result['goal'])
        assert result['budget']['operation']['used']['requests'] == len(calls) == 1
        assert result['goal']['target'] == [[0, 4]] and result['goal']['complete']
        assert client.get(CHAPTER).raise_for_status().json()['data'] == before


if __name__ == '__main__':
    run(True)
    run(True, pending=True)
