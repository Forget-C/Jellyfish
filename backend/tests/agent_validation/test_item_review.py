"""V1 对照已有动作、关系与独立读证，核对不会写回专项结果。"""
from copy import deepcopy

from app.core.contracts.source_analysis import AnalysisInput
from app.services.chapters.independent_relations import read_relations
from app.services.chapters.ownership_evidence import Finding
from app.services.chapters.item_review import review_item


def chapter(text, *names):
    people = [dict(id=name, name=name, excerpt=name, start=text.index(name),
                   end=text.index(name)+len(name), attributes=dict(kind='object' if name == '眼镜' else 'person'))
              for name in (*names, '眼镜')]
    return AnalysisInput(raw_text=text, explanations=[], decisions=[], identities=people,
                         classifications=[dict(start=0, end=len(text), excerpt=text, category='剧情正文')],
                         authorized=[[0, len(text)]])


def claim(text, person, **details):
    return dict(code='owns', source=person, target='眼镜', scope='现实', start=0, excerpt=text, **details)


def test_link_to_owner_is_neither_presence_nor_knowledge():
    text = '林渡把工程师的眼镜递给阿旧。'
    inputs = chapter(text, '林渡', '工程师', '阿旧')
    event = dict(start=0, end=len(text), excerpt=text, action='递给', participants=[
        dict(identity_id=name, start=text.index(name), role=role)
        for name, role in [('林渡', '递交者'), ('工程师', '仅关联'), ('眼镜', '被递交物'), ('阿旧', '接收方')]])
    link = dict(start=0, excerpt=text, action='递给', target_start=7)
    giver, owner = [claim(text, name, event_links=[dict(link, source_start=text.index(name))])
                    for name in ('林渡', '工程师')]
    rows = read_relations(dict(relations=[giver, owner]), inputs, events=[event])
    evidence = [Finding(claim=giver, kind='转交', reason='只交代递出动作', counter=[]),
                Finding(claim=owner, kind='客观归属', reason='工程师的眼镜', counter=[])]
    before = deepcopy((rows, event))
    report = review_item(inputs, '眼镜', rows, [event], evidence)
    assert report[0]['insufficient_for'] == ['拥有', '知情']
    assert report[1]['insufficient_for'] == ['在场', '知情']
    assert report[1]['reason'] == '工程师的眼镜'
    assert report[1]['events'] == [(0, '仅关联')]
    assert (rows, event) == before


def test_entrusted_custody_cannot_prove_either_party_owns_the_item():
    text = '阿旧委托林渡保管眼镜。'
    inputs = chapter(text, '林渡', '阿旧')
    candidates = [claim(text, name) for name in ('林渡', '阿旧')]
    custody = dict(candidates[0], code='keeps', restriction='受托期间')
    rows = read_relations(dict(relations=[*candidates, custody]), inputs)
    evidence = [Finding(claim=row, kind='代管', reason='委托未说明物主', counter=[]) for row in candidates]
    report = review_item(inputs, '眼镜', rows, [], evidence)
    assert [report[i]['ownership'] for i in (0, 1)] == ['未证实', '未证实']
    assert report[2]['relation']['restriction'] == '受托期间'
    assert report[2]['insufficient_for'] == ['拥有', '在场', '知情']


def test_owner_can_deliver_shared_property_but_denial_is_not_positive_evidence():
    for change, expected, wording in [('continued', '有依据', '共有'), ('denied', '未证实', '并不共有')]:
        text = f'今天林渡亲自递出与工程师{wording}的眼镜。'
        inputs = chapter(text, '林渡', '工程师')
        claims = [claim(text, person, qualifiers=dict(share='共有')) for person in ('林渡', '工程师')]
        event = dict(start=0, end=len(text), excerpt=text, action='递出', participants=[
            dict(start=2, identity_id='林渡', role='递交者'),
            dict(start=text.index('眼镜'), identity_id='眼镜', role='被递交物')])
        claims[0]['event_links'] = [dict(start=0, excerpt=text, action='递出', source_start=2,
                                          target_start=text.index('眼镜'))]
        candidates = [dict(row, period=dict(change=change, when='今天')) for row in claims]
        rows = read_relations(dict(relations=candidates), inputs, events=[event])
        evidence = [Finding(claim=row, kind='客观归属', reason='共有', counter=[]) for row in candidates]
        report = review_item(inputs, '眼镜', rows, [event], evidence)
        assert report[0]['events'] == [(0, '递交者')]
        assert [report[i]['ownership'] for i in (0, 1)] == [expected, expected]
        assert report[0]['relation']['qualifiers'] == {'share': '共有'}


def test_use_and_possession_keep_their_own_quotes_and_limits():
    first = '林渡拿着眼镜。'
    second = '林渡使用眼镜。'
    inputs = chapter(first + second, '林渡')
    for identity in inputs.identities:
        name = identity['name']
        start = len(first) + second.index(name)
        identity['aliases'] = [dict(start=start, end=start+len(name), excerpt=name)]
    rows = read_relations(dict(relations=[
        dict(claim(first, '林渡'), code='holds', restriction='交接前'),
        dict(claim(second, '林渡'), code='uses', start=len(first), restriction='获准时'),
    ]), inputs)
    report = review_item(inputs, '眼镜', rows, [], [])
    assert [(r['relation']['excerpt'], r['relation']['restriction']) for r in report.values()] == [
        (first, '交接前'), (second, '获准时')]
    assert [r['ownership'] for r in report.values()] == ['未证实', '未证实']


def test_linked_event_cannot_extend_authorized_source():
    import pytest

    text = '林渡拥有眼镜。'
    inputs = chapter(text + '后续不在范围。', '林渡')
    event = dict(start=0, end=len(inputs.raw_text), excerpt=inputs.raw_text, action='拥有',
                 participants=[dict(start=0, identity_id='林渡', role='仅关联'),
                               dict(start=4, identity_id='眼镜', role='被递交物')])
    link = dict(start=0, excerpt=inputs.raw_text, action='拥有', source_start=0, target_start=4)
    rows = read_relations(dict(relations=[claim(text, '林渡', event_links=[link])]), inputs, events=[event])
    inputs.authorized = [[0, len(text)]]
    with pytest.raises(ValueError, match='事件出处'):
        review_item(inputs, '眼镜', rows, [event], [])
