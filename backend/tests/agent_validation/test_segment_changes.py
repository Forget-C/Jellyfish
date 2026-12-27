"""长文复核前修改依据、撤权、预算耗尽与原操作改稿。"""
from contextlib import closing
import json
import sqlite3

import pytest

from tests.simplification_baseline import BACKEND, wait_for, workload
from .controlled import CHAPTER, provider
from .test_admission import MODEL, execute


@pytest.mark.parametrize('change', ['edit', 'cancel', 'withdrawn', 'delete', 'exclude', 'limit'])
def test_review_change(change):
    assert not (BACKEND / '.env').exists()
    first = '黑衣人离开。' + '雨落。' * 680
    last = '风停。' * 680 + '场记：黑衣人是林渡。'
    start = dict(unit=1, name='黑衣人', attributes=dict(kind='person'), reason='离开', excerpt='黑衣人')
    end = dict(start, unit=2, name='林渡', excerpt='林渡', reason='揭示姓名')
    answers = [dict(identities=[start]), dict(identities=[end]),
               dict(groups=[dict(members=[1, 2], primary=2, reason='结尾揭示')])]

    replies = [(json.dumps(a), 'stop') for a in answers]
    if change == 'limit':
        from .test_batches import call
        replies[-1] = (call('search_source', 'opt', query='林渡'), 'tool_calls')
    with workload(iter(replies), provider_handler=provider) as (client, database, receipts, launch):
        def read(path=CHAPTER):
            return client.get(path).raise_for_status().json()['data']

        def save(**fields):
            client.patch(CHAPTER, json=dict(fields, expected_basis_version=read()['basis_version'])).raise_for_status()

        client.patch(MODEL, json=dict(capability_profile=dict(max_input_tokens=13000))).raise_for_status()
        raw = first + '\n' + last
        manual = dict(id='keep', category='剧情正文', start=0, end=6, excerpt=first[:6])
        save(raw_text=raw, source_classifications=[manual])
        path = CHAPTER + '/analysis/tasks'
        body = dict(request_id=change, scope='identity_reading', basis_version=read()['basis_version'])
        task_id = client.post(path, json=body).raise_for_status().json()['data']['task_id']
        task = '/api/v1/film/tasks/' + task_id
        assert launch(interrupt='source-unsent-3').wait(timeout=45) == 81
        assert len(receipts) == 2
        if change == 'edit':
            save(raw_text=raw.replace('林渡', '陆平'))
        if change == 'exclude':
            save(source_classifications=[manual, dict(id='hide', category='剧情正文', start=len(first)+1,
                                              end=len(raw), excerpt=last, exclude=['故事身份'])])
        if change == 'cancel':
            client.post(task + '/cancel', json={}).raise_for_status()
        if change == 'delete':
            client.delete(CHAPTER).raise_for_status()
        before = None if change == 'delete' else read()
        worker = launch(interrupt='withdrawn' if change == 'withdrawn' else None)
        if change == 'delete':
            with closing(sqlite3.connect(database)) as db:
                wait_for(worker, lambda: db.execute('SELECT status FROM tasks WHERE id=?', (task_id,)).fetchone()[0]
                         in ('failed', 'cancelled'))
            assert client.get(task + '/result').status_code == client.get(CHAPTER).status_code == 404
            assert client.post(path, json=body).status_code == 404 and len(receipts) == 2
            return
        wait_for(worker, lambda: read(task + '/status')['status'] in ('failed', 'cancelled', 'succeeded'))
        result = read(task + '/result')
        data = result['result'] or {}
        budget = data.get('budget', {})
        print(change, task_id, result['status'], result.get('error'), len(receipts))
        assert len(receipts) == (3 if change == 'limit' else 2)
        assert result['status'] == ('cancelled' if change == 'cancel' else 'failed')
        assert before == read() and not before['understanding'].get('identity_reading')
        assert before['source_classifications'][0]['id'] == 'keep'
        assert read(task + '/result') == result
        if change == 'withdrawn':
            assert result['error_code'] == 'task_access_denied' and not data
            return
        assert budget['operation']['used']['requests'] == len(receipts)
        if change != 'cancel':
            assert data['review_pending'] and not data['unprocessed']
            partial = budget['verified']['identity_reading']
            assert not partial['complete']
            assert [c['start'] for c in partial['candidates']] == [0, raw.index('林渡')]
            if change == 'limit':
                assert '额度不足' in result['error']
                assert budget['task']['used']['tools'] == 0
                assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['candidates'] == [start, end]
            else:
                assert '依据已变化' in result['error']


def test_revise_segment():
    from .test_continue_classification import classify

    assert not (BACKEND / '.env').exists()
    first, last = [letter * 6000 + '。' for letter in '甲乙']
    replacement = '丙' * 1500 + '。'

    def reply(request):
        return json.dumps(json.loads(classify(request)), ensure_ascii=False)

    with workload(iter([(reply, 'stop')] * 3), provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def classify_text(text, **extra):
            client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read()['basis_version'])).raise_for_status()
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                scope='classification', basis_version=read()['basis_version'], **extra))
            return execute(client, worker, accepted)

        worker = launch()
        original = classify_text(first + '\n' + last, request_id='first')
        assert original['status'] == 'succeeded'
        follow = dict(intent='revise', task_id=original['task_id'])
        child = classify_text(first + '\n' + replacement, request_id='next', followup=follow)
        print(original['task_id'], child['task_id'], child['status'], child.get('error'), len(receipts))
        assert child['status'] == 'succeeded'
        assert [json.loads(c['request']['messages'][-1]['content'])['raw_text'].strip()
                for c in receipts] == [first, last, replacement]
        assert child['result']['budget']['operation']['used']['requests'] == 3
        assert [r['excerpt'] for r in read()['source_classifications']] == [first, replacement]
