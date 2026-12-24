"""V1 以原文窗口为阶段，身份和关系仍需独立核对。"""
from app.services.chapters.candidate_book import CandidateBook, Ownership

from .handover import candidate, inputs


def test_window_is_only_a_stage():
    owner = Ownership('p', 'chapter', 'c', 'task', inputs(True))
    book = CandidateBook(owner, window=(0, 8))
    first = book.submit(owner, 'one', dict(classifications=candidate()['classifications'][:1]))
    assert first.stage['verified_ranges'] == [[0, 8]]
    assert first.stage['complete']
    assert first.stage['target'] == [[0, 46]]
    assert first.stage['remaining'] == [[8, 46]]


def test_identity_is_required_even_after_structural_review():
    from .test_dependencies import scene

    basis, body = scene()
    owner = Ownership('p', 'chapter', 'c', 'task', basis)
    receipt = CandidateBook(owner).submit(owner, 'one', body)
    assert receipt.report.complete and not receipt.stage['complete']
    assert receipt.stage['dependencies'] == [{'index': 1, 'reasons': ['他：多候选']}]
    assert receipt.stage['verified_events'] == [0, 2]


def test_empty_search_must_cover_authorized_source():
    from app.services.chapters.source_evidence import Evidence

    evidence = Evidence(inputs())
    assert evidence.query('访客') == {'status': '范围内无匹配', 'matches': []}
    assert evidence.query('车间', offset=8) == {
        'status': '后续范围无匹配', 'matches': [], 'unchecked': [[0, 8]]}
    assert evidence.query('车间', offset=99) == {'status': '查询失败'}


def test_optional_blank_is_not_a_missing_required_participant():
    basis = inputs()
    basis.raw_text = '他没说姓名。'
    body = dict(classifications=[dict(excerpt=basis.raw_text, category='剧情正文', references=[
        dict(excerpt='他', role='说话者', targets=[], certainty='有意留白', reason='未揭示')])])
    owner = Ownership('p', 'chapter', 'c', 'task', basis)
    stage = CandidateBook(owner).submit(owner, 'one', body).stage
    assert stage['complete'] and stage['optional_questions'] == ['他[0,1)：有意留白']


def test_repaired_relation_has_verified_participants():
    owner = Ownership('p', 'chapter', 'c', 'task', inputs(True))
    owner.basis.identities[0]['aliases'] = [dict(start=11, end=14, excerpt='工程师')]
    body = candidate()
    role = body['classifications'][1]['events'][0]['participants'].pop()
    book = CandidateBook(owner)
    initial = book.submit(owner, 'one', body)
    assert initial.stage['pending_relations'] == [(1, 0, 2)]
    ref = next(key for key, path in initial.refs.items() if path == (1, 0, 'event'))
    repaired = book.edit(owner, 'two', ref, role, add='participants')
    assert repaired.stage['complete']
    assert repaired.stage['resolved_relations'] == [(1, 0, 2)]
    assert repaired.stage['verified_ranges'] == [[0, 8], [8, 22], [22, 34], [34, 46]]


def test_restored_coverage_preserves_review_and_only_reuses_verified_rows():
    owner = Ownership('p', 'chapter', 'c', 'task', inputs(True))
    owner.basis.identities[0]['aliases'] = [dict(start=11, end=14, excerpt='工程师')]
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    book = CandidateBook(owner, check_coverage=True)
    book.submit(owner, 'one', body)
    saved = book.snapshot(owner)
    resumed = CandidateBook(owner, issued=saved['issued'], check_coverage=True)
    resumed.restore(owner, saved['commands'])
    stage, = resumed.eligible(owner).stages
    assert stage['outcomes'] == {'reused': [[0, 8], [22, 34], [34, 46]], 'review': [[8, 22]]}
    assert not stage['complete']
