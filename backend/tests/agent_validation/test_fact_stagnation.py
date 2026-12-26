"""F-04 公开剧情事实任务的局部停止与独立交付。"""
import json

from .test_fact_batches import facts_task
from .test_owner_correction import call, feedback
from .handover import inputs
from .test_fact_handover import identities, original


def test_parallel_search_stalls_after_two_rounds():
    with facts_task('阿旧进门。灯亮。', defaults=True, interrupt='return-3') as (
            read, analyze, event, batch, replies, receipts):
        batch(event('灯亮'))
        for terms in (('关门', '出门'), ('关门',)):
            searches = [dict(call('search_source', query=q)[0], id=str(len(replies)) + q) for q in terms]
            replies.append((searches, 'tool_calls'))
        replies.append(('{}', 'stop'))
        task = analyze('story_facts')
        print(task['task_id'], task.get('error'), len(receipts))
        assert task['status'] == 'succeeded'
        result = task['result']
        assert len(receipts) == 5
        for layer in ('task', 'operation'):
            used = result['budget'][layer]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (3, 4, 0)
        assert not result['goal']['complete']
        assert result['correction_stop'] == '无进展'
        gap, = result['stages'][0]['coverage_gaps']
        assert gap['first_request'] == 1
        assert gap['span'] == [0, 5] and gap['stalled'] and not gap['actions']
        assert read()['understanding']['events'] == result['events']
        assert result['events'][0]['action'] == '灯亮'


def test_endpoint_cycle_retains_first_sentence():
    from copy import deepcopy

    raw = inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True, interrupt='return-3') as (
            read, analyze, event, batch, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, _ = original(event, ids, False)
        batch(event(raw[:7]))
        for index, side in enumerate(('source', 'target', 'source')):
            wrong = deepcopy(body)
            wrong['relations'][0]['event_links'][0][side + '_start'] = 19
            if index == 2:
                wrong['events'].reverse()
            submission = call('submit_facts', body=json.dumps(wrong))
            submission[0]['id'] += str(len(replies))
            replies.append((submission, 'tool_calls'))
        replies.append(('{}', 'stop'))
        task = analyze('story_facts')
        result = task['result']
        print(task['task_id'], task.get('error'), result.get('correction_stop'), len(receipts))
        assert task['status'] == 'succeeded'
        assert result['correction_stop'] == '判断往返'
        regression = result['stages'][0]['endpoint_regression']
        assert regression['span'] == [8, 22]
        first, second, again = regression['attempts']
        assert first == again != second
        assert len(receipts) == 6
        for layer in ('task', 'operation'):
            used = result['budget'][layer]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (4, 4, 2)
        assert not result['goal']['complete']
        assert read()['understanding']['events'] == result['events']
        assert result['events'][0]['action'] == raw[:7]


def test_repeated_and_empty_search_cannot_extend_collection():
    with facts_task('阿旧出场。', defaults=True) as (read, analyze, event, _, replies, receipts):
        for item, query in enumerate(('阿旧', '阿旧', '不存在')):
            search, = call('search_source', query=query)
            replies.append(([dict(search, id=f'lookup-{item}')], 'tool_calls'))
        replies.append((json.dumps(dict(events=[event('阿旧出场')])), 'stop'))
        task = analyze('story_facts')
        assert len(receipts) == 5
        assert task['status'] == 'failed' and '无进展' in task['error']
        budget = task['result']['budget']
        print(task['task_id'], budget['task'])
        assert budget['search_results'] == ['完整', '已提供', '范围内无匹配']
        assert [row['received'] for row in budget['delivery']] == [2, 3, None]
        hit, = feedback(receipts[3]['request'], 'lookup-0')['matches']
        assert feedback(receipts[4]['request'], 'lookup-1')['references'] == [hit['reference']]
        assert all(not row['new_text'] for row in budget['reading'])
        for layer in ('task', 'operation'):
            used = budget[layer]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (3, 3, 0)
        assert not read()['understanding'].get('events')


def test_stalled_search_retains_transfer_and_independent_review():
    raw = inputs().raw_text[:22]
    with facts_task(raw, identities(raw), defaults=True) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False, transfer_only=True)
        replies.extend([(call('submit_facts', body=json.dumps(body)), 'tool_calls'),
                        (call('search_source', query='不存在'), 'tool_calls'),
                        (call('search_source', query='仍不存在'), 'tool_calls'),
                        (json.dumps(review), 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        assert len(receipts) == 6
        assert feedback(receipts[3]['request'], 'submit_facts')['questions'][0]['start'] == 0
        assert feedback(receipts[4]['request'], 'search_source')['status'] == '范围内无匹配'
        _, blind = receipts[5]['request']['messages']
        assert json.loads(blind['content'])['review_objects'] == [ids['眼镜']]
        budget = result['budget']
        print(task['task_id'], budget['task'])
        assert [row['received'] for row in budget['delivery']] == [3, None]
        assert budget['delivery'][1]['retained_only']
        assert result['correction_stop'] == '无进展'
        assert not result['goal']['complete']
        saved = read()['understanding']
        assert saved['events'][0]['transfer']['started'] == ids['阿旧']
        owner, = saved['relations']
        assert owner['source'] == ids['工程师'] and not owner.get('pending_review')


def test_other_sentence_does_not_reset_stalled_gap():
    with facts_task('阿旧进门。灯亮。门开。', defaults=True) as (read, analyze, event, batch, replies, receipts):
        batch(event('灯亮'))
        for query in ('离开', '门开', '出门'):
            replies.append((call('search_source', query=query), 'tool_calls'))
        batch(event('门开'))
        replies.append(('{}', 'stop'))
        task = analyze('story_facts')
        print(task['task_id'], task.get('error'), len(receipts))
        assert task['status'] == 'succeeded'
        assert len(receipts) == 7
        result = task['result']
        gap, = result['stages'][0]['coverage_gaps']
        assert gap['span'] == [0, 5] and gap['stalled'] and not gap['actions']
        assert result['correction_stop'] == '无进展' and not result['goal']['complete']
        assert [e['action'] for e in read()['understanding']['events']] == ['灯亮', '门开']


def test_reordered_batches_do_not_renew_a_missing_sentence():
    with facts_task('阿旧进门。灯亮。门开。', defaults=True) as (read, analyze, event, batch, replies, receipts):
        light, door = event('灯亮'), event('门开')
        batch(light, door)
        batch(door, light)
        batch(light, door)
        replies.append(('{}', 'stop'))
        task = analyze('story_facts')
        print(task['task_id'], task.get('error'), len(receipts))
        assert task['status'] == 'succeeded'
        assert len(receipts) == 5
        result = task['result']
        assert result['correction_stop'] == '无进展' and not result['goal']['complete']
        assert [e['action'] for e in read()['understanding']['events']] == ['灯亮', '门开']


def test_new_position_reopens_only_the_related_gap():
    with facts_task('阿旧进门。灯亮。门开。', defaults=True) as (read, analyze, event, batch, replies, receipts):
        batch(event('灯亮'))
        for query in ('离开', '出门', '进门'):
            replies.append((call('search_source', query=query), 'tool_calls'))
        batch(event('门开'))

        def deliver(request):
            gap, = json.loads(request['messages'][-1]['content'])['coverage_gaps']
            assert gap['span'] == [0, 5] and not gap['stalled'] and 'submit_facts' in gap['actions']
            return json.dumps(dict(events=[event('阿旧进门')]))

        replies.append((deliver, 'stop'))
        task = analyze('story_facts')
        print(task['task_id'], task.get('error'), len(receipts))
        assert task['status'] == 'succeeded'
        assert len(receipts) == 8
        assert task['result']['goal']['complete']
        assert [e['action'] for e in read()['understanding']['events']] == ['阿旧进门', '灯亮', '门开']
