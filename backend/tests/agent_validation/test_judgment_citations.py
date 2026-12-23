"""合成原稿按判断核对出处，不以位置证明身份。"""

from app.services.story_facts.citations import check_citations
from app.services.story_facts.coverage import Selection
from app.services.story_facts.source_units import source_units


def test_judgments_share_quotes_but_only_dependents_lose_complete_locations():
    source = '标题\r\n\r标题\nCafé🌙他扶他。\u2028哈哈哈'
    _, title, line, laugh = source_units(source)
    name = Selection(line, '他', occurrence=2)
    result = check_citations(source, {
        '分类': [Selection(title, '标题'), name],
        '提及': [name],
        '指代': [name, Selection(laugh, '哈哈', occurrence=2)],
        '依据': [Selection(line, 'Café🌙他扶他。'), name, Selection('失效', '标题')],
        '多解': [Selection(line, '他')],
        '越界': [Selection(line, '他', offset=10)],
        '摘录': [Selection(line, '她')],
        '无出处': [],
    })
    assert result.locations == {'分类': [(5, 7), (16, 17)], '提及': [(16, 17)], '指代': [(16, 17), (20, 22)]}
    assert result.parts['依据'] == [(8, 18), (16, 17), 'unknown_unit']
    assert result.parts['多解'] == ['ambiguous']
    assert result.parts['越界'] == ['out_of_bounds']
    assert result.parts['摘录'] == ['quote_mismatch']
    assert result.parts['无出处'] == ['missing_reference']


def test_disambiguate_with_a_located_action_or_phrase_without_ignoring_conflicts():
    from app.services.story_facts.citations import Within

    text = '他笑，他走，他走。'
    line, = source_units(text)
    action = Selection(line, '他走', occurrence=2)
    result = check_citations(text, {
        '动作': [Within(line, '他', context=action)],
        '邻文': [Within(line, '他', context=Selection(line, '，他走。'))],
        '多解': [Within(line, '他', context=Selection(line, '他走'))],
        '冲突': [Within(line, '他', offset=0, context=action)],
        '仍多解': [Within(line, '他', context=Selection(line, text))],
    })
    assert result.locations == {'动作': [(6, 7)], '邻文': [(6, 7)]}
    assert result.parts['多解'] == result.parts['仍多解'] == ['ambiguous']
    assert result.parts['冲突'] == ['context_mismatch']


def test_display_read_and_edit_are_independent_and_gaps_never_become_quotes():
    from app.services.story_facts.citations import Within

    text = '甲看乙\n留白\n丙笑'
    first, gap, last = source_units(text)
    claims = {
        '回溯': [Selection(last, '丙'), Selection(first, '甲')],
        '上下文': [Selection(first, '甲看乙')],
        '越权': [Selection(gap, '留白')],
        '偷读': [Within(last, '丙', context=Selection(last, '丙笑'))],
    }
    result = check_citations(text, claims, readable=[(0, 3), (7, 8)], writable=[(0, 1), (4, 6)])
    assert result.locations == {'回溯': [(7, 8), (0, 1)], '上下文': [(0, 3)]}
    assert [text[a:b] for a, b in result.locations['回溯']] == ['丙', '甲']
    assert result.parts['越权'] == result.parts['偷读'] == ['not_readable']
    assert result.editable == {'回溯': [1]}
    assert not check_citations(text, claims, readable=[]).locations


def test_revised_text_invalidates_old_unit_and_fresh_position_cannot_prove_target():
    before = '林走，他笑。'
    after = '周走，他笑。'
    old, = source_units(before)
    new, = source_units(after)
    result = check_citations(after, {'旧稿': [Selection(old, '他')], '仍指林': [Selection(new, '他')]})
    assert result.parts['旧稿'] == ['unknown_unit']
    assert result.locations == {'仍指林': [(3, 4)]}
    # 独立标注答案。重取同位置仍会错指，不能按定位通过率给语义计分。
    expected = {(3, 4): '周'}
    assert expected[result.locations['仍指林'][0]] != '林'


def test_invalid_offset_cannot_resolve_a_quote_or_skip_an_earlier_hidden_occurrence():
    text = '他他他'
    line, = source_units(text)
    result = check_citations(text, {
        '非整数': [Selection(line, '他', offset=True)],
        '显式': [Selection(line, '他', offset=1)],
        '隐含': [Selection(line, '他', occurrence=1)],
    }, readable=[(1, 2)])
    assert result.parts == {'非整数': ['invalid_offset'], '显式': [(1, 2)], '隐含': ['not_readable']}


def test_invalid_authorization_bounds_cannot_open_the_whole_unit():
    import pytest

    text = '他笑'
    line, = source_units(text)
    for grant in ({'readable': [(-1, 2)]}, {'writable': [(0, 3)]}, {'readable': [(False, 2)]}):
        with pytest.raises(ValueError, match='授权'):
            check_citations(text, {'指代': [Selection(line, '他')]}, **grant)
