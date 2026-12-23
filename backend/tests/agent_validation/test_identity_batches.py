"""长章从实际请求到首尾核验与任务回执。"""
import json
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
                  provider_handler=handler, mysql=mysql) as (client, _, receipts, launch):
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
