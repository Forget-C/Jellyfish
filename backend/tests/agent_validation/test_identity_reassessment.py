"""身份回溯实际送达的原判、人工决定和反证，以及接管后的累计。"""
import json

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute
from .test_identity_corrections import correction_sample


@pytest.mark.parametrize('point', ['return-2', 'call-3'])
def test_reassessment_after_takeover(point):
    assert not (BACKEND / '.env').exists()
    lookup = point == 'call-3'
    raw, replies = correction_sample('limit')
    start = raw.index('护士')
    manual = dict(id='nurse', name='护士', excerpt='护士', start=start, end=start + 2,
                  source='manual', mentioned_only=False)
    initial, revised, conflict = [json.loads(body) for body, _ in replies]
    initial['recheck'].append(dict(unit=3, left=1, right=3, excerpt='医生也是林渡', reason='医生是否林渡'))
    initial['recheck'].append(dict(unit=1, left=1, right=4, excerpt='护士', reason='是否护士'))

    revised['recheck'] = [dict(unit=4, left=2, right=3, excerpt='医生并非黑衣人', reason='相互矛盾')]

    def answer(request):
        messages = request['messages']
        data = json.loads(next(m['content'] for m in messages if m['role'] == 'user'))
        if 'correction' not in data:
            return json.dumps(initial) if [u['text'] for u in data['units']] == raw.splitlines() else '{}'
        if data.get('manual_identities') != [manual]:
            return '{}'
        if lookup:
            if messages[-1]['role'] != 'tool' or '就是林渡' not in messages[-1]['content']:
                return '{}'
            return json.dumps(dict(comparisons=[*revised['comparisons'], *conflict['comparisons']]))
        if data['comparisons']:
            return json.dumps(conflict) if '医生并非黑衣人' in str(data['correction']) else '{}'
        return json.dumps(revised)

    responses = [(answer, 'stop')] * 3
    if lookup:
        responses[1] = correction_sample('tool')[1][1]
    with workload(iter(responses), provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=[manual],
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        before = read()
        path = CHAPTER + '/analysis/tasks'
        body = dict(scope='identity_reading', request_id='reassess', basis_version=before['basis_version'])
        accepted = client.post(path, json=body).raise_for_status()
        key = accepted.json()['data']['task_id']
        assert launch(interrupt=point).wait(timeout=45) == 81
        assert len(calls) == 2 and read() == before
        original, first = [json.loads(c['request']['messages'][-1]['content']) for c in calls]
        assert first['manual_identities'] == original['identities']
        assert [q['right'] for q in first['correction']] == [2, 3]
        assert client.post(path, json=body).raise_for_status().json()['data']['task_id'] == key
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        saved = read()['understanding']['identity_reading']
        assert saved == task['result']['identity_reading']
        assert read()['source_identities'] == before['source_identities']
        assert any(q.get('stop_reason') == 'manual_conflict' for q in saved['questions'])
        assert saved['rounds_used'] == len(saved['corrections']) == (1 if lookup else 2)
        if not lookup:
            assert saved['end_reason'] == 'round_limit'
            last = json.loads(calls[-1]['request']['messages'][-1]['content'])
            assert last['comparisons'][0]['excerpt'] == '黑衣人就是林渡'
            assert last['identities'] == first['identities']
            assert saved['corrections'][1]['conflicts']
        budget = task['result']['budget']
        assert budget['task']['limits']['requests'] == 3
        for layer in ('task', 'operation'):
            used = budget[layer]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (3, int(lookup), saved['rounds_used'])
            assert not any(budget[layer]['reserved'].values())
        print(point, key, saved['end_reason'], used)
        assert client.post(path, json=body).raise_for_status().json()['data']['task_id'] == key
        assert len(calls) == 3
