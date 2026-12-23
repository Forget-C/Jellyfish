"""V1 从受理的原文目标独立形成问题，不向候选注入答案。"""
import pytest

from app.core.contracts.source_analysis import AnalysisInput, FactTarget
from app.services.chapters.fact_coverage import fact_stage, source_units


def source():
    line = '她把镜子交给他。'
    text = line + line + '切近景。'
    return AnalysisInput(raw_text=text, authorized=[[0, len(text)]], identities=[], explanations=[], decisions=[],
                         classifications=[dict(start=0, end=16, excerpt=line * 2, category='剧情正文'),
                                          dict(start=16, end=20, excerpt='切近景。', category='拍摄要求')])


def test_first_is_independent_of_candidates_and_selection_limits_review():
    inputs = source()
    units = source_units(inputs)
    assert [row['start'] for row in units] == [0, 8]
    stage = fact_stage(inputs, units, [], [], [], [])
    assert [row['start'] for row in stage['questions']] == [4, 12]
    inputs.fact_target = FactTarget(mode='update', span=dict(start=8, end=20))
    assert source_units(inputs) == units[1:]
    stage = fact_stage(inputs, units[1:], [], [], [], [dict(units[1], reason='无新增')])
    assert not stage['complete'] and stage['questions'] == [dict(start=12, excerpt='交给', need='交接行动')]


def test_empty_requires_unique_current_source():
    inputs = source()
    units = source_units(inputs)
    empty = dict(units[0], reason='无新增')
    for invalid in [[empty, empty], [dict(empty, start=False)], [dict(empty, excerpt='镜子')], None]:
        with pytest.raises(ValueError):
            fact_stage(inputs, units, [], [], [], invalid)


def story(text):
    return AnalysisInput(raw_text=text, authorized=[[0, len(text)]], identities=[], explanations=[], decisions=[],
                         classifications=[dict(start=0, end=len(text), excerpt=text, category='剧情正文')])


def test_membership_does_not_cover_employment():
    inputs = story('林渡是甲厂成员兼外聘顾问。')
    units = source_units(inputs)
    member = dict(start=0, end=12, code='member')
    stage = fact_stage(inputs, units, [], [member], [], [])
    assert stage['questions'] == [dict(start=8, excerpt='外聘顾问', need='任职关系')]
    job = dict(member, code='employed', qualifiers=dict(position='外聘顾问'))
    assert fact_stage(inputs, units, [], [job], [], [])['complete']


@pytest.mark.parametrize(('text', 'need'), [
    ('显示屏可能不再破碎。', '核对可能性'),
    ('显示屏不再破碎。', '状态结束'),
    ('显示屏是否破碎未说明。', None),
    ('电池过热且保护失效可能导致停机。', '核对可能性'),
    ('没有新增线索。', None),
])
def test_possible_changes_do_not_require_definite_end_or_joint_cause(text, need):
    inputs = story(text)
    units = source_units(inputs)
    checked = [dict(units[0], reason='无新增')]
    stage = fact_stage(inputs, units, [], [], [], checked)
    assert stage['no_additions'] == checked
    assert stage['complete'] == (need is None)
    assert [q['need'] for q in stage['questions']] == ([need] if need else [])
