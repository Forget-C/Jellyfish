"""按同一候选的原文和成员引用对照两次核验。"""
import pytest

from app.services.chapters.candidate_book import CandidateBook, Ownership

from .handover import candidate, inputs


def test_owner_replaces_receiver():
    basis = inputs(True)
    basis.identities[0]['aliases'] = [dict(start=11, end=14, excerpt='工程师')]
    owner = Ownership('p', 'chapter', 'c', 'task', basis)
    body = candidate()
    role = body['classifications'][1]['events'][0]['participants'].pop()
    book = CandidateBook(owner)
    initial = book.submit(owner, 'first', body)
    ref = next(k for k, v in initial.refs.items() if v == (1, 0, 'participants', 1))
    stage = book.edit(owner, 'second', ref, role).stage
    assert not stage['complete']
    assert stage['resolved_relations'] == [(1, 0, 2)]
    assert stage['pending_relations'] == [(1, 0, 1)]
    assert stage['lost_relations'] == [(1, 0, 1)]
    assert stage['retained_relations'] == [(1, 0, 0)]
    assert stage['verified_events'] == [0, 1, 2, 3]


@pytest.mark.parametrize('reason', ['持有不在本次修正范围', '超出未决关系修正范围'])
def test_protected_after_repair(reason):
    from app.core.contracts.source_analysis import LocatedEvent
    from .controlled import analyze
    from .test_handover import assert_handover
    from .test_owner_correction import call, repair, feedback

    body = candidate()
    transfer = body['classifications'][1]['events'][0]
    transfer['participants'].pop()

    def regress(request):
        receipt = feedback(request, 'edit_event')
        assert receipt['stage']['resolved_relations'] == [[1, 0, 2]]
        if reason == '超出未决关系修正范围':
            ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'event'])
            return call('edit_event', request='third', ref=ref, add='participants',
                        value=dict(role='目击者', name='访客'))
        ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'relations', 0])
        return call('edit_event', request='third', ref=ref, value=dict(transfer['relations'][0], status='成立'))

    def finish(request):
        assert feedback(request, 'edit_event')['stop'] == reason
        return '{"done": true}'

    basis = inputs(True)
    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'), (repair, 'tool_calls'),
              (regress, 'tool_calls')]
    with analyze(basis, dict(done=True), merge_owner=True, shared=True, candidate_requests=8,
                 variant='C', rounds=rounds, final_reply=finish) as run:
        assert_handover(basis, [LocatedEvent.model_validate(e) for e in run.after['understanding']['events']])
