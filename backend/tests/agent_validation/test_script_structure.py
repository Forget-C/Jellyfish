"""合成原稿直接拆分。"""

from app.services.story_facts.coverage import check_coverage
from app.services.story_facts.source_units import source_units
from app.services.structured_script.structure import script_structure


def parse(source):
    return script_structure(source, allowed=[(0, len(source))])


def test_scene_boundaries_are_independent_of_number_and_order():
    rows = parse('第12A场 车站 夜\r\n第12A场 车站 夜\n场20')
    assert [row.scene_order for row in rows] == [1, 2, 3]
    assert len({row.scene_id for row in rows}) == 3
    assert [row.fields['scene_number'].evidence.quote for row in rows] == ['12A', '12A', '20']
    assert rows[1].fields['heading'].evidence.quote == '车站 夜'
    assert rows[0].fields['scene_number'].span == (1, 4)


def test_dialogue_cue_and_screen_text_retain_verbatim_offsets():
    source = '场1\n动作：她起身。\n阿雨（低声）：镜 01，别剪！\n画面文字：她，她。\n场？\n没写标签'
    rows = parse(source)
    assert [r.kind for r in rows] == ['scene', 'action', 'dialogue', 'screen_text', 'unknown', 'unknown']
    assert rows[1].fields['action'].evidence.quote == '她起身。'
    assert {k: v.evidence.quote for k, v in rows[2].fields.items()} == {
        'speaker': '阿雨', 'performance': '（低声）', 'dialogue': '镜 01，别剪！'}
    assert rows[3].fields['screen_text'].evidence.quote == '她，她。'
    assert rows[4].issue and rows[5].issue
    assert rows[5].line.evidence.quote == '没写标签'


def test_table_header_controls_column_order_and_missing_cells_are_local():
    rows = parse('场1\n|动作|镜号|时长|说话人|台词|景别|运镜|\n'
                 '|抬头|01|4 秒|甲|甲|近景|推镜|\n|转身|02|\n场3')
    assert [r.kind for r in rows] == ['scene', 'table_header', 'shot', 'shot', 'scene']
    assert {k: v.evidence.quote for k, v in rows[2].fields.items()} == {
        'action': '抬头', 'shot_number': '01', 'duration': '4 秒',
        'speaker': '甲', 'dialogue': '甲', 'camera': '近景', 'movement': '推镜'}
    assert rows[2].fields['speaker'].span != rows[2].fields['dialogue'].span
    assert rows[3].issue and rows[3].fields['action'].evidence.quote == '转身'
    assert rows[4].scene_order == 2


def test_explicit_shots_and_nested_lines_stop_at_separator():
    rows = parse('场2\n镜 01，近景，4 秒\n  动作：抬头\n    敲门\n  甲：开门\n    快！\n---\n镜02｜固定｜约3秒\n镜03…')
    assert [r.kind for r in rows] == [
        'scene', 'shot', 'action', 'action', 'dialogue', 'dialogue', 'separator', 'shot', 'unknown']
    assert rows[1].fields['shot_number'].evidence.quote == '01'
    assert rows[3].indent == 4 and rows[3].fields['action'].evidence.quote == '敲门'
    assert rows[5].fields['speaker'].span == rows[4].fields['speaker'].span
    assert rows[5].fields['dialogue'].evidence.quote == '快！'
    assert rows[7].scene_id is None
    assert rows[7].fields['duration'].evidence.quote == '约3秒'
    assert rows[8].issue


def test_explicit_labels_and_table_scenes_do_not_become_speakers():
    rows = parse('场头：屋内\n本场要求：不得切镜\n说话人：甲\n  台词：别动！\n场号｜场头｜动作\n02｜夜｜站起\n02｜夜｜坐下')
    assert [r.kind for r in rows] == [
        'scene', 'requirement', 'speaker', 'dialogue', 'table_header', 'scene', 'scene']
    assert rows[3].fields['speaker'].evidence.quote == '甲'
    assert rows[5].scene_id != rows[6].scene_id
    assert rows[6].scene_order == 3


def test_partial_authorization_preserves_only_the_fragment_for_review():
    source = '场1\n甲：我来。\n  别走'
    rows = script_structure(source, allowed=[(0, 2), (5, len(source))])
    assert [r.line.evidence.quote for r in rows] == ['场1', '我来。', '  别走']
    assert rows[1].issue and not rows[1].fields and rows[1].line.span == (5, 8)
    assert rows[2].issue and rows[2].scene_id is None
    assert not script_structure(source, allowed=[])


def test_heading_punctuation_and_camera_labels_are_not_speech():
    rows = parse('场 01，内景\n镜头要求：推镜\n景别：近景\n备注：镜01\n甲：\n|')
    assert rows[0].fields['heading'].evidence.quote == '内景'
    assert [r.kind for r in rows[1:]] == ['requirement', 'camera', 'unknown', 'dialogue', 'unknown']
    assert rows[4].issue


def test_inline_performance_and_shared_line_coverage():
    source = '甲：（笑）我来了！'
    row, = parse(source)
    assert row.fields['dialogue'].evidence.quote == '我来了！'
    assert row.fields['performance'].span == (2, 5)
    result = check_coverage(source, source_units(source), [row.line.evidence],
                            {k: [v.evidence] for k, v in row.fields.items()})
    assert not result.body_errors and not result.reference_errors
    assert result.checked == [(0, 9)]


def test_adjacent_scene_labels_share_one_boundary():
    rows = parse('场号：1\n场头：夜\n动作：敲门\n场号：1\n场头：夜')
    assert [row.scene_order for row in rows] == [1, 1, 1, 2, 2]
    assert rows[0].scene_id == rows[1].scene_id == rows[2].scene_id
    assert rows[1].fields['heading'].evidence.quote == '夜'


def test_both_performance_cues_stay_outside_dialogue():
    row, = parse('甲（低声）：（停顿）走！')
    assert row.fields['dialogue'].evidence.quote == '走！'
    assert row.fields['performance'].span == (1, 5)
    assert row.fields['inline_performance'].span == (6, 10)
