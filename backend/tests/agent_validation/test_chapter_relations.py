"""V1 使用实际章节关系契约和已核实的合成身份。"""
import pytest

from app.core.contracts.source_analysis import AnalysisInput, AnalysisResult
from app.services.chapters.independent_relations import read_relations


def chapter(text='林渡拥有铜表。'):
    people = [dict(id=key, name=name, excerpt=name, start=text.index(name),
                   end=text.index(name)+2, attributes=dict(kind=kind))
              for key, name, kind in [('p', '林渡', 'person'), ('w', '铜表', 'object')]]
    return AnalysisInput(raw_text=text, explanations=[], decisions=[], identities=people,
                         classifications=[dict(start=0, end=len(text), excerpt=text, category='剧情正文')],
                         authorized=[[0, len(text)]])


LINK = dict(code='owns', source='p', target='w', start=0, excerpt='林渡拥有铜表。',
            scope='开场', restriction='暂不揭示')


def test_relation_in_both_directions_without_event():
    reverse = dict(LINK, source='w', target='p', reverse=True)
    result = AnalysisResult(classifications=[], relations=read_relations(
        dict(relations=[LINK, reverse, LINK]), chapter()))
    assert not result.events
    link, = result.model_dump()['relations']
    assert (link['source'], link['target'], link['forward'], link['backward']) == ('p', 'w', '拥有', '归…所有')
    assert (link['start'], link['end'], link['excerpt']) == (0, 7, '林渡拥有铜表。')
    assert (link['scope'], link['restriction']) == ('开场', '暂不揭示')


@pytest.mark.parametrize('change', [dict(source='林渡'), dict(source='other'), dict(excerpt='林渡持有铜表。'),
                                    dict(source='w', target='p'), dict(start=1), dict(source='w')])
def test_reject_unlocated_or_wrong_endpoint(change):
    inputs = chapter('林渡拥有铜表。林渡。')
    inputs.identities.append(dict(inputs.identities[0], id='other', start=7, end=9))
    with pytest.raises(ValueError):
        read_relations(dict(relations=[dict(LINK, **change)]), inputs)


def test_revised_source_invalidates_only_affected_relation():
    from app.services.chapters.revision import relocate
    text = '林渡拥有铜表。'
    relations = read_relations(dict(relations=[LINK]), chapter())
    reading = dict(relations=relations)
    assert relocate(reading, text, '林渡借来铜表。')['relations'][0]['needs_review']
    assert not relocate(reading, text, text+'入夜。')['relations'][0].get('needs_review')


def test_transfer_alone_must_not_confirm_ownership():
    text = '林渡递出铜表。'
    link, = read_relations(dict(relations=[dict(LINK, excerpt=text)]), chapter(text))
    assert link['pending_review'] is True


def test_t12_employment_uses_shared_catalog():
    inputs = chapter('林渡任职铜表厂。')
    inputs.identities[1].update(name='铜表厂', excerpt='铜表厂', end=7, attributes=dict(kind='group'))
    link, = read_relations(dict(relations=[
        dict(LINK, code='employed', excerpt=inputs.raw_text, qualifiers=dict(position='厂长'))]), inputs)
    assert (link['forward'], link['backward']) == ('任职于', '聘用')


def test_reference_without_support_cannot_replace_an_identity_anchor():
    inputs = chapter('林渡进门。他拥有铜表。')
    claim = dict(LINK, start=5, excerpt='他拥有铜表。')
    inputs.prior['references'] = [dict(start=5, end=6, excerpt='他', certainty='已确定', targets=['p'])]
    with pytest.raises(ValueError):
        read_relations(dict(relations=[claim]), inputs)
    inputs.prior['references'][0]['evidence'] = [dict(start=0, end=2, excerpt='林渡')]
    assert read_relations(dict(relations=[claim]), inputs)[0]['source'] == 'p'


@pytest.mark.parametrize('change', ['失效身份', '撤回分类'])
def test_summary_cannot_rebind_lost_source_to_same_name(change):
    from app.services.chapters.source_lookup import summarize
    inputs = chapter()
    data = dict(relations=read_relations(dict(relations=[LINK]), inputs),
                identity_reading=dict(identities=inputs.identities), classifications=inputs.classifications)
    if change == '失效身份':
        inputs.identities[0]['id'] = 'different'
    else:
        inputs.classifications[0]['category'] = '文档信息'
    assert summarize(data, inputs.raw_text)['relations'][0]['needs_review']


def test_reverse_wording_has_same_canonical_direction():
    text = '铜表归林渡所有。'
    reverse = dict(LINK, excerpt=text, source='w', target='p', reverse=True)
    link, = read_relations(dict(relations=[reverse]), chapter(text))
    assert (link['source'], link['target'], link['excerpt']) == ('p', 'w', text)


def family(text, kind='person'):
    inputs = chapter(text)
    inputs.identities[1]['attributes'] = {} if kind is None else dict(kind=kind)
    return inputs


def test_address_cannot_promote_to_kinship():
    inputs = family('铜表称林渡为林叔。')
    claim = dict(LINK, code='unspecified_kin', excerpt=inputs.raw_text, basis='address')
    link, = read_relations(dict(relations=[claim]), inputs)
    assert link['pending_review']
    assert link['basis'] == 'address'


@pytest.mark.parametrize('kind,reason', [(None, 'kind_pending'), ('other', 'review'), ('object', 'review'),
                                         ('place', 'review'), ('group', 'review'), ('creature', None), ('person', None)])
def test_unusual_mentor_retains_source_for_review(kind, reason):
    inputs = family('有意识的铜表收林渡为徒。', kind)
    claim = dict(LINK, code='mentor', excerpt=inputs.raw_text, reverse=True, basis='story')
    link, = read_relations(dict(relations=[claim]), inputs)
    assert link.get('review_reason') == reason
    assert bool(link.get('pending_review')) == bool(reason)
    assert (link['source'], link['backward'], link['excerpt']) == ('w', '师从', inputs.raw_text)


def test_kinship_precision_needs_support_and_survives_coarse_restatement():
    inputs = family('林渡是铜表的养父。')
    parent = dict(LINK, code='parent', excerpt=inputs.raw_text, basis='story', qualifiers={'term': '养父'})
    kin = dict(LINK, code='unspecified_kin', excerpt=inputs.raw_text, basis='story')
    detailed, = read_relations(dict(relations=[parent, kin]), inputs)
    assert detailed['qualifiers'] == {'term': '养父'}
    assert not detailed.get('pending_review')
    generic, = read_relations(dict(relations=[kin]), inputs)
    assert not generic.get('pending_review')
    for unsupported in [dict(parent, qualifiers={'term': '生父'}), dict(parent, basis=None)]:
        row, = read_relations(dict(relations=[unsupported]), inputs)
        assert row['pending_review']


def test_partner_and_mentor_canonicalization_and_reversed_claim_review():
    inputs = family('林渡指导铜表，两人也是合伙人。')
    mentor = dict(LINK, code='mentor', excerpt=inputs.raw_text, basis='story')
    partner = dict(mentor, code='partner')
    inverse = dict(mentor, target='p', source='w')
    rows = read_relations(dict(relations=[mentor, dict(inverse, reverse=True), partner,
                                          dict(partner, target='p', source='w')]), inputs)
    assert [row['code'] for row in rows] == ['mentor', 'partner']
    inputs.prior['relations'] = rows
    swapped, = read_relations(dict(relations=[inverse]), inputs)
    assert swapped['review_reason'] == 'direction'
    assert swapped['pending_review']


def test_changed_type_requires_rechecking_a_previously_ordinary_pair():
    from app.services.chapters.source_lookup import summarize
    inputs = family('林渡指导铜表。')
    claim = dict(LINK, code='mentor', excerpt=inputs.raw_text)
    data = dict(relations=read_relations(dict(relations=[claim]), inputs),
                identity_reading=dict(identities=inputs.identities), classifications=inputs.classifications)
    inputs.identities[1]['attributes']['kind'] = 'object'
    assert summarize(data, inputs.raw_text)['relations'][0]['needs_review']


def test_shared_neighbor_and_repeated_evidence_do_not_create_another_edge():
    inputs = family('林渡与铜表是亲属，江涛也是铜表的亲属。')
    start = inputs.raw_text.index('江涛')
    inputs.identities.append(dict(inputs.identities[0], id='j', name='江涛', excerpt='江涛',
                                  start=start, end=start + 2))
    kin = dict(LINK, code='unspecified_kin', excerpt=inputs.raw_text, basis='story')
    rows = read_relations(dict(relations=[kin, dict(kin, source='j'), kin]), inputs)
    assert [(row['source'], row['target']) for row in rows] == [('p', 'w'), ('j', 'w')]
    assert all(not row.get('pending_review') for row in rows)


def test_uncertain_affiliation_cannot_confirm_ownership():
    inputs = chapter('铜表所属与林渡有关。')
    row, = read_relations(dict(relations=[dict(LINK, excerpt=inputs.raw_text, basis='uncertain')]), inputs)
    assert row['pending_review']


def test_t11_employment_dates_come_from_the_quoted_period():
    inputs = chapter('林渡2024年1月1日入职铜表厂，2024年2月1日离职。')
    inputs.identities[1]['attributes']['kind'] = 'group'
    claim = dict(LINK, code='employed', excerpt=inputs.raw_text,
                 period=dict(change='started', when='2024年1月1日', until='2024年2月1日'))
    link, = read_relations(dict(relations=[claim]), inputs)
    assert link['period'] == claim['period']
    assert (link['on_date'], link['until_date']) == ('2024-01-01', '2024-02-01')
    for when, until in [('2024年1月1日', '2024年3月1日'), ('2024年2月1日', '2024年1月1日')]:
        with pytest.raises(ValueError):
            read_relations(dict(relations=[dict(claim, period=dict(change='started', when=when, until=until))]), inputs)


def test_t21_missing_time_reference_keeps_original_words_without_assuming_duration():
    inputs = chapter('林渡三天后入职铜表厂，2024年2月1日离职。')
    inputs.identities[1]['attributes']['kind'] = 'group'
    claim = dict(LINK, code='employed', excerpt=inputs.raw_text,
                 period=dict(change='started', when='三天后', until='2024年2月1日'))
    link, = read_relations(dict(relations=[claim]), inputs)
    assert link['period'] == claim['period']
    assert link['on_date'] is None
    assert link['until_date'] == '2024-02-01'


def test_two_events_support_one_relation_in_either_direction():
    text = '林渡拥有铜表并展示。'
    events = [dict(start=0, excerpt=text, action=action, participants=[
        dict(identity_id='p', start=0, excerpt='林渡'), dict(identity_id='w', start=4, excerpt='铜表')])
        for action in ['展示', '拥有']]
    refs = [dict(start=0, excerpt=e['excerpt'], action=e['action'], source_start=0, target_start=4)
            for e in events]
    reverse = dict(LINK, excerpt=text, reverse=True, source='w', target='p',
                   event_links=[dict(ref, source_start=4, target_start=0) for ref in reversed(refs)])
    link, = read_relations(dict(relations=[dict(LINK, excerpt=text, event_links=refs), reverse]), chapter(text), events=events)
    assert link['event_links'] == refs
    assert link['pending_review']


@pytest.mark.parametrize('side,offset', [('source', 7), ('target', 9), ('target', 11)])
def test_relation_endpoint_must_belong_to_this_event(side, offset):
    inputs = chapter('林渡拥有铜表。林渡铜表。')
    event = dict(start=0, excerpt=LINK['excerpt'], action='拥有')
    ref = dict(event, source_start=0, target_start=4)
    ref[side + '_start'] = offset
    event.update(participants=[dict(identity_id='p', start=0), dict(identity_id='w', start=4)])
    other = dict(start=7, excerpt='林渡铜表。', action='持有',
                 participants=[dict(identity_id='p', start=7), dict(identity_id='other', start=9)])
    with pytest.raises(ValueError, match=side):
        read_relations(dict(relations=[dict(LINK, event_links=[ref])]), inputs, events=[event, other])


def test_moving_event_moves_both_relation_ends():
    from app.services.chapters.revision import relocate
    ref = dict(start=0, excerpt=LINK['excerpt'], action='拥有', source_start=0, target_start=4)
    row = dict(LINK, end=7, event_links=[ref])
    moved = relocate(dict(relations=[row]), LINK['excerpt'], '次日。' + LINK['excerpt'])
    assert moved['relations'][0]['event_links'] == [dict(ref, start=3, source_start=3, target_start=7)]


@pytest.mark.parametrize('side', ['source', 'target'])
def test_same_name_in_same_event_does_not_replace_an_endpoint(side):
    text = '林渡拥有铜表，林渡递出铜表。'
    inputs = chapter(text)
    inputs.identities.extend([dict(inputs.identities[0], id='q', start=7, end=9),
                              dict(inputs.identities[1], id='v', start=11, end=13)])
    event = dict(start=0, excerpt=text, action='递出')
    ref = dict(event, source_start=0, target_start=4)
    ref[side + '_start'] = 7 if side == 'source' else 11
    event['participants'] = [dict(identity_id=p['id'], start=p['start']) for p in inputs.identities]
    with pytest.raises(ValueError, match=side):
        read_relations(dict(relations=[dict(LINK, excerpt=text, event_links=[ref])]), inputs, events=[event])


def test_missing_identity_reports_the_affected_event_endpoint():
    ref = dict(start=0, excerpt=LINK['excerpt'], action='拥有', source_start=0, target_start=4)
    with pytest.raises(ValueError, match='target'):
        read_relations(dict(relations=[dict(LINK, target='gone', event_links=[ref])]), chapter())


def test_ownership_share_requires_quoted_detail():
    with pytest.raises(ValueError, match='份额'):
        read_relations(dict(relations=[dict(LINK, qualifiers=dict(share='一半'))]), chapter())


@pytest.mark.parametrize('share,day,scope,conflict', [
    ('四成', 2, '现实', False), ('100%', 2, '现实', True),
    ('100%', 3, '现实', False), ('100%', 1, '梦境', False),
])
def test_only_exclusive_overlapping_ownership_conflicts(share, day, scope, conflict):
    text = f'林渡从2024年1月1日至2024年1月3日拥有铜表{share}，阿旧于2024年1月{day}日也拥有它。'
    inputs = chapter(text)
    start = text.index('阿旧')
    inputs.identities.append(dict(inputs.identities[0], id='j', name='阿旧', excerpt='阿旧',
                                  start=start, end=start+2))
    first = dict(LINK, excerpt=text, scope='现实', qualifiers=dict(share=share),
                 period=dict(change='started', when='2024年1月1日', until='2024年1月3日'))
    second = dict(LINK, excerpt=text, source='j', scope=scope,
                  period=dict(change='started', when=f'2024年1月{day}日'))
    a, b = read_relations(dict(relations=[first, second]), inputs)
    assert a['qualifiers'] == {'share': share} and not b['qualifiers']
    assert [r.get('review_reason') for r in (a, b)] == ['exclusive' if conflict else None] * 2


def test_delegation_does_not_establish_either_partys_title():
    inputs = chapter('工程师委托林渡保管铜表。')
    inputs.identities.append(dict(inputs.identities[0], id='e', name='工程师', excerpt='工程师',
                                  start=0, end=3))
    claim = dict(LINK, excerpt=inputs.raw_text)
    custody = dict(claim, code='keeps')
    kept, = read_relations(dict(relations=[custody]), inputs)
    assert kept['code'] == 'keeps' and not kept.get('pending_review')
    for source in ('e', 'p'):
        first, second = read_relations(dict(relations=[custody, dict(claim, source=source)]), inputs)
        assert first == kept and second['pending_review']


def test_group_title_is_independent_of_management_and_control():
    inputs = chapter('甲厂拥有仓库，林渡管理仓库，江涛控制铜表。')
    for name, kind in [('甲厂', 'group'), ('仓库', 'place'), ('江涛', 'person')]:
        start = inputs.raw_text.index(name)
        inputs.identities.append(dict(id=name, name=name, excerpt=name, start=start, end=start+2,
                                      attributes=dict(kind=kind)))
    claims = [dict(LINK, excerpt=inputs.raw_text, code=code, source=source, target=target)
              for code, source, target in [('owns', '甲厂', '仓库'), ('manages', 'p', '仓库'),
                                           ('controls', '江涛', 'w')]]
    rows = read_relations(dict(relations=claims), inputs)
    assert [(row['forward'], row['source']) for row in rows] == [('拥有', '甲厂'), ('管理', 'p'), ('控制', '江涛')]


def test_background_setting_can_support_relation_unless_fact_use_explicitly_excluded():
    inputs = chapter()
    inputs.classifications[0]['category'] = '背景设定'
    detail = dict(start=2, end=4, excerpt='拥有', category='背景设定', exclude=['分镜设计'])
    inputs.classifications.append(detail)
    assert read_relations(dict(relations=[LINK]), inputs)[0]['code'] == 'owns'
    detail['exclude'].append('剧情事实')
    with pytest.raises(ValueError, match='关系的原文及分类'):
        read_relations(dict(relations=[LINK]), inputs)


@pytest.mark.parametrize('code,kind,qualifiers', [
    ('employed', 'group', {'position': '厂长'}),
    ('located', 'place', {'condition': '右侧'}),
])
def test_t12_detail_must_come_from_its_own_quote(code, kind, qualifiers):
    inputs = family('林渡在铜表左侧。', kind)
    claim = dict(LINK, code=code, excerpt=inputs.raw_text, qualifiers=qualifiers)
    row, = read_relations(dict(relations=[claim]), inputs)
    assert row['pending_review'] and row['review_reason'] == 'unsupported_detail'


def test_t12_screen_direction_never_changes_story_position():
    inputs = chapter('林渡在铜表左侧，画面右侧。')
    position = dict(LINK, code='located', excerpt=inputs.raw_text, qualifiers={'condition': '左侧'})
    frame = dict(position, basis='frame', qualifiers={'condition': '右侧'})
    unknown = dict(position, scope='待定')
    story, pending = read_relations(dict(relations=[position, frame, unknown]), inputs)
    assert story['qualifiers'] == {'condition': '左侧'}
    assert not story.get('pending_review')
    assert pending['pending_review']


@pytest.mark.parametrize('change', ['同日', '跨期', '相信', '他物', '另一层', '失效', '共有', '结束', '不同限制', '无参照', '无效日期'])
def test_mistaken_ownership_locates_conflicting_content(change):
    inputs = chapter('2024年1月1日阿旧误认林渡拥有铜表。')
    claim = dict(LINK, excerpt=inputs.raw_text, scope='现实', restriction='',
                 period=dict(change='observed', when='2024年1月1日'))
    event = dict(is_fact=True, story_time='2024年1月1日',
                 cognition=dict(when='2024年1月1日', start=13, end=19, excerpt='林渡拥有铜表', truth=False, stance='误认', scope='现实'),
                 participants=[dict(identity_id='p', role='认知中的物主', start=13, end=15),
                               dict(identity_id='w', role='认知中的物件', start=17, end=19)])
    if change == '跨期':
        event['cognition']['when'] = '2024年1月2日'
    elif change == '相信':
        event['cognition'].update(stance='相信', truth=None)
    elif change == '他物':
        event['participants'][1]['identity_id'] = 'w2'
    elif change == '另一层':
        event['cognition']['scope'] = '梦境'
    elif change == '失效':
        event['needs_review'] = True
    elif change == '共有':
        event['participants'][0]['identity_id'] = 'another'
    elif change == '结束':
        claim['period']['change'] = 'ended'
    elif change == '不同限制':
        event['restriction'] = '停电期间'
    elif change == '无参照':
        claim['period']['when'] = event['cognition']['when'] = '1日'
    elif change == '无效日期':
        event['cognition']['when'] = '2024年2月31日'
    row, = read_relations(dict(relations=[claim]), inputs, events=[event])
    if change != '同日':
        assert 'review_reason' not in row and 'conflicting_views' not in row
        return
    assert row['review_reason'] == 'mistaken_ownership'
    assert row['conflicting_views'] == [dict(start=13, end=19, excerpt='林渡拥有铜表')]


def test_joint_sources_are_required_only_for_their_own_group():
    from app.services.chapters.revision import relocate
    inputs = chapter('林渡拥有铜表。名册有效。')
    extra = dict(start=7, excerpt='名册有效。')
    joint = dict(LINK, joint_sources=[extra, extra, dict(start=0, excerpt=LINK['excerpt'])])
    rows = read_relations(dict(relations=[LINK, joint]), inputs)
    assert rows[1]['joint_sources'] == [extra]
    changed = relocate(dict(relations=rows), inputs.raw_text, '林渡拥有铜表。名册作废。')
    independent, incomplete = changed['relations']
    assert not independent.get('needs_review') and incomplete['needs_review']
    inputs.authorized = [[0, 7]]
    with pytest.raises(ValueError, match='合读出处'):
        read_relations(dict(relations=[joint]), inputs)
    with pytest.raises(ValueError, match='合读出处'):
        read_relations(dict(relations=[dict(LINK, joint_sources=[dict(extra, excerpt='原文没有')])]), chapter())


def test_t21_employment_end_requires_its_own_complete_source():
    start = '林渡2024年1月1日任铜表厂厂长。'
    end = '2024年2月1日离职。'
    inputs = chapter(start + end)
    inputs.identities[1]['attributes']['kind'] = 'group'
    claim = dict(LINK, code='employed', excerpt=start,
                 qualifiers=dict(position='厂长'), joint_sources=[dict(start=len(start), excerpt=end)],
                 period=dict(change='started', when='2024年1月1日', until='2024年2月1日'))
    link, = read_relations(dict(relations=[claim]), inputs)
    assert link['until_date'] == '2024-02-01'
    with pytest.raises(ValueError, match='时间出处'):
        read_relations(dict(relations=[dict(claim, joint_sources=None)]), inputs)


@pytest.mark.parametrize('mode', ['update', 'selection', 'handoff'])
def test_update_cannot_revalidate_a_group_across_the_selection(mode):
    from app.core.contracts.source_analysis import FactTarget
    inputs = chapter('林渡拥有铜表。登记已核实。')
    inputs.fact_target = FactTarget(mode=mode, span=dict(start=0, end=7))
    claim = dict(LINK, joint_sources=[dict(start=7, excerpt='登记已核实。')])
    with pytest.raises(ValueError, match='超出事实目标'):
        read_relations(dict(relations=[claim]), inputs)
    inputs.fact_target = FactTarget(mode=mode, span=dict(start=0, end=len(inputs.raw_text)))
    assert len(read_relations(dict(relations=[claim]), inputs)) == 1


@pytest.mark.parametrize('scope,restriction,when,conflict', [
    ('现实', '', '2024年1月2日', True),
    ('现实', '', '2024年1月3日', False),
    ('现实', '仅在排练期间', '2024年1月2日', False),
    ('梦境', '', '2024年1月2日', False),
    ('假设', '', '2024年1月2日', False),
])
def test_mentor_direction_only_competes_in_matching_period(scope, restriction, when, conflict):
    inputs = family('林渡从2024年1月1日到2024年1月3日指导铜表，2024年1月2日交换师徒身份。')
    first = dict(LINK, code='mentor', excerpt=inputs.raw_text, scope='现实', restriction='',
                 period=dict(change='started', when='2024年1月1日', until='2024年1月3日'))
    second = dict(first, source='w', target='p', scope=scope, restriction=restriction,
                  period=dict(change='started', when=when))
    rows = read_relations(dict(relations=[first, second]), inputs)
    assert [row.get('review_reason') for row in rows] == (['direction'] * 2 if conflict else [None, None])
