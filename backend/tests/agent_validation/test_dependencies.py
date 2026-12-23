"""V1 只按本轮已经核实的出处和身份推进。"""
from app.core.contracts.source_analysis import AnalysisInput
from app.services.chapters.dependencies import review_dependencies

from .handover import passage


def scene():
    text = '林渡与阿旧在雨中。他拿走了自己的物品。钟响。'
    basis = AnalysisInput(raw_text=text, explanations=[], decisions=[], classifications=[],
                          identities=[dict(id=key, name=name, excerpt=name, start=start, end=start+2)
                                      for key, name, start in [('a', '林渡', 0), ('b', '阿旧', 3), ('c', '物品', 16)]])
    item = passage(text, '下雨')
    item['events'] += [passage(text, '拿走', participants=[dict(name='他', role='拿取者'),
                        dict(name='物品', role='物品')], relations=[
                            dict(subject='他', kind='持有', target='物品', status='成立'),
                            dict(subject='物品', kind='所属', target='他', status='成立')])['events'][0],
                       passage(text, '钟响')['events'][0]]
    item['references'] = [dict(excerpt='他', role='动作主体', targets=['a', 'b'], certainty='多候选',
                               reason='两人都在场', evidence=['林渡与阿旧'])]
    return basis, dict(classifications=[item])


def test_dependent_action():
    basis, body = scene()
    report = review_dependencies(basis, body)
    assert [e.action for e in report.ready.values()] == ['下雨', '钟响']
    assert report.blockers == {1: ['他：多候选']}
    ref, = report.references
    assert (ref['start'], ref['end'], ref['targets'], ref['evidence'][0]['excerpt']) == (9, 10, ['a', 'b'], '林渡与阿旧')


def test_identity_change_only_affects_dependent_event():
    basis, body = scene()
    ref = body['classifications'][0]['references'][0]
    ref.update(targets=['a'], certainty='已确定', evidence=['林渡'], reason='已核实')
    report = review_dependencies(basis, body)
    assert report.bindings == {1: {'他': 'a', '物品': 'c'}}
    assert [link.kind for link in report.ready[1].relations] == ['持有', '所属']
    basis.identities[0]['needs_review'] = True
    changed = review_dependencies(basis, body)
    assert changed.ready == {i: report.ready[i] for i in (0, 2)}
    assert changed.blockers == {1: ['他：身份待核对']}


def test_repeated_roles_require_exact_positions():
    from .test_references import sample
    item = sample()
    basis = AnalysisInput(raw_text=item['excerpt'], identities=[], explanations=[], classifications=[], decisions=[])
    item['events'] = [passage(item['excerpt'], action, participants=[dict(name='他', role='动作主体')])['events'][0]
                      for action in ('开门', '关门')]
    body = dict(classifications=[item])
    assert not review_dependencies(basis, body).ready
    result = review_dependencies(basis, body, positions={(0, '他'): 5, (1, '他'): 14})
    assert result.bindings == {0: {'他': 'auto-0-2'}, 1: {'他': 'auto-9-11'}}


def test_manual_reference_and_optional_gap():
    basis, body = scene()
    basis.identities[1]['references'] = [dict(start=9, end=10, excerpt='他', origin='人工决定')]
    original = basis.model_copy(deep=True)
    report = review_dependencies(basis, body, gaps={'道具历史': [], '时间依据': [2]})
    assert report.bindings[1]['他'] == 'b'
    assert report.blockers == {2: ['时间依据']}
    assert report.questions == ['道具历史']
    assert basis == original


def test_unlicensed_and_unlocated_inputs_fail_closed():
    import pytest
    basis, body = scene()
    basis.authorized = [[9, 19]]
    with pytest.raises(ValueError):
        review_dependencies(basis, body)
    basis.authorized = []
    body['classifications'][0]['events'][1]['participants'][0]['name'] = '路人'
    assert 1 in review_dependencies(basis, body).blockers


def test_anonymous_participant_and_open_questions():
    text = '一位过客敲门。他没说姓名。'
    basis = AnalysisInput(raw_text=text, identities=[], explanations=[], classifications=[], decisions=[])
    item = passage(text, '敲门', participants=[dict(name='一位过客', role='敲门者')])
    item['mentions'] = [dict(excerpt='一位过客', kind='描述', name='过客')]
    for certainty in ('未知', '有意留白'):
        item['references'] = [dict(excerpt='他', role='说话者', targets=[], certainty=certainty, reason='未揭示')]
        report = review_dependencies(basis, dict(classifications=[item]))
        assert report.bindings == {0: {'一位过客': 'auto-0-4'}}
        assert report.questions == [f'他[7,8)：{certainty}']


def test_out_of_scope_evidence_cannot_authorize_a_binding():
    import pytest
    basis, body = scene()
    basis.authorized = [[0, 8], [9, 22]]
    basis.raw_text = basis.raw_text.replace('。他', ' 他')
    item = body['classifications'][0]
    item['excerpt'] = basis.raw_text[9:]
    body['classifications'].insert(0, passage(basis.raw_text[:8], '下雨'))
    item['references'][0].update(targets=['a'], certainty='已确定', evidence=['雨中 他'])
    with pytest.raises(ValueError):
        review_dependencies(basis, body)


def test_conflicting_owners_of_same_anchor_are_not_merged():
    basis, body = scene()
    basis.identities.append(dict(basis.identities[2], id='other'))
    before = basis.model_copy(deep=True)
    report = review_dependencies(basis, body)
    assert '物品：身份缺失或同名冲突' in report.blockers[1]
    assert basis == before


def test_different_words_cannot_make_a_self_relation():
    basis, body = scene()
    body['classifications'][0]['references'][0].update(targets=['c'], certainty='已确定')
    report = review_dependencies(basis, body)
    assert not report.ready[1].relations
    assert [issue.reasons for issue in report.relation_issues] == [{'target': '同一身份'}] * 2
