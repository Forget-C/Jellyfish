"""长章从实际请求到首尾核验与任务回执。"""
from contextlib import closing
import json
import sqlite3
from hashlib import sha256
from threading import Event
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, wait_for, workload
from .controlled import CHAPTER, provider
from .test_admission import MODEL, execute


@pytest.mark.parametrize('same,profile', [(None, dict(max_output_tokens=300)), (True, dict(max_input_tokens=13000)), (False, dict(max_output_tokens=300))])
def test_reconcile(same, profile):
    assert not (BACKEND / '.env').exists()
    first = '镜头一：黑衣人离开。' + '雨落。' * 680
    last = '风停。' * 680 + ('场记：黑衣人是林渡。' if same else '场记：林渡并非黑衣人。')
    start = dict(unit=1, name='黑衣人', attributes=dict(kind='person'), reason='离开', excerpt='黑衣人')
    end = dict(start, unit=2, name='林渡', excerpt='林渡', reason=last.split('：')[-1])
    groups = [[1, 2]] if same else [[1], [2]]
    answers = [dict(identities=[start]), dict(identities=[end]),
               dict(groups=[dict(members=g, primary=g[-1], reason=end['reason']) for g in groups])]
    if same is None:
        answers[0]['identities'].append(dict(start, name='离开者', excerpt='黑衣人离开'))
        answers[0]['comparisons'] = [dict(unit=1, excerpt='黑衣人离开', left=1, right=2,
                                           basis='明示同一', reason='当场离开')]
        answers[2] = dict(groups=[dict(members=[1, 2, 3], primary=3, reason='疑似同一人')],
                          comparisons=[dict(left=2, right=3, unit=2, excerpt='林渡', reason='身份揭示', basis='明示同一'),
                                       dict(left=1, right=3, unit=2, excerpt='林渡并非黑衣人', reason='场记', basis='明确不同')])
    with workload(iter((json.dumps(a), 'stop') for a in answers), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(MODEL, json=dict(capability_profile=profile)).raise_for_status()
        raw = first + '\n' + last + '\n排除线索'
        notes = [dict(id=key, source_version=sha256(raw.encode()).hexdigest(), policy_version=2, text='仅在雨夜乔装。')
                 for key in ('a', 'b')]
        rows = [dict(id='hide', category='剧情正文', start=len(raw)-4, end=len(raw), excerpt='排除线索', exclude=['故事身份'])]
        client.patch(CHAPTER, json=dict(raw_text=raw, source_explanations=notes, source_classifications=rows,
                                      expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get("error")
        a, b, review = [json.loads(r['request']['messages'][-1]['content']) for r in receipts]
        assert a['units'] == [dict(unit=1, text=first)]
        assert b['units'] == [dict(unit=2, text=last)]
        if same is None:
            assert review['comparisons'][0]['right'] == 2
            saved = read()['understanding']['identity_reading']
            assert saved == task['result']['identity_reading'] and not saved['complete']
            assert len(saved['identities']) == 3 and len(saved['comparisons']) == 3
            return
        assert review['candidates'] == [start, end] and '雨落' not in str(review)
        for item in (a, b, review):
            assert '排除线索' not in str(item)
            assert [r['text'] for r in item['explanations']] == ['仅在雨夜乔装。']
        saved = read()['understanding']['identity_reading']
        assert saved == task['result']['identity_reading'] and saved['complete']
        assert [r['name'] for r in saved['identities']] == (['林渡'] if same else ['黑衣人', '林渡'])
        assert saved['identities'][-1]['start'] == len(first) + 1 + last.index('林渡')


@pytest.mark.parametrize('failure', ['length', 'capacity', 'omission', 'empty_links', 'unknown', 'retry', 'return-2', 'return-3'])
def test_batch_gap(failure):
    check_batch_gap(failure)


def check_batch_gap(failure, *, mysql=False, handler=provider):
    assert not (BACKEND / '.env').exists()
    first = '黑衣人离开。' + '雨落。' * 680
    last = '风停。' * (1300 if failure == 'capacity' else 680) + '场记：黑衣人是林渡。'
    start = dict(unit=1, name='黑衣人', attributes=dict(kind='person'), reason='离开', excerpt='黑衣人')
    end = dict(start, unit=2, name='林渡', excerpt='林渡', reason='揭示姓名')
    answers = [(json.dumps(dict(identities=[start])), 'stop'),
               (json.dumps(dict(identities=[end])), 'length' if failure == 'length' else 'stop'),
               (json.dumps(dict(groups=[dict(members=[2], primary=2, reason='只返回结尾')])), 'stop')]
    if failure in ('retry', 'return-2', 'return-3'):
        answers[-1] = (json.dumps(dict(groups=[dict(members=[1, 2], primary=2, reason='结尾揭示')])), 'stop')
        if failure == 'retry':
            answers.insert(1, (None, 429))
    if failure == 'unknown':
        release = Event()

        def hold(_request):
            release.wait(30)
            return json.dumps(dict(identities=[end]))

        answers[1] = (hold, 'stop')
    if failure == 'empty_links':
        answers[0] = (json.dumps(dict(identities=[], empty=[dict(unit=1, excerpt='黑衣人', reason='无对象')],
                                      comparisons=[dict(left=1, right=2, unit=1, excerpt='黑衣人',
                                                        basis='同名', reason='没有对应身份')])), 'stop')
    with workload(iter(answers), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=handler, mysql=mysql) as (client, database, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(MODEL, json=dict(capability_profile=dict(max_input_tokens=13000))).raise_for_status()
        client.patch(CHAPTER, json=dict(raw_text=first + '\n' + last,
                                      expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        if failure.startswith('return-'):
            assert launch(interrupt=failure).wait(timeout=40) == 81
            assert len(receipts) == int(failure[-1])
        if failure == 'unknown':
            original = launch()
            try:
                wait_for(original, lambda: len(receipts) == 2)
                original.kill()
                original.wait(timeout=10)
            finally:
                release.set()
        worker = launch()
        task = execute(client, worker, accepted)
        if failure.startswith('return-'):
            assert task['status'] == 'succeeded', task.get('error')
            assert len(receipts) == 3
            for scope in ('task', 'operation'):
                used = task['result']['budget'][scope]['used']
                assert (used['requests'], used['corrections']) == (3, 0)
            assert read()['understanding']['identity_reading']['identities'][0]['name'] == '林渡'
            return
        assert task['status'] == 'failed'
        if failure == 'retry':
            retry = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'],
                followup=dict(intent='retry', task_id=task['task_id'])))
            child = execute(client, worker, retry)
            assert child['status'] == 'failed' and len(receipts) == 2
            budget = child['result']['budget']
            assert budget['task']['used']['requests'] == budget['operation']['used']['requests'] == 2
            if not mysql:
                with closing(sqlite3.connect(database)) as db:
                    raw, = db.execute('SELECT execution_progress FROM tasks WHERE id=?', (task['task_id'],)).fetchone()
                seconds = json.loads(raw)['chapter']['operation_seconds']
                assert set(seconds) == {task['task_id'], child['task_id']}
                assert all(t > 0 for t in seconds.values())
                print('retry', seconds, budget['operation']['used']['seconds'])
                # 公开预算读取晚于结算，最多包含本次任务从领取到结束的墙钟时间。
                total = budget['operation']['used']['seconds']
                assert sum(seconds.values()) - .001 <= total <= seconds[task['task_id']] + child['elapsed_ms'] / 1000 + .002
            assert budget['verified']['identity_reading']['candidates'][0]['name'] == '黑衣人'
            assert budget['unprocessed'] == [[len(first)+1, len(first)+1+len(last)]]
            return
        if failure == 'empty_links':
            assert len(receipts) == 1
            assert not (read()['understanding'] or {}).get('identity_reading')
            return
        if failure == 'unknown':
            assert '重复计费' in task['error']
        assert len(receipts) == {'capacity': 1, 'length': 2, 'omission': 3, 'unknown': 2}[failure]
        budget = task['result']['budget']
        assert budget['unprocessed'] == ([] if failure == 'omission' else [[len(first)+1, len(first)+1+len(last)]])
        partial = budget['verified']['identity_reading']
        assert not partial['complete'] and partial['candidates'][0]['name'] == '黑衣人'
        assert not (read()['understanding'] or {}).get('identity_reading')


@pytest.mark.parametrize('mode', ['names', 'counter', 'search', 'last_search'])
def test_cross_segment_review(mode):
    from .test_batches import call

    first = '医生林渡，又称林工。' + '雨落。' * 680
    last = '风停。' * 680 + '另一名林渡不是林工。'
    raw = first + '\n' + last
    start = dict(name='林渡', unit=1, attributes=dict(kind='person'), excerpt='医生林渡',
                 aliases=[dict(unit=1, excerpt='林工')], reason='医生又称林工')
    end = dict(name='林渡', unit=2, attributes=dict(kind='person'), excerpt='另一名林渡', reason='不是林工')
    review = dict(groups=[dict(members=[1, 2], primary=1, reason='同名')])
    if mode == 'counter':
        review['comparisons'] = [dict(left=1, right=2, basis='明确不同', reason='另有其人',
                                      unit=2, excerpt='另一名林渡不是林工')]
    def respond(request):
        data = json.loads(request['messages'][-1]['content'])
        if 'candidates' in data:
            assert data['candidates'] == [start, end]
            if mode == 'last_search':
                return call('search_source', 'opt', query='林工')
            return json.dumps(review)
        unit, = data['units']
        if unit['unit'] == 1:
            assert unit['text'] == first
            return json.dumps(dict(identities=[start]))
        assert unit == dict(unit=2, text=last)
        if mode == 'search':
            return call('search_source', 'opt', query='林工')
        return json.dumps(dict(identities=[end]))

    answers = [(respond, 'stop'), (respond, 'tool_calls' if mode == 'search' else 'stop'),
               (respond, 'tool_calls' if mode == 'last_search' else 'stop')]
    with workload(iter(answers), provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(MODEL, json=dict(capability_profile=dict(max_input_tokens=13000))).raise_for_status()
        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        task = execute(client, launch(), client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'])))
        print(task['task_id'], mode, len(calls), task['status'], task.get('error'))
        budget = task['result']['budget']
        assert len(calls) == (2 if mode == 'search' else 3)
        for layer in ('task', 'operation'):
            used = budget[layer]['used']
            assert (used['requests'], used['tools']) == (len(calls), 0)
        if mode != 'search':
            assert json.loads(calls[2]['request']['messages'][-1]['content'])['candidates'] == [start, end]
        if mode != 'counter':
            assert task['status'] == 'failed'
            assert budget['unprocessed'] == ([[len(first)+1, len(raw)]] if mode == 'search' else [])
            assert task['result']['review_pending']
            assert budget['verified_ranges'] == ([[0, len(first)]] if mode == 'search' else
                                                 [[0, len(first)], [len(first)+1, len(raw)]])
            saved = budget['verified']['identity_reading']
            assert not saved['complete']
            assert [r['start'] for r in saved['candidates']] == ([0] if mode == 'search' else [0, raw.index('另一名')])
            assert not (read()['understanding'] or {}).get('identity_reading')
            return
        saved = read()['understanding']['identity_reading']
        assert saved == task['result']['identity_reading'] and saved['complete']
        assert [r['name'] for r in saved['identities']] == ['林渡', '林渡']
        assert saved['identities'][0]['aliases'][0]['start'] == raw.index('林工')
        link, = saved['comparisons']
        assert link['status'] == '反证' and raw[link['start']:link['end']] == '另一名林渡不是林工'


@pytest.mark.parametrize('interrupt', [None, 'call-3', 'return-3', 'slow-lookup'])
def test_review_lookup_uses_authorized_units_and_original_allowance(interrupt):
    from .test_batches import call, feedback

    first = '林渡，又称林工。' + '雨落。' * 230
    last = '风停。' * 230 + '另一个林渡不是林工。'
    raw = first + '\n禁读林工\n' + last
    other = raw.rindex('林工')
    candidates = [dict(name='林渡', unit=i, excerpt='林渡', reason=reason, attributes=dict(kind='person'))
                  for i, reason in enumerate(('工程师', '另一人'), 1)]

    def collect(request):
        data = json.loads(request['messages'][-1]['content'])
        assert data['units'] == [dict(unit=1, text=first), dict(unit=2, text=last)]
        return json.dumps(dict(identities=candidates))

    def lookup(request):
        data = json.loads(request['messages'][-1]['content'])
        assert data['candidates'] == candidates
        return call('search_source', 'verify', query='林工')

    def decide(request):
        matches = feedback(request, 'verify')['matches']
        assert [m['start'] for m in matches] == [raw.index('林工'), other]
        assert '另一个林渡不是林工' in matches[-1]['context']
        return json.dumps(dict(groups=[dict(members=[i], primary=i, reason='不同') for i in (1, 2)],
                               comparisons=[dict(left=1, right=2, unit=2, excerpt='另一个林渡不是林工',
                                                 reason='另有其人', basis='明确不同')]))

    with workload(iter([(collect, 'stop'), (lookup, 'tool_calls'), (decide, 'stop')]),
                  provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(MODEL, json=dict(capability_profile=dict(max_input_tokens=13000))).raise_for_status()
        rows = [dict(id='hide', category='剧情正文', start=len(first)+1, end=len(first)+5,
                     excerpt='禁读林工', exclude=['故事身份'])]
        client.patch(CHAPTER, json=dict(raw_text=raw, source_classifications=rows,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id='lookup', scope='identity_reading', basis_version=read()['basis_version'])).raise_for_status()
        if interrupt:
            before = read()
            assert launch(interrupt=interrupt).wait(timeout=45) == 81
            assert len(calls) == (3 if interrupt == 'return-3' else 2) and read() == before
        task = execute(client, launch(), accepted)
        print(task['task_id'], len(calls), task['status'], task.get('error'))
        assert task['status'] == 'succeeded' and len(calls) == 3 and '禁读' not in str(calls)
        budget = task['result']['budget']
        for layer in ('task', 'operation'):
            used = budget[layer]['used']
            assert (used['requests'], used['tools']) == (3, 1)
        if interrupt == 'slow-lookup':
            print('active', budget['task']['used']['seconds'])
            assert budget['task']['used']['seconds'] == budget['operation']['used']['seconds'] >= 2
        assert budget['delivery'][0]['received'] == 3
        saved = read()['understanding']['identity_reading']
        assert saved['complete'] and saved['comparisons'][0]['start'] == raw.index('另一个')
