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
