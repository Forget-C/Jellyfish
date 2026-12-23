"""在原文身份绑定和事件采用边界验证依赖。"""
from app.services.chapters.dependencies import review_dependencies
from .handover import inputs
from .test_story_retention import transfer


def test_ownership_change_is_atomic():
    body = transfer()
    event = body['classifications'][1]['events'][0]
    event['relations'][0]['status'] = '结束'
    event['relations'].append(dict(subject='absent', target='item', kind='owns', status='成立'))
    basis = inputs(True)
    basis.identities[0]['aliases'] = [dict(start=11, end=14, excerpt='工程师')]
    review = review_dependencies(basis, body)
    assert [r.kind for r in review.ready[1].relations] == ['holds', 'holds']
    assert {i.position[2] for i in review.relation_issues} == {0, 3}


def test_unbound_owner_only_pauses_transfer():
    body = transfer()
    event = body['classifications'][1]['events'][0]
    event['relations'][0]['status'] = '结束'
    event['relations'].append(dict(subject='lin', target='item', kind='owns', status='成立'))
    review = review_dependencies(inputs(True), body)
    assert [r.kind for r in review.ready[1].relations] == ['holds', 'holds']
    assert {i.position[2] for i in review.relation_issues} == {0, 3}
    assert [p.ref for p in review.ready[1].participants] == ['lin', 'jiu', 'item']


def test_duplicate_and_alias_conflict():
    basis = inputs(True)
    basis.identities[0]['aliases'] = [dict(start=11, end=14, excerpt='工程师')]
    body = transfer()
    event = body['classifications'][1]['events'][0]
    event['relations'].append(event['relations'][0].copy())
    review = review_dependencies(basis, body)
    assert [r.kind for r in review.ready[1].relations] == ['owns', 'holds', 'holds']
    event['participants'].append(dict(event['participants'][-1], ref='other'))
    event['relations'][-1].update(subject='other', status='否定')
    review = review_dependencies(basis, body)
    assert [r.kind for r in review.ready[1].relations] == ['holds', 'holds']
    assert {i.position[2] for i in review.relation_issues} == {0, 3}


def test_unreviewed_belief_cannot_confirm_ownership():
    body = transfer()
    event = body['classifications'][1]['events'][0]
    event['participants'].pop()
    event['relations'][0]['subject'] = 'lin'
    review = review_dependencies(inputs(True), body)
    assert [r.kind for r in review.ready[1].relations] == ['holds', 'holds']
    assert review.relation_issues[0].reasons == {'ownership': '相关认知待复核'}
