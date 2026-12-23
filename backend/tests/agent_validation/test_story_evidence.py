"""T14、T15、T20 使用预先核对的语义关系，不推测引文的含义。"""

from app.services.story_facts.coverage import Selection, check_coverage
from app.services.story_facts.evidence import EvidenceGroup, review_evidence


def test_location_alone_cannot_establish_ownership():
    quote = '他递出眼镜。'
    item = Selection('一', quote)
    located = check_coverage(quote, {'一': (0, len(quote))}, [item], {'递交': [item]})
    handoff = EvidenceGroup('递交', '现场', '原文', '直接', {'递交'})
    clue = EvidenceGroup('所有权', '现场', '原文', '弱线索', {'递交'})
    groups = [handoff, clue]
    result = review_evidence('所有权', '现场', groups, located.locations)
    assert result.clues == [clue]
    assert not result.support
    assert review_evidence('递交', '现场', groups, located.locations).support == {
        frozenset({'递交'}): [handoff]}


def test_joint_reading_and_independent_support_after_withdrawal():
    joint = EvidenceGroup('曾任职', '工厂', '原文', '间接', {'一章工牌', '二章指代'})
    copies = [EvidenceGroup('曾任职', '工厂', source, '直接', {'三章名册'})
              for source in ('原文', '共享标注', '大纲', '模型重复', '项目回传')]
    date = EvidenceGroup('三月离职', '工厂', '陈述', '间接', {'一章日期'})
    groups = [joint, *copies, date]
    before = {'一章工牌', '二章指代', '三章名册', '一章日期'}
    assert len(review_evidence('曾任职', '工厂', groups, before).support) == 2
    assert review_evidence('三月离职', '工厂', groups, before).support
    after = before - {'二章指代', '一章日期'}
    result = review_evidence('曾任职', '工厂', groups, after)
    assert result.support == {frozenset({'三章名册'}): copies}
    assert result.incomplete == [(joint, {'二章指代'})]
    assert not review_evidence('三月离职', '工厂', groups, after).support


def test_correction_does_not_rewrite_statement_or_belief():
    claim = '林渡拥有眼镜'
    supports = [EvidenceGroup(claim, '客观', '有效解释', '间接', {key})
                for key in ('解释一', '解释二')]
    correction = EvidenceGroup(claim, '客观', '人工纠正', '直接', {'更正'}, refutes=True)
    reported = EvidenceGroup(claim, '陈述', '陈述', '直接', {'台词'})
    believed = EvidenceGroup(claim, '当时认知', '原文', '直接', {'独白'})
    groups = [*supports, correction, reported, believed]
    available = {'解释一', '解释二', '更正', '台词', '独白'}
    result = review_evidence(claim, '客观', groups, available)
    assert len(result.support) == 2
    assert result.counter == {frozenset({'更正'}): [correction]}
    for group in (reported, believed):
        view = review_evidence(claim, group.scope, groups, available)
        assert not view.counter
        assert view.support == {frozenset(group.origins): [group]}
    absent = review_evidence(claim, '客观', [], available)
    assert not absent.support and not absent.counter and not absent.incomplete
    unavailable = review_evidence(claim, '客观', [correction], set())
    assert unavailable.incomplete == [(correction, {'更正'})]
    assert not unavailable.counter


def test_recognition_preserves_inference_and_setting_is_local():
    inference = EvidenceGroup('工程师身份', '本章', '原文', '间接', {'工牌'})
    approval = EvidenceGroup('工程师身份', '本章', '人工认可', '直接', {'确认'})
    setting = EvidenceGroup('眼镜所有权', '续篇', '人工设定', '直接', {'设定'})
    groups = [inference, approval, setting]
    available = {'工牌', '确认', '设定'}
    result = review_evidence('工程师身份', '本章', groups, available)
    assert result.recognitions == [approval]
    assert result.support == {frozenset({'工牌'}): [inference]}
    assert inference.strength == '间接'
    local = review_evidence('眼镜所有权', '本章', groups, available)
    assert not local.support and not local.recognitions
    assert review_evidence('眼镜所有权', '续篇', groups, available).support == {
        frozenset({'设定'}): [setting]}


def test_unspecified_strength_cannot_become_proof():
    import pytest

    with pytest.raises(ValueError, match='力度'):
        EvidenceGroup('离职', '工厂', '原文', '未知', {'名册'})
