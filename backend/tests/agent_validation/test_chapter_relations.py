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
