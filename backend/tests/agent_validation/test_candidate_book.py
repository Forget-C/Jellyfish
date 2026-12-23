from dataclasses import replace

import pytest

from app.services.chapters.candidate_book import CandidateBook, Ownership
from .handover import candidate, inputs


def test_submission():
    owner = Ownership('p', 'chapter', 'c', 'task', inputs(True))
    book = CandidateBook(owner)
    first = book.submit(owner, 'one', candidate())
    assert first.report.complete
    assert len(first.report.verified.events) == 4
    assert book.submit(owner, 'one', candidate()) == first
    assert book.read(owner) == first
    with pytest.raises(ValueError, match='提交冲突'):
        book.submit(owner, 'one', {})


def test_local_edits():
    owner = Ownership('p', 'draft', 'd', 'task', inputs(True))
    book = CandidateBook(owner)
    first = book.submit(owner, 'one', candidate())
    refs = {v: k for k, v in first.refs.items()}
    role = refs[1, 0, 'participants', 3]
    link = refs[1, 0, 'relations', 2]
    event = refs[1, 0, 'event']
    removed = book.edit(owner, 'two', role)
    assert removed.changed == (role, link)
    assert removed.report.issues[0].reasons == {'target': '本事件缺少参与者'}
    assert [r.status for r in removed.report.verified.events[1].relations] == ['结束', '成立']
    assert removed.report.verified.events[2:] == first.report.verified.events[2:]
    restored = book.edit(owner, 'three', event, dict(name='工程师', role='所有者'), add='participants')
    assert restored.report == first.report
    assert book.edit(owner, 'two', role) == removed
    assert book.read(owner) == restored
    with pytest.raises(PermissionError):
        book.edit(owner, 'four', role)
    bad = book.edit(owner, 'five', link, dict(subject='眼镜', target='眼镜', kind='所属', status='成立'))
    assert bad.changed == (link,)
    assert bad.report.issues[0].reasons == {'subject': '自指', 'target': '自指'}
    with pytest.raises(ValueError, match='提交冲突'):
        book.edit(owner, 'five', link)


def test_permissions():
    basis = inputs(True)
    basis.authorized = [[0, 8], [22, len(basis.raw_text)]]
    owner = Ownership('p', 'chapter', 'c', 'task', basis)
    book = CandidateBook(owner, window=(0, 8))
    with pytest.raises(PermissionError, match='^候选不可用$'):
        book.submit(owner, 'outside', candidate())
    data = dict(classifications=candidate()['classifications'][:1])
    first = book.submit(owner, 'one', data)
    assert len(first.report.verified.events) == 1
    ref, = first.refs
    stale = basis.model_copy(update={'decisions': [{'manual': True}]})
    for other in [replace(owner, **changes) for changes in (
            dict(project='secret'), dict(task='secret'), dict(target='secret'),
            dict(kind='draft'), dict(basis=stale), dict(basis=inputs(True)))]:
        with pytest.raises(PermissionError, match='^候选不可用$'):
            book.read(other)
        with pytest.raises(PermissionError, match='^候选不可用$'):
            book.submit(other, 'one', data)
        with pytest.raises(PermissionError, match='^候选不可用$'):
            book.edit(other, 'edit', ref, {}, add='participants')
    for token, field in [('foreign', 'participants'), (ref, 'identities'), (ref, 'decisions')]:
        with pytest.raises(PermissionError):
            book.edit(owner, 'edit', token, {}, add=field)
    book.protect(owner, [ref])
    with pytest.raises(PermissionError):
        book.edit(owner, 'edit', ref, dict(role='所有者', name='工程师'), add='participants')
    assert book.read(owner) == first
    assert basis.decisions == []


def test_protected_relation():
    owner = Ownership('p', 'chapter', 'c', 'task', inputs(True))
    book = CandidateBook(owner)
    first = book.submit(owner, 'one', candidate())
    refs = {v: k for k, v in first.refs.items()}
    link = refs[1, 0, 'relations', 2]
    book.protect(owner, [link])
    for token in [link, refs[1, 0, 'participants', 3]]:
        with pytest.raises(PermissionError):
            book.edit(owner, 'withdraw', token)
    assert book.read(owner) == first


def test_normalized_endpoint():
    owner = Ownership('p', 'chapter', 'c', 'task', inputs(True))
    book = CandidateBook(owner)
    data = candidate()
    data['classifications'][1]['events'][0]['relations'][2]['target'] = ' 工程师 '
    refs = {v: k for k, v in book.submit(owner, 'start', data).refs.items()}
    removed = book.edit(owner, 'withdraw', refs[1, 0, 'participants', 3])
    assert not removed.report.complete
    assert refs[1, 0, 'relations', 2] in removed.changed


def test_manual_participant():
    basis = inputs(True)
    basis.identities[0].update(start=11, end=14)
    basis.identities[1]['source'] = 'manual'
    owner = Ownership('p', 'chapter', 'c', 'task', basis)
    book = CandidateBook(owner)
    book.submit(owner, 'one', candidate())
    assert book.resolved_participant(owner, '林渡') == dict(resolved='person-8', events=[1])
    assert book.resolved_participant(owner, '工程师') is None
    with pytest.raises(PermissionError):
        book.resolved_participant(replace(owner, target='other'), '林渡')
