"""正式章改稿接续保留操作消耗并隔离旧稿查证。"""

from contextlib import closing
import sqlite3

import pytest

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import candidate, inputs
from .test_admission import execute
from .test_owner_correction import call, feedback


def test_revision_does_not_report_old_source_search():
    replies = iter([(call('search_source', query='工程师'), 'tool_calls'), ('{}', 'stop'), ('{}', 'stop')])
    with workload(replies, provider_handler=provider) as (client, _, requests, launch):
        def read(path):
            return client.get(path).raise_for_status().json()['data']

        def save(**fields):
            body = dict(fields, expected_basis_version=read(CHAPTER)['basis_version'])
            client.patch(CHAPTER, json=body).raise_for_status()

        save(raw_text=inputs().raw_text)
        save(source_identities=[dict(row, source='manual', mentioned_only=False) for row in inputs(True).identities])
        path = CHAPTER + '/analysis/tasks'
        first = client.post(path, json={'request_id': 'first'})
        worker = launch()
        original = execute(client, worker, first)
        key = original['task_id']
        assert feedback(requests[1]['request'], 'search_source')['matches']
        assert original['result']['budget']['delivery']
        raw = inputs().raw_text.replace('工程师', '技术员')
        save(raw_text=raw)
        followup = dict(intent='revise', task_id=key)
        child = execute(client, worker, client.post(path, json=dict(request_id='revision', followup=followup)))
        print(key, child['task_id'], len(requests))
        assert child['task_id'] != key
        assert read(f'/api/v1/film/tasks/{key}/result') == original
        assert read(CHAPTER)['raw_text'] == raw
        budget = child['result']['budget']
        assert len(requests) == budget['operation']['used']['requests'] == 3
        assert budget['operation']['used']['tools'] == 1
        assert not any(budget.get(k) for k in ('delivery', 'reading', 'search_results', 'search_ranges'))


@pytest.mark.parametrize('stale', [False, True])
def test_retry_of_failed_correction_keeps_one_round(stale):
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    replies = iter([(call('submit_events', request='initial', body=body), 'tool_calls'), (None, 429), ('{}', 'stop')])
    with workload(replies, provider_handler=provider) as (client, database, requests, launch):
        def save(**fields):
            version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
            client.patch(CHAPTER, json=dict(fields, expected_basis_version=version)).raise_for_status()

        save(raw_text=inputs().raw_text)
        save(source_identities=[dict(row, source='manual', mentioned_only=False) for row in inputs(True).identities])
        path = CHAPTER + '/analysis/tasks'
        first = client.post(path, json={'request_id': 'first'})
        worker = launch()
        original = execute(client, worker, first)
        key = original['task_id']
        assert original['result']['budget']['operation']['used']['corrections'] == 1
        followup = dict(intent='retry', task_id=key)
        retry = dict(request_id='retry', followup=followup)
        if stale:
            with closing(sqlite3.connect(database)) as db, db:
                db.execute('''UPDATE tasks SET storyboard_interaction=json_set(
                    storyboard_interaction, '$.event_progress.exploration.basis', 'other') WHERE id=?''', (key,))
            denied = client.post(path, json=retry)
            assert denied.status_code == 409 and '查证依据已变更' in denied.text
            assert len(requests) == 2
            return
        child = execute(client, worker, client.post(path, json=retry))
        print(key, child['task_id'], len(requests))
        assert len(requests) == 3
        assert child['task_id'] != key
        assert client.get(f'/api/v1/film/tasks/{key}/result').raise_for_status().json()['data'] == original
        assert feedback(requests[1]['request'], 'submit_events')['issues'] == feedback(
            requests[2]['request'], 'submit_events')['issues']
        assert child['result']['budget']['operation']['used']['corrections'] == 1
