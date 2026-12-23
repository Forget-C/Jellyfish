"""合成逐镜稿的字段与适用范围。"""

from app.services.structured_script.mapping import map_script
from app.services.structured_script.shots import script_shots
from app.services.structured_script.structure import script_structure


def parse(source):
    return script_shots(script_structure(source, allowed=[(0, len(source))]))


def test_numbered_headings_keep_independent_camera_movement_and_duration():
    source = '镜 01，近景，必须跟拍，至少 4 秒'
    heading, = parse(source)
    assert heading.shot_id == heading.row.line.evidence.unit
    assert {k: source[slice(*v.span)] for k, v in heading.row.fields.items()} == {
        'shot_number': '01', 'camera': '近景', 'movement': '必须跟拍', 'duration': '至少 4 秒'}


def test_mixed_script_keeps_uncertain_content_between_repeated_shots():
    source = ('场1\n镜 01\n  参与者：甲\n  动作：转身\n  甲：镜 01！\n雨停了。\n'
              '镜 01\n  动作：低头\n场2\n镜 01\n场3\n动作：抬头')
    lines = parse(source)
    first, second, third = (lines[i].shot_id for i in (1, 6, 9))
    assert len({first, second, third}) == 3
    assert [line.shot_id for line in lines] == [
        None, first, first, first, first, None, second, second, None, third, None, None]
    assert lines[5].row.issue and lines[5].row.scene_id == lines[0].row.scene_id
    assert [source[slice(*lines[i].row.fields[key].span)] for i, key in
            [(2, 'participants'), (3, 'action'), (4, 'dialogue')]] == ['甲', '转身', '镜 01！']


def test_requirements_keep_scope_and_cross_scene_references():
    lines = parse('全章要求：不得露脸\n场1 门内\n本场要求：逆光\n镜01\n  镜头要求：必须固定\n'
                  '要求：只露脚\n拍摄要求：场1至场2一镜到底\n场2 门外\n镜01')
    assert [lines[i].scope for i in (0, 2, 4, 5, 6)] == [
        'chapter', 'scene', 'shot', 'local', 'scenes']
    assert lines[4].shot_id == lines[3].shot_id
    assert lines[4].row.fields['requirement'].evidence.quote == '必须固定'
    assert lines[6].targets == (lines[1].row.line, lines[7].row.line)


def test_table_action_cannot_supply_duration_and_movement_is_not_scale():
    _, shot, heading = parse('镜号|动作|要求\n02|4 秒|固定\n镜03，跟拍，近景，4 秒')
    assert set(shot.row.fields) == {'shot_number', 'action', 'requirement'}
    assert heading.row.fields['camera'].evidence.quote == '近景'
    assert heading.row.fields['movement'].evidence.quote == '跟拍'


def test_named_requirement_uses_unique_shot_in_scene_or_waits_for_review():
    lines = parse('场1\n镜01，要求：禁止切镜\n镜02\n镜头要求：镜01必须跟拍\n'
                  '场2\n镜01\n镜01\n镜头要求：镜01必须固定')
    assert lines[1].row.fields['requirement'].evidence.quote == '禁止切镜'
    assert lines[3].targets == (lines[1].row.line,)
    assert lines[3].shot_id == lines[1].shot_id
    assert lines[7].scope == 'shot' and not lines[7].targets and lines[7].shot_id is None


def test_different_number_length_or_unit_remain_comparable_to_source():
    source = '镜01，4 秒\n镜02，4 秒\n镜01，40 秒\n镜01，4 分钟\n镜01，4 毫秒'
    assert [(source[slice(*line.row.fields['shot_number'].span)],
             source[slice(*line.row.fields['duration'].span)]) for line in parse(source)] == [
        ('01', '4 秒'), ('02', '4 秒'), ('01', '40 秒'), ('01', '4 分钟'), ('01', '4 毫秒')]


def test_inline_requirement_does_not_replace_shot_or_duplicate_its_terms():
    heading, target = parse('镜01，要求：镜02禁止切镜\n镜02，要求：固定')
    assert heading.shot_id == heading.row.line.evidence.unit
    assert heading.targets == (target.row.line,)
    assert 'movement' not in target.row.fields


def test_ordinary_script_and_ambiguous_interlude_keep_their_original_lines():
    assert all(line.shot_id is None for line in parse('场1\n甲：镜01。\n动作：退场'))
    _, _, action, _ = parse('场1\n镜01\n动作：退场\n镜02')
    assert action.shot_id is None and action.row.issue == 'uncertain_shot'
    assert action.row.fields['action'].evidence.quote == '退场'


def test_unavailable_row_interrupts_shot_table_and_interlude():
    def across_gap(first, last):
        source = first + '\n隐藏\n' + last
        return script_shots(script_structure(
            source, allowed=[(0, len(first)), (source.index(last), len(source))]))

    assert across_gap('镜01', '  动作：起身')[1].shot_id is None
    assert across_gap('镜号|动作', '镜01|4 秒')[1].row.fields['duration'].evidence.quote == '4 秒'
    assert across_gap('镜01', '动作：起身\n镜02')[1].row.issue is None


def test_inline_requirement_keeps_comma_qualifier():
    shot, = parse('镜01，近景，要求：跟拍，不得露脸')
    assert shot.row.fields['requirement'].evidence.quote == '跟拍，不得露脸'


def test_unknown_or_duplicate_shot_cells_keep_line_for_review():
    rows = [item.row for item in parse('镜01｜4秒｜门打开\n镜02，4 秒，8 秒\n镜03｜近景｜4秒')]
    mapped = map_script(rows)
    assert [entry.sources for entry in mapped.entries if entry.destination == 'review'] == [
        (rows[0].line,), (rows[1].line,)]
