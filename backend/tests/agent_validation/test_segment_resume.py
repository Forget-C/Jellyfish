"""长文身份分段、跨段核验和采用之间的真实进程接管。"""
from contextlib import closing
from datetime import datetime
import json
import sqlite3
from time import sleep

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import MODEL, execute


@pytest.mark.parametrize('point,received,cursor', [
    ('source-unsent-2', 1, 1),
    ('return-2', 2, 1),
    ('source-unsent-3', 2, 2),
    ('identity-reviewed', 3, 2),
])
def test_segment_resume(point, received, cursor):
    assert not (BACKEND / '.env').exists()
    first = '黑衣人离开。' + '雨落。' * 680
    last = '风停。' * 680 + '场记：黑衣人是林渡。'
    start = dict(unit=1, name='黑衣人', attributes=dict(kind='person'), reason='离开', excerpt='黑衣人')
    end = dict(start, unit=2, name='林渡', excerpt='林渡', reason='揭示姓名')
    answers = [dict(identities=[start]), dict(identities=[end]),
               dict(groups=[dict(members=[1, 2], primary=2, reason='结尾揭示')])]

    def reply(answer):
        def delayed(_request):
            sleep(.2)
            return json.dumps(answer)
        return delayed, 'stop'

    with workload(map(reply, answers), provider_handler=provider) as (client, database, receipts, launch):
        def read(path=CHAPTER):
            return client.get(path).raise_for_status().json()['data']

        def progress():
            with closing(sqlite3.connect(database)) as db:
                raw, started, boundary = db.execute(
                    'SELECT execution_progress, started_at, coalesce(finished_at, updated_at) FROM tasks WHERE id=?',
                    (task_id,)).fetchone()
            duration = (datetime.fromisoformat(boundary) - datetime.fromisoformat(started)).total_seconds()
            return json.loads(raw), duration

        client.patch(MODEL, json=dict(capability_profile=dict(max_input_tokens=13000))).raise_for_status()
        client.patch(CHAPTER, json=dict(raw_text=first + '\n' + last,
                                       expected_basis_version=read()['basis_version'])).raise_for_status()
        before = read()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=point, scope='identity_reading', basis_version=before['basis_version'])).raise_for_status()
        task_id = accepted.json()['data']['task_id']
        assert launch(interrupt=point).wait(timeout=45) == 81
        assert len(receipts) == received and before == read()
        assert read('/api/v1/film/tasks/' + task_id + '/status')['status'] == 'running'
        prior, elapsed = progress()
        state = prior['chapter']
        analysis = state['analysis']
        assert analysis['identity_batch']['cursor'] == cursor
        assert len(analysis['unprocessed']) == 2 - cursor
        assert not analysis['verified']['identity_reading']['complete']
        assert len(state['unvalidated_responses']) == int(received == cursor + 1)
        assert state['used_seconds'] >= received * .2
        assert bool(state.get('provisional_request')) == point.startswith('source-unsent')
        assert len(prior['calls']) == received
        candidates = analysis['verified']['identity_reading']['candidates']
        assert [r['start'] for r in candidates] == [0, len(first) + 1 + last.index('林渡')][:cursor]
        sleep(1)
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        a, b, review = [json.loads(r['request']['messages'][-1]['content']) for r in receipts]
        assert a['units'] == [dict(unit=1, text=first)]
        assert b['units'] == [dict(unit=2, text=last)]
        assert review['candidates'] == [start, end]
        saved = read()['understanding']['identity_reading']
        assert saved == task['result']['identity_reading'] and saved['complete']
        assert [r['name'] for r in saved['identities']] == ['林渡']
        final, resumed = progress()
        assert len(final['calls']) == 3 and prior['calls'].items() <= final['calls'].items()
        budget = task['result']['budget']
        used = budget['task']['used']
        assert used == budget['operation']['used']
        assert (used['requests'], used['tools'], used['corrections']) == (3, 0, 0)
        for side in ('input', 'output'):
            assert used[side] == sum(c['settled'][side] for c in final['calls'].values())
        assert all(not any(budget[layer]['reserved'].values()) for layer in ('task', 'operation'))
        # 首次领取仅计至最后可信写入，第二次领取以终态为上界。两者之间有停机和启动等待。
        carried = max(elapsed, state['used_seconds'])
        print(point, task_id, carried, resumed, used)
        assert carried + (3 - received) * .2 - .001 <= used['seconds'] <= carried + resumed + .001
