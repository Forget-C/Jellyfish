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
