"""V1 只按实际缺端和授权原文核实进展。"""
import pytest

from app.services.chapters.candidate_book import CandidateBook, Ownership
from app.services.chapters.source_evidence import Evidence

from .handover import candidate, inputs


def test_diagnosis_once():
    owner = Ownership('p', 'chapter', 'c', 't', inputs(True))
    book = CandidateBook(owner)
    body = candidate()
    event = body['classifications'][1]['events'][0]
    event['participants'].pop()
    first = book.submit(owner, 'one', body)
    assert first.stage['gains'][0]['reason'] == '定位缺端'
    ref = next(k for k, v in first.refs.items() if v == (1, 0, 'relations', 2))
    again = book.edit(owner, 'two', ref, event['relations'][2])
    assert again.stage['gains'] == []


def test_same_location_can_support_two_missing_roles():
    owner = Ownership('p', 'chapter', 'c', 't', inputs(True))
    book = CandidateBook(owner)
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop(2)
    book.submit(owner, 'one', body)
    evidence = Evidence(owner.basis, questions=lambda: book.questions(owner))
    assert evidence.query('车间')['gains'] == []
    result = evidence.query('眼镜')
    assert len(result['gains']) == 3
    assert all(g['range'] == [15, 17] for g in result['gains'])
    assert evidence.query('的眼镜')['gains'] == []
    assert evidence.query(reference=result['matches'][0]['reference'])['gains'] == []


def test_exclusion_requires_full_literal_search():
    basis = inputs()
    basis.authorized = [[0, 22], [34, 46]]
    key = (0, 46, '访客', '必要字面出现')
    evidence = Evidence(basis, questions=lambda: [(key, '访客', '排除候选')])
    for offset in (8, 23, 99):
        assert evidence.query('访客', offset=offset)['gains'] == []
    assert evidence.query('无关')['gains'] == []
    assert evidence.query('访客')['gains'] == [
        dict(problem=key, reason='排除候选', checked=[[0, 22], [34, 46]])]
    assert evidence.query('访客')['gains'] == []


def test_verified_clarification():
    basis = inputs()
    questions = [((34, 46, '眼镜', '所属', name), '眼镜属于工程师', reason)
                 for name, reason in [('林渡', '反证'), ('工程师', '新增事实')]]
    evidence = Evidence(basis, questions=lambda: questions)
    assert not evidence.query('眼镜属于林渡')['gains']
    gains = evidence.query('眼镜属于工程师')['gains']
    assert [g['reason'] for g in gains] == ['反证', '新增事实']
    assert all(g['range'] == [38, 45] for g in gains)


@pytest.mark.parametrize('cap', [None, 8])
def test_worker_uses_missing_endpoint_evidence(cap):
    from .controlled import analyze
    from .test_batches import call, feedback

    body = candidate()
    role = body['classifications'][1]['events'][0]['participants'].pop()
    refs = []

    def locate(request):
        state = feedback(request, 'submit')
        assert state['stage']['gains'][0]['reason'] == '定位缺端'

        refs.extend(k for k, v in state['refs'].items() if v == [1, 0, 'event'])
        return call('search_source', 'find', query='工程师')

    def finish(request):
        result = feedback(request, 'find')
        gain, = result['gains']
        assert gain['range'] == [11, 14]
        assert gain['reference'] == result['matches'][1]['reference']
        if cap:
            return call('edit_event', 'fix', request='two', ref=refs[0], add='participants', value=role)
        return '{"done": true}'

    rounds = [(call('submit_events', 'submit', request='one', body=body), 'tool_calls'),
              (locate, 'tool_calls')]
    if cap:
        rounds.append((finish, 'tool_calls'))

    def done(request):
        assert feedback(request, 'fix')['complete']
        return '{"done": true}'

    with analyze(inputs(True), {'done': True}, merge_owner=True, shared=True, rounds=rounds,
                 candidate_requests=cap, final_reply=done if cap else finish) as run:
        if cap:
            assert run.result['result']['goal']['complete']
            assert run.after['understanding']['events'][1]['relations'][2]['target'] == '工程师'
            return
        assert run.result['result']['pending_relations'] == [[1, 0, 2]]
        assert len(run.after['understanding']['events'][1]['relations']) == 2


def test_paged_matches_cannot_exclude():
    basis = inputs()
    basis.raw_text = '访客' * 21
    key = (0, 42, '访客', '必要字面出现')
    evidence = Evidence(basis, questions=lambda: [(key, '访客', '排除候选')])
    page = evidence.query('访客')
    assert page['status'] == '仍有剩余' and page['gains'] == []
    assert evidence.query('访客', offset=page['next_offset'])['gains'] == []


def test_restore_requires_authorized_source():
    from app.services.directing.errors import DirectingOutputError

    basis = inputs()
    result = Evidence(basis).query('工程师', offset=40)
    basis.authorized = [[0, 22]]
    evidence = Evidence(basis)
    with pytest.raises(DirectingOutputError, match='重新查证'):
        evidence.restore(result)
    assert evidence.query(reference=result['matches'][0]['reference'])['status'] == '引用无效'


def test_delivery_rejects_position_only_and_stale_history():
    import json
    from app.services.chapters.source_evidence import delivery_plan
    from app.services.directing.errors import DirectingOutputError

    evidence = Evidence(inputs(True))
    result = evidence.query("工程师")
    record = evidence.obtained(result, "agent")
    previous = dict(role="tool", content=json.dumps(result))
    del result["matches"][1]["excerpt"]
    history = [previous, dict(role="assistant", content=previous["content"]),
               dict(role="tool", content=json.dumps(result))]
    with pytest.raises(DirectingOutputError, match="必要出处"):
        delivery_plan(history, [record])
    assert record["received"] is None
