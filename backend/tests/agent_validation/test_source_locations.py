"""跨段引用按输入顺序逐处核对。"""

from app.services.story_facts.coverage import Selection, locate_selections
from app.services.story_facts.source_units import source_units


def test_mixed_locations_keep_reliable_quotes_and_local_errors():
    source = '他见他。\r\n跳过\n林：“🌙”林：“🌙”'
    units = source_units(source)
    first, _, last = units
    results = locate_selections(source, units, [
        Selection(first, '他', occurrence=2),
        Selection(first, '他'),
        Selection(last, '林：“🌙”', occurrence=2),
        Selection(last, '他'),
        Selection(last, '林', offset=5),
    ])
    assert results == [(2, 3), 'ambiguous', (14, 19), 'quote_mismatch', (14, 15)]
    assert [source[a:b] for a, b in (results[0], results[2])] == ['他', '林：“🌙”']


def test_occurrence_checks_overlaps_bounds_and_conflicting_offset():
    units = source_units('哈哈哈')
    key, = units
    assert locate_selections('哈哈哈', units, [
        Selection(key, '哈哈', occurrence=index) for index in (0, True, 1.5, 2, 3)
    ] + [Selection(key, '哈哈', offset=0, occurrence=2)]) == [
        'invalid_occurrence', 'invalid_occurrence', 'invalid_occurrence',
        (1, 3), 'quote_mismatch', 'quote_mismatch',
    ]
