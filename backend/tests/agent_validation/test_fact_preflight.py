"""F-02 结束前按有效保留事实核对首句。"""
import json

import pytest

from app.core.contracts.source_analysis import FactTarget
from app.services.chapters.story_analysis import FactBatches, merge_facts
from app.services.directing.errors import DirectingOutputError
from .test_fact_handover import handover_basis


def test_repeated_reading_in_followup_is_not_new_evidence():
    basis, _, body, _ = handover_basis(False)
    checked = dict(start=0, excerpt=basis.raw_text[:8], state='checked')
    reply = json.dumps(dict(body, readings=[checked]))
    batches = FactBatches(basis)
    original = batches.submit(reply)
    assert original.events and original.relations
    repeated = batches.submit(reply)
    assert repeated == original
    assert any(q['start'] == 0 for q in repeated.stages[0]['questions'])
    with pytest.raises(DirectingOutputError):
        batches.submit(json.dumps(dict(readings=[dict(checked, state='reused')])))
    with pytest.raises(DirectingOutputError):
        FactBatches(basis).submit(json.dumps(dict(body, readings=[checked, checked])))


@pytest.mark.parametrize('case', ['valid', 'expired', 'local'])
def test_retained_first_sentence(case):
    basis, _, body, _ = handover_basis(False)
    first = dict(start=0, excerpt=basis.raw_text[:8], action='在车间外', nature='实际发生',
                 layer='现实', story_time='待定', audience='可见', participants=[])
    prior = FactBatches(basis).submit(json.dumps(dict(events=[first]))).events[0].model_dump()
    if case == 'expired':
        prior['needs_review'] = True
    if case == 'local':
        basis.fact_target = FactTarget(mode='selection', span=dict(start=8, end=46))
    basis.prior['events'] = [prior]
    candidate = FactBatches(basis).submit(json.dumps(body))
    stage, = candidate.stages
    assert {q['start'] for q in stage['questions']} == ({0, 27} if case == 'expired' else {27})

    result = candidate.model_dump(mode='json')
    merge_facts(dict(basis.prior), result, snapshot=basis.model_dump(mode='json'))
    outcomes = result['coverage']['body']['outcomes']
    assert outcomes.get('reused') == ([(0, 8)] if case == 'valid' else None)
    assert outcomes.get('unprocessed') == ([(0, 8)] if case == 'expired' else None)
    assert result['coverage']['scope'] == ([(8, 46)] if case == 'local' else [(0, 46)])


@pytest.mark.parametrize('direct', [False, True])
def test_preflight_before_delivery(direct):
    from .handover import inputs
    from .test_fact_batches import facts_task
    from .test_fact_handover import identities, original

    raw = inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True, interrupt='return-2' if direct else None) as (
            read, analyze, event, _, replies, receipts):
        before = read()
        ids = {p['name']: p['id'] for p in before['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False)
        call = dict(type='function', id='submit', function=dict(
            name='submit_facts', arguments=json.dumps(dict(body=json.dumps(body)))))

        def finish(_):
            assert read() == before
            return '{}'

        first = (json.dumps(body), 'stop') if direct else ([call], 'tool_calls')
        replies.extend([first, (finish, 'stop'), (json.dumps(review), 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        assert len(receipts) == 5
        feedback = json.loads(receipts[3]['request']['messages'][-1]['content'])
        gap, = feedback['coverage_gaps']
        assert gap['span'] == [0, 8] and gap['excerpt'] == raw[:8]
        assert gap['checked'] == [[8, 46]] and gap['scope'] == [[0, 46]]
        assert gap['dependencies'] == ['剧情正文'] and gap['reserved_reviews'] == 1
        assert gap['actions'] == ['submit_facts', 'no_additions']
        assert gap['remaining']['task']['requests'] == 7
        stage, = result['stages']
        final, = stage['coverage_gaps']
        print(task['task_id'], final)
        assert final['first_request'] == 1 and final['remaining']['task']['requests'] == 5
        assert final['span'] == [0, 8] and final['stalled'] is False
        assert not result['goal']['complete']
        assert [e['start'] for e in read()['understanding']['events']] == [8, 22, 34]


def test_exhausted_preflight():
    from .handover import inputs
    from .test_fact_batches import facts_task
    from .test_fact_handover import identities, original

    raw = inputs().raw_text
    with facts_task(raw, identities(raw), request_cap=2) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False)
        replies.extend([(json.dumps(body), 'stop'), (json.dumps(review), 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded' and len(receipts) == 4
        gap, = task['result']['stages'][0]['coverage_gaps']
        print(task['task_id'], gap)
        assert gap['first_request'] == 1 and gap['remaining']['task']['requests'] == 0
        assert gap['actions'] == [] and not task['result']['goal']['complete']
