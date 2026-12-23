"""改稿时只保留语境未变的有效判断。"""

import pytest

from app.services.chapters.revision import relocate


@pytest.mark.parametrize('change', ['“他走了”', '\n他走了', '他走了？', '他走了。林开门。', '他走了。他走了', ''])
def test_local_change_retires_only_the_affected_judgment(change):
    before = '天亮。林开门。他走了。鸟鸣。水静。船靠岸。夜深。'
    after = before.replace('他走了', change)
    data = dict(analyzed=True, classifications=[
        dict(start=7, end=10, excerpt='他走了'),
        dict(start=17, end=20, excerpt='船靠岸'),
    ])
    result = relocate(data, before, after)
    affected, safe = result['classifications']
    assert affected.get('needs_review') and affected['excerpt'] == '他走了'
    assert not safe.get('needs_review')
    assert after[safe['start']:safe['end']] == '船靠岸'
    assert result['needs_update']


def test_moving_whole_blocks_across_linked_evidence_requires_review():
    first, second = '甲。灯亮。乙。', '丙。他走。丁。'
    data = dict(references=[dict(start=9, end=10, excerpt='他',
                                 evidence=[dict(start=2, end=4, excerpt='灯亮')])])
    ref, = relocate(data, first + second, second + first)['references']
    assert ref['start'] == 2 and ref['evidence'][0]['start'] == 9
    assert ref.get('needs_review')


def test_only_identified_automatic_classifications_ignore_neighbor_changes():
    before = '林进门。他坐下。'
    row = dict(start=4, end=7, excerpt='他坐下')
    data = dict(classifications=[row, dict(row, id='manual'), dict(row, id='auto-1')])
    unmarked, manual, automatic = relocate(data, before, '张进门。他坐下。')['classifications']
    assert unmarked.get('needs_review') and manual.get('needs_review')
    assert not automatic.get('needs_review')
