"""从实际原稿生成 S06a 可用的位置。"""

from app.services.story_facts.coverage import Selection, check_coverage
from app.services.story_facts.source_units import source_units


def test_mixed_source_retains_line_positions_and_original_spacing():
    rows = ['第一章', '  他推门。', '她：“Café🌙!”', '说明：留白', '后来，雨停了。', '|镜01|近景|']
    source = '第一章\r\n  他推门。\r她：“Café🌙!”\n\n说明：留白\n后来，雨停了。\n|镜01|近景|\r'
    units = source_units(source)
    assert [source[a:b] for a, b in units.values()] == rows
    assert list(units.values())[:3] == [(0, 3), (5, 11), (12, 23)]
    body = [Selection(key, row) for key, row in zip(units, rows, strict=True)]
    references = {'整行': [body[2]], '局部': [Selection(body[2].unit, 'Café🌙')]}
    result = check_coverage(source, source_units(source), body, references)
    assert not result.body_errors
    assert result.locations == {'整行': [(12, 23)], '局部': [(15, 21)]}
    changed = source + '尾声'
    stale = check_coverage(changed, source_units(changed), [], references)
    assert stale.reference_errors['整行'] == [(0, 'unknown_unit')]


def test_long_paragraph_can_be_read_by_sentence_without_losing_its_extent():
    paragraph = '雨' * 4096 + '。  “回家！”  她点头。'
    source = paragraph + '\n\n天亮了。'
    assert list(source_units(source).values()) == [(0, 4110), (4112, 4116)]
    units = source_units(source, split_after=1024)
    assert [source[a:b] for a, b in units.values()] == ['雨' * 4096 + '。', '“回家！”', '她点头。', '天亮了。']
    assert list(units.values())[2] == (4106, 4110)
    assert set(units) & set(source_units(source)) == {list(units)[-1]}


def test_invalid_sentence_threshold():
    import pytest
    with pytest.raises(ValueError, match='正数'):
        source_units('原稿', split_after=0)
