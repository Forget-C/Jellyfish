"""F682 第三步，陌生原稿的逐行取字。"""
from app.services.structured_script.declared import declared_rows

SOURCE = '◆站台\r\n番~发声~原话~长度\nA01~甲~看◆门口~4.5秒\n  +远景\n  +勿切\nA02~乙~走~3秒'
RULE = dict(title='◆', separator='~', columns={'番': 'shot_number', '发声': 'speaker',
            '原话': 'dialogue', '长度': 'duration'}, note='+', indent=2)


def split(text=SOURCE, **changes):
    return declared_rows(text, dict(RULE, start=0, end=len(text)) | changes, allowed=[(0, len(text))])


def test_literal_columns_and_indented_notes():
    rows = split()
    assert [r.kind for r in rows] == ['scene', 'table_header', 'shot', 'requirement', 'requirement', 'shot']
    assert all(r.scene_id == rows[0].line.evidence.unit and not r.issue for r in rows)
    assert rows[0].fields['heading'].evidence.quote == '站台'
    assert rows[2].fields['dialogue'].evidence.quote == '看◆门口'
    assert rows[2].fields['duration'].evidence.quote == '4.5秒'
    assert rows[2].fields['shot_number'].evidence.quote == 'A01'
    assert rows[4].fields['requirement'].evidence.quote == '勿切'
    for row in rows:
        for field in row.fields.values():
            assert SOURCE[slice(*field.span)] == field.evidence.quote


def test_refuse_unknown_operations_columns_and_scope():
    import pytest
    for change in (dict(script='read'), dict(command='ls'), dict(title='a+b'), dict(indent=True),
                   dict(columns={**RULE['columns'], '番': 'owner'}), dict(end=len(SOURCE)+1),
                   dict(start=1), dict(note='.' * 2)):
        with pytest.raises(ValueError):
            split(**change)
    with pytest.raises(ValueError):
        declared_rows(SOURCE, dict(RULE, start=0, end=len(SOURCE)), allowed=[(1, len(SOURCE))])


def test_local_exceptions_do_not_inherit_wrong_shot():
    rows = split(SOURCE + '\nB00~误列~5秒~甲\n  +悬空\nB01~甲~少列\n    +嵌套\nB02~乙~好~6秒')
    assert [r.issue for r in rows[-5:]] == [
        'invalid_value', 'orphan_note', 'column_mismatch', 'orphan_note', None]
    assert all(not r.fields for r in rows[-5:-1])
    assert rows[-4].line.evidence.quote == '  +悬空'
    assert rows[-1].fields['shot_number'].evidence.quote == 'B02'


def test_heading_requires_table_context_and_known_columns_cannot_be_swapped():
    import pytest
    rows = split(SOURCE + '\n◆“只是引用”')
    assert rows[-1].kind == 'unknown' and rows[-1].issue
    text = SOURCE.replace('发声~原话', '说话人~台词')
    with pytest.raises(ValueError, match='invalid_columns'):
        split(text, columns={'番': 'shot_number', '说话人': 'dialogue',
                             '台词': 'speaker', '长度': 'duration'})


def test_only_offer_rules_for_repeated_unfamiliar_tables():
    from app.services.structured_script.declared import has_repeated_table
    for text in ['镜01｜近景｜4秒\n镜02｜远景｜3秒', '◆站台\n镜号|说话人|台词\n01|甲|走', '甲·乙\n丙·丁']:
        assert not has_repeated_table(text, [(0, len(text))])
    assert has_repeated_table(SOURCE, [(0, len(SOURCE))])


def test_review_rechecks_later_scene_and_revised_text():
    from app.services.structured_script.declared import TableReview
    text = SOURCE + '\n◆门口\n番~原话~发声~长度\nB01~出发~甲~2秒'
    review = TableReview()
    first = review.split(text, dict(RULE, start=0, end=len(SOURCE)), allowed=[(0, len(SOURCE))])
    later = dict(reuse=0, start=len(SOURCE)+1, end=len(text))
    rows = review.split(text, later, allowed=[(later['start'], len(text))])
    assert rows[-1].fields['speaker'].evidence.quote == '甲'
    assert rows[-1].fields['dialogue'].evidence.quote == '出发'
    assert rows[-1].fields['duration'].span == (len(text)-2, len(text))
    changed = text.replace('发声~长度', '字幕~长度')
    revised = review.split(changed, later, allowed=[(0, len(text))])
    assert all(row.issue and not row.fields for row in revised)
    assert first[2].fields['speaker'].evidence.quote == '甲'
    import pytest
    with pytest.raises(ValueError, match='no_verified_rule'):
        TableReview().split(text, later, allowed=[(0, len(text))])


def test_only_repair_failed_region_and_keep_unassigned_lines():
    import pytest
    from app.services.structured_script.declared import TableReview
    middle = '◆站外\n番;发声;原话;长度\nB01;乙;等;3秒\n  +特写\n  +慢推\n他站住。\nB02;甲;走\n？'
    text = SOURCE + '\n' + middle + '\n' + SOURCE.replace('站台', '山里')
    review = TableReview()
    allowed = [(0, len(text))]
    rows = review.split(text, dict(RULE, start=0, end=len(text)), allowed=allowed)
    assert sum(bool(r.issue) for r in rows) == 8
    start = len(SOURCE)+1
    stop = start + len(middle)
    rule = dict(RULE, start=start, end=stop, separator=';')
    with pytest.raises(ValueError, match='outside_exception'):
        review.repair(text, 0, dict(rule, start=0), allowed=allowed)
    with pytest.raises(ValueError, match='outside_scope'):
        review.repair(text, 0, rule, allowed=[(0, start)])
    fixed = review.repair(text, 0, rule, allowed=allowed)
    assert fixed[:6] == rows[:6]
    assert [r.fields for r in fixed[-6:]] == [r.fields for r in rows[-6:]]
    assert [r.scene_order for r in fixed if r.kind == 'scene'] == [1, 2, 3]
    assert [r.line.evidence.quote for r in fixed if r.issue] == ['他站住。', 'B02;甲;走', '？']
    assert [r.line.evidence.quote for r in fixed] == text.splitlines()
    assert len({r.line.span for r in fixed}) == 20
    assert [sum(len(r.fields) for r in batch) for batch in (rows, fixed)] == [22, 29]
    assert fixed[8].fields['dialogue'].span == (text.index('等'), text.index('等')+1)
    with pytest.raises(ValueError, match='outside_exception'):
        review.repair(text, 0, rule, allowed=allowed)


def test_changed_header_does_not_carry_old_column_meanings_forward():
    rows = split(SOURCE + '\n番~字幕~发声~长度\nB01~终~甲~4秒\n番~原话~发声~长度\nB02~走~甲~4秒')
    assert rows[-4].issue == 'changed_header'
    assert rows[-3].issue and not rows[-3].fields
    assert rows[-1].fields['dialogue'].evidence.quote == '走'
