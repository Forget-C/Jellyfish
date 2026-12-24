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


def test_joint_origins_regrouped_in_reports_do_not_add_support():
    source = '眼镜归工号七所有。\n林渡递出眼镜。\n工程师的工号是七。\n产权证载明工程师拥有眼镜。\n更正函称产权属于工厂。'
    title, _, identity, deed, correction = source_units(source)
    first = Selection(title, '眼镜归工号七所有')
    last = Selection(identity, '工程师的工号是七')
    citations = check_citations(source, {
        '登记': [first], '身份': [last], '复读': [last, first],
        '证件': [Selection(deed, '工程师拥有眼镜')],
        '更正': [Selection(correction, '产权属于工厂')],
    })
    links = {key: EvidenceLink() for key in citations.parts}
    links.update(摘要=EvidenceLink('复读'), 转述=EvidenceLink('摘要'), 回传=EvidenceLink('转述'),
                 循环=EvidenceLink('循环'))
    claim = '工程师是物主'
    joint = EvidenceGroup(claim, '现在', '原文', '间接', {'登记', '身份'})
    reports = [EvidenceGroup(claim, '现在', key, '间接', {key}) for key in ('复读', '摘要', '转述', '回传')]
    direct = EvidenceGroup(claim, '现在', '原文', '直接', {'证件'})
    counter = EvidenceGroup(claim, '现在', '原文', '直接', {'更正'}, refutes=True)
    cycle = EvidenceGroup(claim, '现在', '回传', '直接', {'循环'})
    groups = [joint, *reports, direct, counter, cycle]
    review = review_chapter_evidence(claim, '现在', groups, citations, links)
    assert review.support == {frozenset({'登记', '身份'}): [joint, *reports], frozenset({'证件'}): [direct]}
    assert review.counter == {frozenset({'更正'}): [counter]}
    assert review.breaks == {'循环': ('循环', 'cycle')}


def test_location_target_and_semantic_strength_remain_distinct_in_partial_read():
    source = '他代管。他代管。隐藏内容。林渡递交。'
    unit, = source_units(source)
    citations = check_citations(source, {
        '同句': [Selection(unit, '他代管。')],
        '首句': [Selection(unit, '他代管。', offset=0)],
        '次句': [Selection(unit, '他代管。', offset=4)],
        '跨界': [Selection(unit, '代管。林渡')],
        '末句': [Selection(unit, '林渡递交。')],
    }, readable=[(0, 8), (13, 18)])
    links = {'同句': EvidenceLink(), '跨界': EvidenceLink(),
             '首句': EvidenceLink(target='林渡', expected='工程师'),
             '次句': EvidenceLink(target='工程师', expected='工程师', strength='弱线索'),
             '末句': EvidenceLink(pending=True)}
    groups = [EvidenceGroup('工程师是物主', '现在', '原文', '直接', {key}) for key in links]
    review = review_chapter_evidence('工程师是物主', '现在', groups, citations, links)
    assert review.verified == {'首句': [(0, 4)], '次句': [(4, 8)], '末句': [(13, 18)]}
    assert review.breaks == {'同句': ('同句', 'ambiguous'), '跨界': ('跨界', 'not_readable'),
                             '首句': ('首句', 'wrong_target'), '末句': ('末句', 'pending')}
    assert not review.support
    assert [group.origins for group in review.clues] == [{'次句'}]
    assert '隐藏内容' not in repr(review)


def test_unavailable_links_cannot_expose_restricted_locations_or_report_text():
    source = '户籍登记。'
    unit, = source_units(source)
    citations = check_citations(source, {'资料': [Selection(unit, '户籍登记')],
                                         '未找到': [Selection(unit, '产权登记')]})
    links = {'资料': EvidenceLink(unavailable='not_readable'), '摘要': EvidenceLink('资料'),
             '原件': EvidenceLink(unavailable='invalidated'), '重查': EvidenceLink(unavailable='query_failed'),
             '未找到': EvidenceLink()}
    groups = [EvidenceGroup('物主', '现在', '受限转述内容' if key == '摘要' else '档案', '直接', {key})
              for key in ('摘要', '原件', '重查', '未找到')]
    review = review_chapter_evidence('物主', '现在', groups, citations, links)
    assert review.breaks == {'摘要': ('资料', 'not_readable'), '原件': ('原件', 'invalidated'),
                             '重查': ('重查', 'query_failed'), '未找到': ('未找到', 'quote_mismatch')}
    assert not review.verified and not review.support
    assert '受限转述内容' not in repr(review)


def test_only_unread_material_in_complete_support_or_counter_is_a_semantic_gain():
    source = '林渡转交。\n工程师拥有。\n他戴眼镜。'
    old, new, weak = source_units(source)
    citations = check_citations(source, {'交接': [Selection(old, '转交')],
                                         '物主': [Selection(new, '工程师拥有')],
                                         '线索': [Selection(weak, '戴眼镜')]})
    links = {key: EvidenceLink() for key in citations.parts}
    groups = [EvidenceGroup('物主交接', '现在', '原文', '间接', {'交接', '物主'}),
              EvidenceGroup('物主交接', '现在', '原文', '弱线索', {'线索'})]
    review = review_chapter_evidence('物主交接', '现在', groups, citations, links)
    assert review.new_evidence([(0, 5)]) == {(6, 11)}
    assert not review.new_evidence([(0, 12)])
    assert review.new_evidence([(0, 8), (10, 12)]) == {(8, 10)}
    import pytest

    with pytest.raises(ValueError, match='已读范围'):
        review.new_evidence([(8, 6)])
