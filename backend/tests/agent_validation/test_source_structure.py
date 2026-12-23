"""通过原文定位契约核验场镜标记。"""

from app.services.story_facts.coverage import check_coverage
from app.services.story_facts.source_structure import source_structure
from app.services.story_facts.source_units import source_units


def test_shared_line_and_independent_duplicate():
    source = '镜01｜近景｜4秒\r\n雨停了。\n镜01｜近景｜4秒'
    rows = source_structure(source)
    assert [row.marker.quote for row in rows] == ['镜01', '镜01']
    references = {f'{key}{i}': [value] for i, row in enumerate(rows)
                  for key, value in [('号', row.marker), ('拍法', row.camera), ('时长', row.duration)]}
    result = check_coverage(source, source_units(source), [], references)
    assert result.locations == {
        '号0': [(0, 3)], '拍法0': [(4, 6)], '时长0': [(7, 9)],
        '号1': [(16, 19)], '拍法1': [(20, 22)], '时长1': [(23, 25)],
    }


def test_order_context_and_time():
    source = ('第12A场 夜 内\n| 镜09 | 建议推镜 | 约3.5秒 |\n场20\n镜02｜必须特写｜4秒后响铃\n'
              '场1\n场1\n镜01｜引用“远景”｜剧情时间：5秒\n镜09｜固定｜时长不超过6秒')
    rows = source_structure(source)
    assert [row.marker.quote for row in rows] == [
        '第12A场', '镜09', '场20', '镜02', '场1', '场1', '镜01', '镜09']
    assert rows[1].camera.quote == '建议推镜'
    assert rows[1].duration.quote == '约3.5秒'
    assert rows[3].camera.quote == '必须特写'
    assert rows[3].duration is rows[6].duration is rows[6].camera is None
    assert rows[6].line.quote == '镜01｜引用“远景”｜剧情时间：5秒'
    assert rows[-1].duration.quote == '时长不超过6秒'


def test_mentions_truncation_and_exclusions():
    source = ('他：“镜01”\n统计｜场02\n场记：镜03\n上集说明：场04\n镜05已拍\n'
              '镜06｜场记：沿用上集\n镜？｜近景\n第3镜…\n镜07｜\n镜08\n镜08')
    rows = source_structure(source, excluded=[(source.index('镜08'), source.index('镜08') + 1)])
    assert [row.line.quote for row in rows] == ['镜？｜近景', '第3镜…', '镜07｜', '镜08']
    assert [row.marker is None for row in rows] == [True, True, True, False]
    assert rows[-1].line.unit == list(source_units(source))[-1]


def test_table_header_empty_exclusion_and_truncated_number():
    rows = source_structure('|镜头|拍法|时长|\n镜01｜近景｜4秒\n镜02…', excluded=[(1, 1), (12, 12)])
    assert [row.line.quote for row in rows] == ['镜01｜近景｜4秒', '镜02…']
    assert rows[-1].marker is None
