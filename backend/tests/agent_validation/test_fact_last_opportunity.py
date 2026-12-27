"""剧情事实末次候选通过业务核对即可保存，无须另发结束确认。"""
import json

import pytest

from .handover import inputs
from .test_fact_handover import identities, original
from .test_owner_correction import call
from .test_fact_batches import facts_task


def test_last_fact_submission():
    with facts_task('阿旧出场。', defaults=True, request_cap=1) as (read, analyze, event, batch, _, receipts):
        batch(event('阿旧出场'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        assert result['goal']['complete']
        assert read()['understanding']['events'] == result['events']
        assert len(receipts) == 3
        assert result['budget']['task']['used']['tools'] == 1


@pytest.mark.parametrize('cap, interrupt', [(2, None), (1, None), (2, 'return-2')])
def test_last_owner_review(cap, interrupt):
    raw = inputs().raw_text[:22]
    with facts_task(raw, identities(raw), interrupt=interrupt, defaults=True, request_cap=cap) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False, transfer_only=True)
        body['events'].insert(0, dict(event(raw[:8]), action='在车间外', participants=[
            dict(start=0, excerpt='工程师', identity_id=ids['工程师'], role='所在者')]))
        replies.append((call('submit_facts', body=json.dumps(body)), 'tool_calls'))
        if cap == 2:
            def independent(request):
                system, user = request['messages']
                assert system['role'] == 'system'
                assert json.loads(user['content'])['review_objects'] == [ids['眼镜']]
                return json.dumps(review)
            replies.append((independent, 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        assert len(receipts) == cap + 2
        for scope in ('task', 'operation'):
            assert result['budget'][scope]['used']['requests'] == cap
            assert result['budget'][scope]['used']['tools'] == 1
        assert result['goal']['complete'] == (cap == 2)
        saved = read()['understanding']
        assert saved['events'] == result['events']
        assert saved['events'][1]['transfer']['started'] == ids['阿旧']
        owner, = saved['relations']
        assert owner['source'] == ids['工程师']
        assert bool(owner.get('pending_review')) == (cap == 1)


def test_target_search_cannot_spend_owner_review():
    raw = inputs().raw_text[:22]
    with facts_task(raw, identities(raw), defaults=True, request_cap=3) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False, transfer_only=True)

        def search(request):
            receipt = json.loads(request['messages'][-1]['content'])
            assert receipt['questions'][0]['start'] == 0
            assert receipt['pending_review'] == [0]
            return call('search_source', query='车间外')

        def independent(request):
            system, user = request['messages']
            assert system['role'] == 'system'
            assert json.loads(user['content'])['review_objects'] == [ids['眼镜']]
            return json.dumps(review)

        replies.extend([(call('submit_facts', body=json.dumps(body)), 'tool_calls'),
                        (search, 'tool_calls'), (independent, 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        assert len(receipts) == 5
        assert not result['goal']['complete']
        assert result['budget']['task']['used']['tools'] == 2
        receipt, = result['budget']['delivery']
        assert receipt['received'] is None and receipt['retained_only']
        assert result['stages'][0]['questions'][0]['start'] == 0
        owner, = read()['understanding']['relations']
        assert owner['source'] == ids['工程师'] and not owner.get('pending_review')


def test_checked_no_additions_ends_without_confirmation():
    raw = '阿旧出场。'
    with facts_task(raw, defaults=True) as (read, analyze, _, _, replies, receipts):
        empty = [dict(start=0, excerpt=raw, reason='无新增')]
        replies.append((call('submit_facts', body=json.dumps(dict(no_additions=empty))), 'tool_calls'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        assert result['goal']['complete']
        assert result['stages'][0]['no_additions'] == empty
        assert result['budget']['task']['used']['requests'] == len(receipts) - 2 == 1
        assert not read()['understanding'].get('events')


def test_rechecking_same_event_on_last_request_does_not_adopt_it_twice():
    raw = '阿旧出场。'
    with facts_task(raw, request_cap=1) as (read, analyze, event, batch, _, receipts):
        batch(event(raw))
        original_task = analyze('story_facts')
        assert original_task['result']['goal'] == dict(complete=True, adopted_events=[[0, 5]])
        saved = read()['understanding']['events']
        assert len(saved) == 1 and len(receipts) == 3

        batch(event(raw))
        checked = analyze('story_facts')
        assert checked['task_id'] != original_task['task_id']
        assert checked['status'] == 'succeeded'
        assert checked['result']['goal'] == dict(complete=True, adopted_events=[])
        assert read()['understanding']['events'] == saved
        assert len(receipts) == 4
