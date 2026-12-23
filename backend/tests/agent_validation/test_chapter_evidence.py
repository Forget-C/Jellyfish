"""按独立标注核对身份判断的证据链。"""

from app.services.story_facts.citations import check_citations
from app.services.story_facts.coverage import Selection
from app.services.story_facts.evidence import EvidenceGroup, EvidenceLink, review_chapter_evidence
from app.services.story_facts.source_units import source_units


def test_repeated_reports_and_joint_reading_after_losing_one_quote():
    source = '白衣人进门。\n他摘下面具。\n白衣人是林渡。'
    start, action, end = source_units(source)
    citations = check_citations(source, {
        '出场': [Selection(start, '白衣人')],
        '动作': [Selection(action, '摘下面具')],
        '辨认': [Selection(end, '白衣人是林渡')],
        '重读': [Selection(end, '白衣人是林渡')],
    })
    joint = EvidenceGroup('是林渡', '现场', '原文', '间接', {'出场', '动作'})
    reports = [EvidenceGroup('是林渡', '现场', key, '直接', {key})
               for key in ('辨认', '重读', '摘要', '转述', '模型回答', '项目回传')]
    links = {key: EvidenceLink() for key in citations.parts}
    for key, parent in zip(('摘要', '转述', '模型回答', '项目回传'), ('辨认', '摘要', '转述', '模型回答')):
        links[key] = EvidenceLink(parent)
    groups = [joint, *reports]
    result = review_chapter_evidence('是林渡', '现场', groups, citations, links)
    assert len(result.support) == 2
    del links['动作']
    after = review_chapter_evidence('是林渡', '现场', groups, citations, links)
    assert after.support == {frozenset({'辨认'}): reports}
    assert after.incomplete == [(joint, {'动作'})]


def test_cycle_wrong_target_and_pending_language_have_distinct_breakpoints():
    source = '他是林渡。'
    unit, = source_units(source)
    citations = check_citations(source, {'原句': [Selection(unit, '他是林渡')]})
    links = {
        '原句': EvidenceLink(),
        '甲': EvidenceLink('乙'), '乙': EvidenceLink('甲'),
        '误指': EvidenceLink('原句', target='周', expected='林'),
        '含义': EvidenceLink('原句', pending=True),
        '后文': EvidenceLink('含义'),
        '断链': EvidenceLink('已删'),
    }
    groups = [EvidenceGroup('是林渡', '现在', '注解', '间接', {key})
              for key in ('甲', '误指', '后文', '断链')]
    result = review_chapter_evidence('是林渡', '现在', groups, citations, links)
    assert not result.support and not result.counter
    assert result.breaks == {'甲': ('甲', 'cycle'), '误指': ('误指', 'wrong_target'),
                             '后文': ('含义', 'pending'), '断链': ('已删', 'missing')}
    assert result.verified == {'原句': [(0, 4)]}


def test_counter_is_local_to_period_condition_and_claim():
    from app.services.story_facts.evidence import EvidenceScope

    source = '昨日在镜中，那不是林渡。'
    unit, = source_units(source)
    citations = check_citations(source, {'否定': [Selection(unit, '那不是林渡')],
                                         '限定': [Selection(unit, '昨日在镜中')]})
    scope = EvidenceScope('现场', '昨日', '镜中')
    counter = EvidenceGroup('是林渡', scope, '原文', '直接', {'限定', '否定'}, refutes=True)
    links = {key: EvidenceLink() for key in citations.parts}

    def check(claim, when):
        return review_chapter_evidence(claim, when, [counter], citations, links)

    assert check('是林渡', scope).counter == {frozenset({'限定', '否定'}): [counter]}
    assert not check('是周', scope).counter
    assert not check('是林渡', EvidenceScope('现场', '今日', '镜中')).counter
    assert not check('是林渡', EvidenceScope('现场', '昨日', '镜外')).counter
    del links['限定']
    assert not check('是林渡', scope).counter
    assert not check('是林渡', '现场').counter


def test_relay_cannot_upgrade_a_weak_identification():
    source = '他们都穿制服。'
    unit, = source_units(source)
    citations = check_citations(source, {'制服': [Selection(unit, '制服')]})
    links = {'制服': EvidenceLink(strength='弱线索'), '回传': EvidenceLink('制服')}
    report = EvidenceGroup('同一个人', '现场', '回传', '直接', {'回传'})
    result = review_chapter_evidence('同一个人', '现场', [report], citations, links)
    assert not result.support
    assert [clue.strength for clue in result.clues] == ['弱线索']
    assert report.strength == '直接'


def test_unknown_link_strength_is_rejected():
    import pytest

    with pytest.raises(ValueError, match='力度'):
        EvidenceLink(strength='未知')


def test_unreadable_origin_is_distinct_from_absence_and_query_failure():
    source = '他递出眼镜。\n眼镜另有主人。'
    _, end = source_units(source)
    citations = check_citations(source, {'归属': [Selection(end, '眼镜另有主人')]}, readable=[(0, 6)])
    links = {'归属': EvidenceLink(), '转述': EvidenceLink('归属'),
             '名册': EvidenceLink(unavailable='query_failed'), '时间': EvidenceLink(unavailable='unspecified')}
    groups = [EvidenceGroup('是物主', '现场', '原文', '直接', {key}) for key in ('转述', '名册', '时间')]
    result = review_chapter_evidence('是物主', '现场', groups, citations, links)
    assert not result.support and not result.counter and not result.verified
    assert result.breaks == {'转述': ('归属', 'not_readable'), '名册': ('名册', 'query_failed'),
                             '时间': ('时间', 'unspecified')}
