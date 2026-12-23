"""T17 预置已核对的原文单元，核验选段和两种覆盖。"""

import pytest

from app.services.story_facts.coverage import Selection, check_coverage

TITLE = '镜01｜近景｜4秒'
SOURCE = TITLE + '\n\n走吧。走吧。\n' + TITLE + '\n' + '雨' * 4096
UNITS = {'a': (0, 9), 'talk': (11, 17), 'b': (18, 27), 'rain': (28, 4124)}
BODY = [Selection('a', TITLE), Selection('talk', '走吧。走吧。'),
        Selection('b', TITLE), Selection('rain', '雨' * 4096)]


def test_distinct_positions_and_shared_evidence():
    result = check_coverage(SOURCE, UNITS, BODY, {
        '镜号': [Selection('a', '镜01')],
        '拍法': [Selection('a', '近景'), Selection('b', '近景')],
        '时长': [Selection('a', '4秒')],
        '整行要求': [BODY[0]],
        '重复对白': [Selection('talk', '走吧。', 0), Selection('talk', '走吧。', 3)],
        '待核对': [Selection('talk', '走吧。')],
    })
    assert not result.body_errors
    assert result.locations == {
        '镜号': [(0, 3)], '拍法': [(4, 6), (22, 24)], '时长': [(7, 9)],
        '整行要求': [(0, 9)], '重复对白': [(11, 14), (14, 17)],
    }
    assert result.reference_errors == {'待核对': [(0, 'ambiguous')]}


def test_invalid_references_do_not_rebind_or_partially_support_a_fact():
    result = check_coverage(SOURCE, UNITS, BODY, {
        '要求': [BODY[0], Selection('b', TITLE, 1), Selection('gone', TITLE),
               Selection('a', '5秒'), Selection('talk', '走吧。', 1), Selection('a', '')],
    })
    assert result.locations == {}
    assert result.reference_errors == {'要求': [
        (1, 'out_of_bounds'), (2, 'unknown_unit'), (3, 'quote_mismatch'),
        (4, 'quote_mismatch'), (5, 'empty_quote'),
    ]}


@pytest.mark.parametrize('body, errors', [
    ([BODY[0], *BODY[2:]], [('gap', (11, 17))]),
    ([BODY[0], Selection('a', '近景'), *BODY[1:]], [('duplicate', (4, 6))]),
    ([BODY[1], BODY[0], *BODY[2:]], [('out_of_order', (0, 9))]),
    ([*BODY, Selection('rain', '雨', 4096)], [('out_of_bounds', (28, 4124))]),
])
def test_body_positions(body, errors):
    assert check_coverage(SOURCE, UNITS, body, {}).body_errors == errors


def test_complete_text_can_lack_required_facts():
    result = check_coverage(SOURCE, UNITS, BODY, {'对白': [BODY[1]], '下雨': []},
                            required={'对白', '下雨', '再次催促'})
    assert not result.body_errors
    assert result.missing_facts == {'下雨', '再次催促'}
    assert result.locations == {'对白': [(11, 17)]}


def test_issue80_independent_location_review():
    """复用 S02a 合成摘录。历史任务在结构检查被拒，未执行定位。"""
    from .location import DUPLICATE, FULL, SOURCE as synthetic

    units = dict(zip('abcd', FULL, strict=True))
    body = [Selection(unit, quote) for unit, quote in zip('aaabcd', DUPLICATE, strict=True)]
    result = check_coverage(synthetic, units, body, {})
    assert result.body_errors == [('duplicate', (3, 5)), ('duplicate', (6, 8))]
    shared = check_coverage(synthetic, units, [body[0], *body[3:]],
                            {'拍法': [body[1]], '时长': [body[2]]})
    assert not shared.body_errors
    assert shared.locations == {'拍法': [(3, 5)], '时长': [(6, 8)]}


def test_unresolvable_body_points_to_submitted_row():
    result = check_coverage(SOURCE, UNITS, [*BODY, Selection('removed', TITLE)], {})
    assert result.invalid_rows == {4: 'unknown_unit'}


def test_one_source_for_three_judgments():
    text = '我以为镜子归你。'
    line = Selection('line', text)
    result = check_coverage(text, {'line': (0, 8)}, [line],
                            {'动作': [line], '关系': [line], '认知': [line]})
    assert not result.body_errors
    assert result.locations == {'动作': [(0, 8)], '关系': [(0, 8)], '认知': [(0, 8)]}
    assert result.checked == [(0, 8)]
