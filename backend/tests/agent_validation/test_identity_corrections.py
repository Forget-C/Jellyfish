"""身份阶段的回溯和请求分别计量。"""
import json
from threading import Event
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, wait_for, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


@pytest.mark.parametrize('rounds', [2, 0, 1])
def test_identity_rounds(rounds):
    assert not (BACKEND / '.env').exists()
    names = ['林渡', '黑衣人', '医生', '护士']
    raw = '林渡失踪。黑衣人入门。医生接诊。护士送药。\n黑衣人就是林渡。\n医生摘下黑衣人的面罩，正是本人。'
    people = [dict(unit=1, excerpt=name, name=name, reason='独立行动', attributes=dict(kind='person'))
              for name in names]
    first = dict(left=1, right=2, unit=2, excerpt='黑衣人就是林渡', basis='明示同一', reason='场记揭明')
    last = dict(left=2, right=3, unit=3, excerpt='医生摘下黑衣人的面罩，正是本人',
                basis='明示同一', reason='面罩揭示')
    doubt = dict(left=1, right=2, unit=1, excerpt='黑衣人入门', reason='是否林渡')
    replies = [dict(identities=people, recheck=[doubt]), dict(comparisons=[first, last])]
    if rounds == 0:
        replies = [dict(identities=people, comparisons=[first, last])]
    if rounds == 2:
        further = dict(doubt, left=2, right=3, excerpt='医生接诊', reason='是否同一人')
        replies[1:] = [dict(comparisons=[first], recheck=[further]), dict(comparisons=[last])]
    with workload(iter((json.dumps(a), 'stop') for a in replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        saved = read()['understanding']['identity_reading']
        assert task['result']['identity_reading'] == saved
        assert len(receipts) == rounds + 1
        assert [row['name'] for row in saved['identities']] == ['林渡', '护士']
        assert saved['rounds_used'] == rounds and saved['end_reason'] == 'resolved'
        history = saved['corrections']
        assert len(history) == rounds
        assert task['result']['budget']['task']['used']['corrections'] == rounds
        if not rounds:
            return
        if rounds == 2:
            feedback = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert feedback['correction'][0]['reason'] == '是否同一人'
            assert feedback['comparisons'][0]['excerpt'] == '黑衣人就是林渡'
        assert history[0]['resolved'][0]['reason'] == '是否林渡'
        assert [m['excerpt'] for r in history for m in r['moves']] == ['黑衣人', '医生']
        assert history[-1]['evidence'][-1]['excerpt'] == last['excerpt']
        assert not history[-1]['conflicts']
        if rounds == 1:
            revised = '开场。\n' + raw.split('\n医生摘下')[0]
            client.patch(CHAPTER, json=dict(raw_text=revised, expected_basis_version=read()['basis_version'])).raise_for_status()
            change = read()['understanding']['identity_reading']['corrections'][0]
            assert change['evidence'][-1]['needs_review']
            move = change['moves'][0]
            assert revised[move['start']:move['end']] == '黑衣人'


def correction_sample(mode):
    raw = '林渡、黑衣人、医生、护士、店员。\n黑衣人就是林渡。\n医生也是林渡。\n医生并非黑衣人。'
    people = [dict(unit=1, excerpt=name, name=name, reason='角色表', attributes=dict(kind='person'))
              for name in ('林渡', '黑衣人', '医生', '护士', '店员')]
    doubt = dict(unit=1, left=1, right=2, excerpt='黑衣人', reason='同一人？')
    first = dict(doubt, unit=2, excerpt='黑衣人就是林渡', basis='明示同一', reason='场记揭示')
    second = dict(first, right=3, unit=3, excerpt='医生也是林渡')
    counter = dict(first, left=2, right=3, unit=4, excerpt='医生并非黑衣人', basis='明确不同')
    initial = dict(identities=people, recheck=[doubt])
    replies = [(json.dumps(initial), 'stop')]
    if mode in ('limit', 'resume'):
        replies += [(json.dumps(dict(comparisons=[first], recheck=[dict(doubt, right=3)])), 'stop'),
                    (json.dumps(dict(comparisons=[second, counter], recheck=[dict(doubt, left=3)])), 'stop')]
    elif mode in ('tool', 'extend'):
        call = dict(type='function', id='lookup', function=dict(name='search_source',
                    arguments=json.dumps(dict(query='就是林渡'))))
        replies += [([call], 'tool_calls'), (json.dumps(dict(comparisons=[first])), 'stop')]
    else:
        replies.append((json.dumps(dict(comparisons=[dict(first, left=4, right=5)])), 'stop'))
    return raw, replies


@pytest.mark.parametrize('mode', ['limit', 'resume', 'tool', 'extend', 'unrelated'])
def test_stage_end(mode):
    check_stage_end(mode)


def check_stage_end(mode, *, mysql=False, handler=provider):
    assert not (BACKEND / '.env').exists()
    raw, replies = correction_sample(mode)
    env = {'JELLYFISH_SOURCE_AGENT': '1'}
    if mode == 'extend':
        env['JELLYFISH_SOURCE_LIMITS'] = '{"task":{"requests":2}}'
    with workload(iter(replies), worker_env=env,
                  provider_handler=handler, mysql=mysql) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def submit(**args):
            return client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'], **args))

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = submit(interactive=mode == 'extend')
        if mode == 'resume':
            assert launch(interrupt='return-3').wait(timeout=40) == 81
            assert len(receipts) == 3 and not (read()['understanding'] or {}).get('identity_reading')
        worker = launch()
        if mode == 'extend':
            key = accepted.raise_for_status().json()['data']['task_id']
            path = '/api/v1/film/tasks/' + key
            wait_for(worker, lambda: client.get(path + '/status').json()['data']['stage']
                     in ('awaiting_source_answer', 'finished'))
            paused = client.get(path + '/result').raise_for_status().json()['data']['result']
            pending = paused['pending']
            assert len(receipts) == 2 and pending['resource'] == 'requests' and pending['scope'] == 'task'
            assert paused['budget']['task']['used']['corrections'] == 1
            decision = dict(task_id=key, question_id=pending['id'], action='extend', amount=1)
            for _ in range(2):
                reply = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4()), decision=decision))
                assert reply.raise_for_status().json()['data']['task_id'] == key
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded', task.get('error')
        saved = read()['understanding']['identity_reading']
        assert saved == task['result']['identity_reading']
        assert len(receipts) == len(replies)
        assert saved['rounds_used'] == (2 if mode in ('limit', 'resume') else 1)
        if mode in ('tool', 'extend'):
            assert saved['end_reason'] == 'resolved'
            assert '黑衣人就是林渡' in receipts[0]['request']['messages'][-1]['content']
            assert '黑衣人就是林渡' in receipts[-1]['request']['messages'][-1]['content']
            budget = task['result']['budget']
            if mode == 'extend':
                assert budget['accepted']['limits']['task']['requests'] == 2
                assert budget['task']['limits']['requests'] == 3
                assert submit(followup=dict(intent='revise', task_id=task['task_id']), suggestion='再核对').status_code == 409
            for scope in ('task', 'operation'):
                used = budget[scope]['used']
                assert (used['tools'], used['requests'], used['corrections']) == (1, 3, 1)
            return
        assert not saved['complete'] and len(saved['identities']) == 5
        if mode == 'unrelated':
            assert saved['end_reason'] == 'invalid_correction'
            return
        assert saved['end_reason'] == 'round_limit'
        for scope in ('task', 'operation'):
            used = task['result']['budget'][scope]['used']
            assert used['corrections'] == 2 and used['requests'] == 3
        assert saved['corrections'][1]['conflicts'] and saved['questions']
        assert saved['corrections'][1]['moves'][0]['current'] == 2
        assert submit(followup=dict(intent='revise', task_id=task['task_id']), suggestion='分组再核对').status_code == 409
        assert len(receipts) == 3
        replies.append((json.dumps(dict(identities=json.loads(replies[0][0])['identities'])), 'stop'))
        later = execute(client, worker, submit(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id'])))
        assert later['status'] == 'succeeded' and len(receipts) == 4
        assert read()['understanding']['identity_reading']['rounds_used'] == 0


@pytest.mark.parametrize('mode, reason', [
    ('independent', 'no_progress'), ('repeat', 'no_progress'), ('closed', 'resolved'), ('manual', 'manual_conflict'),
    ('bridge', 'invalid_correction'), ('choice', 'creator_choice'), ('budget', 'budget_limit'), ('cycle', 'cycle'),
])
def test_identity_early_stop(mode, reason):
    assert not (BACKEND / '.env').exists()
    raw = '林渡、黑衣人、护士。\n黑衣人就是林渡。'
    people = [dict(unit=1, excerpt=name, name=name, reason='角色表', attributes=dict(kind='person'))
              for name in ('林渡', '黑衣人', '护士')]
    doubt = dict(unit=1, left=1, right=2, excerpt='黑衣人', reason='是否同一人')
    first = dict(doubt, unit=2, excerpt='黑衣人就是林渡', basis='明示同一')
    initial = dict(identities=people, recheck=[doubt])
    env = {'JELLYFISH_SOURCE_AGENT': '1'}
    manual = []
    replies = [initial]
    if mode in ('repeat', 'cycle'):
        initial['comparisons'] = [dict(first, basis='依据不足')]
        repeated = dict(first, left=2, right=1, reason='再读后更加确信',
                        basis='依据不足' if mode == 'repeat' else '明示同一')
        replies.append(dict(comparisons=[repeated], recheck=[dict(doubt, reason='再查一次')]))
    if mode == 'independent':
        raw += '\n林渡并非黑衣人。'
        initial['recheck'].append(dict(doubt, right=3, excerpt='护士', reason='护士是否林渡'))
        counter = dict(first, unit=3, excerpt='林渡并非黑衣人', basis='明确不同')
        replies.append(dict(comparisons=[counter]))
    if mode == 'closed':
        replies.append(dict(comparisons=[first], recheck=[dict(doubt, left=2, right=1)]))
    if mode == 'manual':
        manual.append(dict(id='lin', name='林渡', excerpt='林渡', start=0, end=2, mentioned_only=False, source='manual'))
        initial['comparisons'] = [first]
    if mode in ('bridge', 'choice'):
        doubt['creator_choice'] = True
    if mode == 'bridge':
        raw += '\n林渡就是护士。\n护士就是黑衣人。'
        initial['recheck'].append(dict(unit=1, left=1, right=3, excerpt='护士', reason='是否林渡'))
        replies.append(dict(comparisons=[dict(first, unit=3, right=3, excerpt='林渡就是护士'),
                                         dict(first, unit=4, left=3, excerpt='护士就是黑衣人')]))
    if mode == 'budget':
        env['JELLYFISH_SOURCE_LIMITS'] = '{"operation":{"requests":1}}'
    with workload(iter((json.dumps(r), 'stop') for r in replies), worker_env=env,
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=manual,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert len(receipts) == len(replies)
        assert task['status'] == 'succeeded', task.get('error')
        saved = read()['understanding']['identity_reading']
        assert saved == task['result']['identity_reading']
        assert saved['rounds_used'] == len(replies) - 1
        assert saved['end_reason'] == reason
        assert saved['complete'] == (mode == 'closed')
        assert [row['name'] for row in saved['identities']] == (
            ['林渡', '护士'] if mode == 'closed' else ['林渡', '黑衣人', '护士'])
        if mode == 'bridge':
            active, = json.loads(receipts[-1]['request']['messages'][-1]['content'])['correction']
            assert active['right'] == 3
            assert saved['questions'][0]['stop_reason'] == 'creator_choice'
        if mode == 'independent':
            correction, = saved['corrections']
            assert correction['resolved'][0]['right'] == 2
            assert correction['evidence'][0]['status'] == '反证'
            assert correction['remaining'][0]['right'] == 3
        if mode in ('repeat', 'cycle'):
            assert not saved['corrections'][0]['evidence']
            assert saved['corrections'][0]['remaining'] == [saved['questions'][-1]]


@pytest.mark.parametrize('mode', ['unknown', 'cancel', 'stale', 'disabled'])
def test_identity_correction_interrupted(mode):
    assert not (BACKEND / '.env').exists()
    raw = '林渡、黑衣人、护士。'
    people = [dict(unit=1, excerpt=name, name=name, reason='角色表', attributes=dict(kind='person'))
              for name in ('林渡', '黑衣人', '护士')]
    doubt = dict(unit=1, left=1, right=2, excerpt='黑衣人', reason='是否同一人')
    release = Event()

    def hold(_request):
        release.wait(30)
        return [dict(type='function', id='lookup', function=dict(name='search_source',
                     arguments=json.dumps(dict(query='林渡'))))]

    replies = [(json.dumps(dict(identities=people, recheck=[doubt])), 'stop'), (hold, 'tool_calls')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        def save(text):
            client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()

        save(raw)
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=get(CHAPTER)['basis_version']))
        task = '/api/v1/film/tasks/' + accepted.raise_for_status().json()['data']['task_id']
        worker = launch()
        try:
            wait_for(worker, lambda: len(receipts) == 2)
            if mode == 'unknown':
                worker.kill()
                worker.wait(timeout=10)
                worker = launch()
            if mode == 'cancel':
                client.post(task + '/cancel', json={}).raise_for_status()
            if mode == 'stale':
                save('换稿。')
            if mode == 'disabled':
                client.patch('/api/v1/llm/providers/provider', json=dict(status='disabled')).raise_for_status()
        finally:
            release.set()
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded', 'cancelled'})
        result = get(task + '/result')
        assert len(receipts) == 2 and not (get(CHAPTER)['understanding'] or {}).get('identity_reading')
        assert result['status'] == ('cancelled' if mode == 'cancel' else 'failed')
        if mode != 'cancel':
            assert {'unknown': '重复计费', 'disabled': '停用', 'stale': '依据'}[mode] in result['error']
        budget = result['result']['budget']
        assert budget['task']['used']['requests'] == 2
        progress = budget['verified']['identity_reading']
        assert not progress['complete'] and progress['questions'][-1]['reason'] == doubt['reason']
        assert [r['name'] for r in progress['identities']] == ['林渡', '黑衣人', '护士']
