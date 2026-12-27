"""R-06 在同一升级库对照旧任务、新版恢复、关联重试、改稿和重做。"""
import asyncio
from functools import partial
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from tests.test_execution_preflight import SOURCE, RESTORE, rehearsal
from .controlled import provider
from .test_admission import execute
from .test_continue_classification import classify
from .test_retired_queue import replay, upgrade


@pytest.mark.skipif(os.getenv('RUN_R06') != '1', reason='requires disposable Docker MySQL')
def test_upgraded_resume(monkeypatch):
    path = '/api/v1/studio/chapters/drafts/analysis/tasks'
    task = '/api/v1/film/tasks/'
    with rehearsal() as (sql, dump, url):
        def backup():
            original = dump(SOURCE)
            sql('CREATE DATABASE ' + RESTORE)
            sql(original, RESTORE)
            assert dump(RESTORE) == original

        monkeypatch.setenv(TARGET_ENV, url)
        replies = iter([(None, 429), (classify, 'stop'), (classify, 'stop'), (classify, 'stop'), ('', 'unknown')])
        with workload(replies, mysql=True, initialize=partial(upgrade, backup=backup),
                      provider_handler=provider) as (client, _, calls, launch):
            def read(key, part='result'):
                return client.get(task + key + '/' + part).raise_for_status().json()['data']

            def submit(body):
                return client.post(path, json=body)

            old = read('running')
            assert old['error_code'] == 'upgrade_interrupted'
            asyncio.run(replay(url))
            body = dict(scope='classification', request_id='first', draft_id=str(uuid4()),
                        project_id='project', raw_text='雨停了。\n天亮了。')

            def restart(command, point, count):
                accepted = submit(command).raise_for_status()
                key = accepted.json()['data']['task_id']
                assert launch(interrupt=point).wait(timeout=45) == 81
                assert read(key, 'status')['status'] == 'running'
                lookup = submit(command).raise_for_status().json()['data']
                assert lookup['reused'] and lookup['task_id'] == key and len(calls) == count
                print(point, key, count)
                return accepted

            first = restart(body, 'source-unsent', 0)
            worker = launch()
            failed = execute(client, worker, first)
            assert failed['status'] == 'failed' and len(calls) == 1 and calls[0]['http'] == 429
            from tests.simplification_baseline import stop
            stop(worker)
            retry = dict(body, request_id='retry', followup=dict(task_id=failed['task_id'], intent='retry'))
            accepted = restart(retry, 'return-1', 2)
            worker = launch()
            child = execute(client, worker, accepted)
            assert child['status'] == 'succeeded' and len(calls) == 2
            assert read(child['task_id'], 'status')['retry_of_task_id'] == failed['task_id']
            assert child['result']['budget']['operation']['used']['requests'] == 2
            changed = dict(body, request_id='changed', raw_text='雨停了。\n起风了。',
                           followup=dict(task_id=child['task_id'], intent='revise'))
            revised = execute(client, worker, submit(changed))
            result = revised['result']
            assert revised['status'] == 'succeeded' and len(calls) == 3
            assert result['budget']['operation']['used']['requests'] == 3
            assert result['classification_progress']['reused'] == [dict(start=0, end=4)]
            assert [r['excerpt'] for r in result['classifications']] == ['雨停了。', '起风了。']
            assert '雨停了' not in json.dumps(calls[-1]['request'], ensure_ascii=False)
            redo = dict(changed, request_id='redo', followup=dict(
                task_id=revised['task_id'], intent='reanalyze_with_new_budget'))
            new = execute(client, worker, submit(redo))
            assert new['status'] == 'succeeded' and len(calls) == 4
            assert new['result']['budget']['operation']['used']['requests'] == 1
            assert '雨停了' in json.dumps(calls[-1]['request'], ensure_ascii=False)
            lost = dict(body, request_id='lost', draft_id=str(uuid4()))
            unknown = execute(client, worker, submit(lost))
            assert unknown['error_code'] == 'chapter_request_unknown'
            assert unknown['result']['budget']['pending_output'] > 0
            assert submit(lost).raise_for_status().json()['data']['task_id'] == unknown['task_id']
            for intent in ('retry', 'reanalyze_with_new_budget'):
                denied = submit(dict(lost, request_id=intent + '-lost',
                                     followup=dict(task_id=unknown['task_id'], intent=intent)))
                assert denied.status_code == 409 and '重复计费' in denied.text
            assert len(calls) == 5 and read('running') == old
            for item in (failed, child, revised, new, unknown):
                assert read(item['task_id']) == item
                print(item['task_id'], item['status'], item['result']['budget']['operation']['used'])
