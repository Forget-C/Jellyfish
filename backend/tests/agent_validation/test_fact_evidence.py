"""F-06 实收、回执和章节重读分别核对。"""
from copy import deepcopy
import json

from .handover import inputs
from .test_fact_batches import facts_task
from .test_fact_handover import identities, original
from .test_owner_correction import call, feedback


def test_endpoint_relocation_after_search_reclaim():
    raw = inputs().raw_text[:22]
    with facts_task(raw, identities(raw), defaults=True, interrupt='call-3') as (
            read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False, transfer_only=True)
        body['events'].insert(0, dict(event(raw[:8]), action='在车间外'))
        wrong = deepcopy(body)
        wrong['relations'][0]['event_links'][0]['source_start'] = 19

        def relocate(request):
            assert '事件 [8] 的关系端点 source [19]' in feedback(request, 'submit_facts')['issue']
            return call('search_source', query='工程师', offset=8)

        def repair(request):
            hit, = feedback(request, 'search_source')['matches']
            assert hit['start'] == 11 and hit['reference'] and hit['context'] == raw
            return json.dumps(body)

        replies.extend([(call('submit_facts', body=json.dumps(wrong)), 'tool_calls'),
                        (relocate, 'tool_calls'), (repair, 'stop'), (json.dumps(review), 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == 6
        assert json.loads(receipts[2]['request']['messages'][1]['content'])['raw_text'] == raw
        assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['review_objects'] == [ids['眼镜']]
        budget = task['result']['budget']
        print(task['task_id'], budget['task'])
        for layer in ('task', 'operation'):
            used = budget[layer]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (4, 2, 1)
        receipt, = budget['delivery']
        assert (receipt['origin'], receipt['received']) == ('agent', 3)
        assert budget['reading'] == [
            dict(origin='agent', request=3, status='完整', positions=[[11, 14]], new_text=[])]
        relation, = read()['understanding']['relations']
        assert relation['source'] == ids['工程师'] and not relation.get('pending_review')


def test_empty_and_repeated_lookup_are_metered_without_new_text():
    with facts_task('阿旧出场。', defaults=True) as (read, analyze, event, _, replies, receipts):
        replies.append((call('search_source', query='阿旧'), 'tool_calls'))
        repeat, = call('search_source', query='阿旧')
        empty, = call('search_source', query='不存在')
        replies.append(([dict(repeat, id='again'), dict(empty, id='miss')], 'tool_calls'))
        replies.append((json.dumps(dict(events=[event('阿旧出场')])), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == 5
        hit, = feedback(receipts[3]['request'], 'search_source')['matches']
        actual = {msg['tool_call_id']: json.loads(msg['content'])
                  for msg in receipts[4]['request']['messages'][-2:]}
        assert actual['again']['references'] == [hit['reference']]
        assert actual['miss'] == dict(status='范围内无匹配', matches=[])
        budget = task['result']['budget']
        print(task['task_id'], budget['task'])
        assert [row['received'] for row in budget['delivery']] == [2, 3, 3]
        assert budget['reading'] == [
            dict(origin='agent', request=2, status='完整', positions=[[0, 2]], new_text=[]),
            dict(origin='agent', request=3, status='已提供', positions=[], new_text=[]),
            dict(origin='agent', request=3, status='范围内无匹配', positions=[], new_text=[])]
        for layer in ('task', 'operation'):
            used = budget[layer]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (3, 3, 0)
        assert read()['understanding']['events'][0]['action'] == '阿旧出场'
