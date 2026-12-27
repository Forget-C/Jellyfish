"""A-04 一次性演员分析的实际发送与公开回执。"""
from contextlib import closing
from itertools import chain, repeat
import json
import sqlite3

import pytest

from .controlled import BACKEND, provider, wait_for, workload
from .shooting_baseline import submit
from .test_admission import MODEL, PROVIDER


def analyze(client, launch):
    def get(path):
        return client.get(path).raise_for_status().json()['data']

    _, task, read = submit(client, get, 'actor', 'actor')
    worker = launch()
    path = '/api/v1/film/tasks/' + task
    wait_for(worker, lambda: get(path + '/status')['status'] in {'failed', 'succeeded'})
    return get(read)


@pytest.mark.parametrize('faults, structured, success', [
    (['stop'], [True, False], True),
    ([503], [True, True], True),
    ([503, 400], [True, True], False),
    ([429], [True], False),
    (['unknown'], [True], False),
    ([], [False], True),
])
def test_analysis_fallback(faults, structured, success):
    assert not (BACKEND / '.env').exists()
    answer = '{"suggestions": [], "issues": ["缺少身高"]}'
    answers = chain((('invalid', fault) for fault in faults), repeat((answer, 'stop')))
    with workload(answers, provider_handler=provider) as (client, database, receipts, launch):
        if not faults:
            profile = dict(json_schema=False, json_object=False)
            client.patch(MODEL, json=dict(capability_profile=profile)).raise_for_status()
        result = analyze(client, launch)
        assert [bool(row['request'].get('response_format')) for row in receipts] == structured
        assert result['status'] == ('succeeded' if success else 'failed'), result['error']
        assert not result['outputs']
        if faults == ['unknown']:
            assert result['error_code'] == 'dispatch_unknown' and result['usage'] is None
            with closing(sqlite3.connect(database)) as db:
                progress, = db.execute('SELECT execution_progress FROM tasks WHERE id=?', (result['task_id'],)).fetchone()
            call, = json.loads(progress)['calls'].values()
            assert call['status'] == 'unknown' and call['reserved']['requests'] == 1
            return
        stage = result['usage']['stages']['script_character_portrait']
        assert stage['requests'] == stage['unavailable'] == len(receipts)
        assert stage['tools'] == stage['corrections'] == 0
        if success:
            assert result['result']['issues'] == ['缺少身高']
            assert stage['estimated_input'] > 0 and stage['estimated_output'] > 0
        else:
            assert not result['result']


def test_provider_disabled_before_asset_retry():
    assert not (BACKEND / '.env').exists()

    def disable(_):
        client.patch(PROVIDER, json=dict(status='disabled')).raise_for_status()
        return ''

    with workload(repeat((disable, 503)), provider_handler=provider) as (client, _, receipts, launch):
        result = analyze(client, launch)
        assert [row['http'] for row in receipts] == [503]
        assert result['status'] == 'failed' and result['error_code'] == 'task_model_unavailable'
        assert result['usage']['stages']['script_character_portrait']['requests'] == 1


@pytest.mark.parametrize('target, action', [('projects/project', 'extract'), ('library', 'optimize')])
def test_appearance_unknown_replays_original_task(target, action):
    from .test_admission import execute

    assert not (BACKEND / '.env').exists()
    replies = iter([('', 'unknown'), ('不应发送', 'stop')])
    with workload(replies, provider_handler=provider) as (client, _, receipts, launch):
        path = '/api/v1/studio/generation-tasks/' + target + '/appearance-assistance'
        headers = {'Idempotency-Key': 'appearance-unknown'}
        body = dict(action=action, text='左眉有疤')
        accepted = client.post(path, headers=headers, json=body)
        result = execute(client, launch(), accepted)
        assert result['status'] == 'failed' and result['error_code'] == 'dispatch_unknown', result
        replay = client.post(path, headers=headers, json=body).raise_for_status().json()['data']
        assert replay['task_id'] == result['task_id'] and replay['reused']
        assert client.post(path, headers=headers, json=dict(body, text='黑色短发')).status_code == 409
        request, = receipts
        assert request['request']['messages'][-1] == dict(role='user', content='左眉有疤')
        assert not request['request'].get('tools') and not result['outputs']
