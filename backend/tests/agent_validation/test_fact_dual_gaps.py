"""F-02 同任务从相同的两处缺口分别交付。"""
import json

import pytest

from .handover import inputs
from .test_fact_batches import facts_task
from .test_fact_handover import identities, original
from .test_owner_correction import call, feedback


def link_counter(review, raw, ids):
    review['findings'].append(dict(
        claim=dict(start=22, excerpt=raw[22:34], source=ids['林渡'], target=ids['眼镜'],
                   code='owns', scope='现实'),
        kind='误认', reason='阿旧误以为', counter=[dict(start=8, excerpt=raw[8:22])]))


@pytest.mark.parametrize('opening,linked,unresolved', [
    (False, False, {0, 27}), (True, False, {27}), (False, True, {0}), (True, True, set()),
])
def test_dual_gaps(opening, linked, unresolved):
    raw = inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True) as (read, analyze, event, _, replies, receipts):
        before = read()
        ids = {p['name']: p['id'] for p in before['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False)

        def supplement(request):
            receipt = feedback(request, 'submit_facts')
            assert read() == before
            first, = receipt['coverage_gaps']
            owner, = receipt['ownership_gaps']
            assert first['span'] == [0, 8] and first['checked'] == [[8, 46]]
            assert owner['span'] == [27, 33] and owner['item'] == ids['眼镜']
            assert 'submit_facts' in first['actions'] and owner['actions'] == ['ownership_review']
            for gap in (first, owner):
                assert gap['first_request'] == 1 and gap['remaining']['task']['requests'] == 7
                assert not gap['stalled']
            return json.dumps(dict(events=[dict(event(first['excerpt']), action='在车间外')]) if opening else {})

        def independent(request):
            payload = json.loads(request['messages'][-1]['content'])
            assert payload['review_objects'] == [ids['眼镜']] and payload['raw_text'] == raw
            if linked:
                link_counter(review, raw, ids)
            return json.dumps(review)

        replies.extend([(call('submit_facts', body=json.dumps(body)), 'tool_calls'),
                        (supplement, 'stop'), (independent, 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        stage, = result['stages']
        print(task['task_id'], result['goal'], result['budget']['task']['used'], result['coverage']['questions'])
        used = result['budget']['task']['used']
        assert len(receipts) == 5 and used['requests'] == 3 and used['tools'] == 1 and not used['corrections']
        assert result['applied'] and result['goal']['adopted_relations'] == [0]
        assert stage['ownership_reviews'][0]['adopted']
        assert {q['start'] for q in stage['questions']} == unresolved
        assert {q['start'] for q in result['coverage']['questions']} == unresolved
        assert bool(stage.get('coverage_gaps')) != opening
        assert bool(stage.get('ownership_gaps')) != linked
        assert result['goal']['complete'] == result['coverage']['chapter_complete'] == (not unresolved)
        saved = read()['understanding']
        assert saved['events'] == result['events'] and saved['relations'] == result['relations']
        spans = ([[0, 8]] if opening else []) + [[8, 22], [22, 34], [34, 46]]
        assert result['goal']['adopted_events'] == spans
        assert [[e['start'], e['end']] for e in saved['events']] == spans
        assert saved['events'][-3]['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
        assert saved['events'][-2]['cognition']['truth'] is False
        owner, = saved['relations']
        assert owner['source'] == ids['工程师'] and owner['target'] == ids['眼镜'] and not owner.get('pending_review')


@pytest.mark.parametrize('case,unresolved', [
    ('same', set()), ('expired_event', {0}), ('expired_relation', {8, 11, 27}), ('missing_counter', {27}),
])
def test_rechecked_unchanged_facts(case, unresolved):
    from copy import deepcopy

    from app.services.chapters.ownership_evidence import restore_owner
    from app.services.chapters.story_analysis import FactBatches, merge_facts
    from .test_fact_handover import handover_basis

    basis, ids, body, review = handover_basis(False)
    raw = basis.raw_text
    first = dict(start=0, excerpt=raw[:8], action='在车间外', nature='实际发生',
                 layer='现实', story_time='待定', audience='可见', participants=[])
    link_counter(review, raw, ids)

    def deliver(batch):
        batches = FactBatches(basis)
        batches.submit(json.dumps(batch))
        result = restore_owner(batches, json.dumps(review)).model_dump(mode='json')
        merge_facts(basis.prior, result, snapshot=basis.model_dump(mode='json'))
        return result

    assert deliver(dict(body, events=[first, *body['events']]))['goal']['complete']
    if case == 'expired_event':
        basis.prior['events'][0]['needs_review'] = True
    elif case == 'expired_relation':
        basis.prior['relations'][0]['needs_review'] = True
    elif case == 'missing_counter':
        review['findings'].pop()
    before = deepcopy(basis.prior)
    again = deliver(body)
    assert again['goal'] == dict(complete=not unresolved, adopted_events=[], unchanged_relations=[0])
    assert basis.prior['events'] == before['events'] and basis.prior['relations'] == before['relations']
    assert {q['start'] for q in again['coverage']['questions']} == unresolved
