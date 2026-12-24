"""T14、T16、T28 对照补查实际交付和两层额度。"""
import json

from .test_fact_batches import facts_task
from .test_owner_correction import call, feedback


def test_outline_no_progress():
    with facts_task('阿旧进门。灯灭。') as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('阿旧进门'), event('灯灭')])), 'stop'))
        assert analyze('story_facts')['status'] == 'succeeded'
        before = read()
        count = len(receipts)
        for query in ('不存在', '也没有'):
            replies.append((call('search_source', query=query), 'tool_calls'))
        replies.append((json.dumps(dict(summary='阿旧进门，灯灭。', events=[1, 2])), 'stop'))
        task = analyze('outline')
        assert len(receipts) == count + 2
        assert feedback(receipts[-1]['request'], 'search_source')['status'] == '范围内无匹配'
        assert task['status'] == 'failed' and '无进展' in task['error']
        for layer in ('task', 'operation'):
            used = task['result']['budget'][layer]['used']
            assert used['requests'] == used['tools'] == 2
        assert read() == before


def test_outline_repeat():
    with facts_task('阿旧进门。灯灭。') as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('阿旧进门'), event('灯灭')])), 'stop'))
        assert analyze('story_facts')['status'] == 'succeeded'
        count = len(receipts)
        replies.extend([(call('search_source', query='灯灭'), 'tool_calls'),
                        (call('search_source', query='灯灭'), 'tool_calls'),
                        (json.dumps(dict(summary='阿旧进门，灯灭。', events=[1, 2])), 'stop')])
        task = analyze('outline')
        assert len(receipts) == count + 3
        assert task['status'] == 'succeeded', task
        assert feedback(receipts[-2]['request'], 'search_source')['matches'][0]['context'] == '阿旧进门。灯灭。'
        assert feedback(receipts[-1]['request'], 'search_source')['status'] == '已提供'
        assert task['result']['budget']['reading'] == [
            dict(origin='agent', request=2, status='完整', positions=[[5, 7]], new_text=[[4, 5], [7, 8]]),
            dict(origin='agent', request=3, status='已提供', positions=[], new_text=[])]
        assert read()['understanding']['outline']['summary'] == '阿旧进门，灯灭。'


def test_review_receipt_after_restart():
    raw = '阿旧拥有怀表。'
    identities = [dict(unit=1, name=name, excerpt=name, reason='直接出现', attributes=dict(kind=kind))
                  for name, kind in [('阿旧', 'person'), ('怀表', 'object')]]
    with facts_task(raw, identities, interrupt='call-3') as (read, analyze, _, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        claim = dict(code='owns', source=ids['阿旧'], target=ids['怀表'], start=0, excerpt=raw, scope='现实')
        replies.extend([
            (json.dumps(dict(relations=[claim])), 'stop'),
            (call('search_source', query='怀表'), 'tool_calls'),
            (json.dumps(dict(findings=[dict(claim=claim, kind='客观归属', reason='首句明示', counter=[])])), 'stop'),
        ])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        assert len(receipts) == 5
        assert feedback(receipts[-1]['request'], 'search_source')['matches'][0]['context'] == raw
        budget = task['result']['budget']
        for layer in ('task', 'operation'):
            assert budget[layer]['used']['requests'] == 3 and budget[layer]['used']['tools'] == 1
        assert budget['reading'] == [
            dict(origin='agent', request=3, status='完整', positions=[[4, 6]], new_text=[])]
        relation, = read()['understanding']['relations']
        assert relation['source'] == ids['阿旧'] and not relation.get('pending_review')


def test_outline_last_request_cannot_replace_delivery():
    with facts_task('阿旧进门。灯灭。') as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('阿旧进门'), event('灯灭')])), 'stop'))
        assert analyze('story_facts')['status'] == 'succeeded'
        before = read()
        count = len(receipts)
        for query in ('阿旧', '进门', '灯灭'):
            replies.append((call('search_source', query=query), 'tool_calls'))
        task = analyze('outline')
        assert task['status'] == 'failed' and len(receipts) == count + 3
        for layer in ('task', 'operation'):
            used = task['result']['budget'][layer]['used']
            assert used['requests'] == 3 and used['tools'] == 2
        assert '额度' in task['error']
        assert read() == before
