"""编辑稿上的正文处理与共享标注。"""

import pytest

from app.services.story_facts.coverage import Selection, check_coverage
from app.services.story_facts.source_structure import source_structure
from app.services.story_facts.source_units import source_units


def test_shared_annotations_do_not_process_the_second_heading():
    source = '镜01｜近景｜4秒\n场记提到镜01\n镜01｜近景｜4秒'
    units = source_units(source)
    first, second = source_structure(source)
    note = Selection(list(units)[1], '场记提到镜01')
    result = check_coverage(source, units, [first.line, note], {
        '标题': [first.line], '镜号': [first.marker], '拍法': [first.camera],
        '时长': [first.duration], '提示': [Selection(note.unit, '镜01')],
        '两处安排': [first.camera, second.line],
    }, required={'剧情'})
    assert result.checked == [(0, 9), (10, 17)]
    assert result.body_errors == [('gap', (18, 27))]
    assert result.locations == {
        '标题': [(0, 9)], '镜号': [(0, 3)], '拍法': [(4, 6)],
        '时长': [(7, 9)], '提示': [(14, 17)], '两处安排': [(4, 6), (18, 27)],
    }
    assert result.missing_facts == {'剧情'}
    repeated = check_coverage(source, units, [first.line, first.camera, note, second.line], {})
    assert repeated.checked == [(0, 9), (10, 17), (18, 27)]
    assert repeated.body_errors == [('duplicate', (4, 6))]


def test_only_successful_outcomes_cover_text():
    source = '甲乙丙丁戊己庚'
    units = source_units(source)
    unit = next(iter(units))
    states = ['reused', 'no_additions', 'unprocessed', 'failed', 'truncated', 'review']
    rows = [Selection(unit, char) for char in source[:-1]]
    result = check_coverage(source, units, rows, {}, outcomes=states)
    assert result.checked == [(0, 2)]
    assert result.body_errors == [('gap', (2, 7))]
    assert result.outcomes == {
        'reused': [(0, 1)], 'no_additions': [(1, 2)], 'unprocessed': [(2, 3)],
        'failed': [(3, 4)], 'truncated': [(4, 5)], 'review': [(5, 6)],
    }


@pytest.mark.parametrize('states', [['typo'], [], ['checked', 'failed']])
def test_invalid_outcomes_are_rejected(states):
    units = source_units('甲')
    with pytest.raises(ValueError):
        check_coverage('甲', units, [Selection(next(iter(units)), '甲')], {}, outcomes=states)
