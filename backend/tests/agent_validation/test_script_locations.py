"""S07 转换输入按实际出处核对，不依赖模型和保存。"""

from app.services.story_facts.coverage import Selection
from app.services.story_facts.source_units import source_units
from app.services.structured_script.locations import locate_script_sources


def test_repeated_lines_and_cross_line_field_keep_original_order_and_units():
    source = '夜 外\n“走”“走”\n夜 外\n姓名：\r\n小林'
    first, speech, second, label, name = source_units(source)
    results = locate_script_sources(source, [
        Selection(second, '夜 外'), Selection(first, '夜 外'),
        Selection(speech, '“走”', occurrence=2), '姓名：\r\n小林',
    ], allowed=[(0, len(source))])
    assert [(item.span, item.units) for item in results] == [
        ((11, 14), (second,)), ((0, 3), (first,)),
        ((7, 10), (speech,)), ((15, 22), (label, name)),
    ]
    assert [source[a:b] for a, b in (item.span for item in results)] == [
        '夜 外', '夜 外', '“走”', '姓名：\r\n小林',
    ]


def test_nested_duration_and_dialogue_require_exact_authorized_union():
    source = '镜 01，近景，4 秒\n间隔\n“4 秒”'
    title, _, speech = source_units(source)
    results = locate_script_sources(source, [
        Selection(title, '镜 01，近景，4 秒'), Selection(title, '4 秒'),
        Selection(speech, '4 秒'), '4 秒', '间隔', '4 秒\n间隔\n“4 秒',
    ], allowed=[(16, 19), (0, 8), (8, 11)])
    assert [item.span for item in results] == [(0, 11), (8, 11), (16, 19), None, None, None]
    assert [item.issue for item in results[3:]] == ['ambiguous', 'outside_scope', 'outside_scope']
    assert results[3].evidence == '4 秒'


def test_invalid_authorization_does_not_grant_the_chapter():
    item, = locate_script_sources('灯亮', ['灯亮'], allowed=[(-1, 3)])
    assert item.issue == 'outside_scope' and item.span is None


def test_revision_keeps_old_range_and_separates_context_change_from_loss():
    before = '雨停。林开门。他走了。鸟鸣。'
    unit, = source_units(before)
    evidence = Selection(unit, '他走了')
    for after, span, issue in [
        ('天明。' + before, (10, 13), None),
        (before.replace('林', '李'), (7, 10), 'context_changed'),
        (before.replace('他走了', '无人'), None, 'quote_mismatch'),
        (before + before, None, 'ambiguous'),
    ]:
        item, = locate_script_sources(after, [evidence], previous=before, allowed=[(0, len(after))])
        assert (item.evidence, item.original_span) == (evidence, (7, 10))
        assert (item.span, item.issue) == (span, issue)


def test_absolute_offsets_distinguish_repeated_cross_line_fields():
    source = '甲\n乙\n甲\n乙'
    _, _, third, fourth = source_units(source)
    item, = locate_script_sources(source, [Selection('body', '甲\n乙', offset=4)], allowed=[(4, 7)])
    assert (item.span, item.units) == ((4, 7), (third, fourth))


def test_non_integer_coordinates_do_not_authorize_or_select_text():
    for value in (False, 0.0):
        result, = locate_script_sources('灯', ['灯'], allowed=[(value, 1)])
        assert result.issue == 'outside_scope'
        result, = locate_script_sources('灯', [Selection('body', '灯', offset=value)], allowed=[(0, 1)])
        assert result.issue == 'invalid_offset'
