"""F-03、F-06 专项按缺口补查、提交后只剩独立复核。"""
import json

import pytest

from .controlled import CHAPTER
from .handover import inputs
from .test_admission import MODEL
from .test_fact_batches import facts_task
from .test_fact_dual_gaps import link_counter
from .test_fact_handover import identities, original
from .test_owner_correction import call, feedback


def test_collect_only_until_independent_review():
    raw = inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True) as (read, analyze, event, _, replies, receipts):
        before = read()
        ids = {p['name']: p['id'] for p in before['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False)
        link_counter(review, raw, ids)

        def locate(request):
            receipt = feedback(request, 'submit_facts')
            opening, = receipt['coverage_gaps']
            owner, = receipt['ownership_gaps']
            assert opening['span'] == [0, 8] and opening['checked'] == [[8, 46]]
            assert owner['span'] == [27, 33] and owner['actions'] == ['ownership_review']
            return call('search_source', query='车间外')

        def supplement(request):
            hit, = feedback(request, 'search_source')['matches']
            assert hit['start'] == 4 and hit['reference'] and hit["context"] == raw[:39]
            assert read() == before
            first = dict(event(raw[:8]), action='在车间外')
            return call('submit_facts', body=json.dumps(dict(events=[first])))

        replies.extend([(call('submit_facts', body=json.dumps(body)), 'tool_calls'),
                        (locate, 'tool_calls'), (supplement, 'tool_calls'), (json.dumps(review), 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        print(task['task_id'], result['budget']['task'], result['goal'])
        assert len(receipts) == 6
        system, user = receipts[-1]['request']['messages']
        assert system['role'] == 'system'
        initial = json.loads(receipts[2]['request']['messages'][-1]['content'])
        assert json.loads(user['content']) == dict({key: initial[key] for key in (
            'raw_text', 'classifications', 'identities', 'references', 'source_mentions', 'explanations', 'fact_target'
        )}, review_objects=[ids['眼镜']], review_spans=[[8, 22]])
        for scope in ('task', 'operation'):
            used = result['budget'][scope]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (4, 3, 0)
        assert result['budget']['reading'] == [
            dict(origin='agent', request=3, status='完整', positions=[[4, 7]], new_text=[])]
        assert result['goal']['complete'] and not result['coverage']['questions']
        saved = read()['understanding']
        assert saved['events'] == result['events'] and [row['start'] for row in saved['events']] == [0, 8, 22, 34]
        owner, = saved['relations']
        assert owner['source'] == ids['工程师'] and owner['event_links'][0]['source_start'] == 11


@pytest.mark.parametrize('change', ['tools', 'basis', 'cancel'])
def test_no_followup_after_change(change):
    raw = inputs().raw_text
    client = None

    def prepare(api, _):
        nonlocal client
        client = api

    with facts_task(raw, identities(raw), defaults=True, prepare=prepare) as (read, analyze, event, _, replies, receipts):
        before = read()
        ids = {p['name']: p['id'] for p in before['understanding']['identity_reading']['identities']}
        body, _ = original(event, ids, False)
        candidate = call('submit_facts', body=json.dumps(body))

        def withdraw(_):
            if change == 'tools':
                client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))).raise_for_status()
            else:
                client.patch(CHAPTER, json=dict(raw_text=raw + '灯亮。',
                                                expected_basis_version=before['basis_version'])).raise_for_status()
            return candidate

        replies.append((candidate if change == 'cancel' else withdraw, 'tool_calls'))
        task = analyze('story_facts', cancel=change == 'cancel')
        print(change, task['task_id'], task.get('error'), task.get('error_code'), len(receipts))
        assert len(receipts) == 3
        assert task['status'] == ('cancelled' if change == 'cancel' else 'failed')
        if change == 'tools':
            assert task['error_code'] == 'chapter_model_changed' and '工具结果' in task['error']
        if change == 'basis':
            assert '依据已变化' in task['error']
            assert read()['raw_text'] == raw + '灯亮。'
        if change == 'cancel':
            assert task['error_code'] == 'task_cancelled'
        assert not (read()['understanding'] or {}).get('events')
