"""合成稿的双向去向核对。"""

import pytest

from app.services.structured_script.mapping import map_script
from app.services.structured_script.structure import script_structure


def parse(source):
    return script_structure(source, allowed=[(0, len(source))])


def test_table_row_traces_to_each_field_and_back():
    rows = parse('场1\n动作|说话人|台词\n敲门|甲|开门！')
    script = map_script(rows)
    items = script.destinations(rows[2].line)
    assert [(item.field, item.text, item.method) for item in items] == [
        ('action', '敲门', 'verbatim'), ('speaker', '甲', 'verbatim'),
        ('dialogue', '开门！', 'verbatim')]
    assert script.origins(items[-1].target_id) == (rows[2].fields['dialogue'],)
    assert script.destinations(rows[2].fields['action']) == (items[0],)


def test_direct_dispositions_keep_local_issues_and_document_reasons():
    rows = parse('场1\n要求：只闻其声\n---\n未识别\n动作|台词\n起身|')
    script = map_script(rows)
    assert [(item.destination, item.reason) for item in script.entries] == [
        ('scene', ''), ('requirement', ''), ('document_excluded', 'separator'),
        ('review', 'unrecognized'), ('document_excluded', 'table_header'),
        ('scene', ''), ('review', 'column_mismatch')]


def test_merge_keeps_distinct_evidence_and_shared_origin_across_scenes():
    rows = parse('场1\n动作：雨落。\n动作：敲门。\n场2\n动作：下雨。')
    script = map_script(rows)
    _, a, knock, second, b = script.entries
    script = script.convert([a.target_id, b.target_id], target_id='rain',
                            scene_id=a.scene_id, field='action', text='下雨。',
                            destination='merged', method='paraphrase', reason='同一场雨')
    script = script.convert(['rain'], target_id='note', scene_id=second.scene_id,
                            field='background', text='仍在下雨。', destination='narrative',
                            method='inference', reason='延续', share=True)
    assert script.origins('rain') == (rows[1].fields['action'], rows[4].fields['action'])
    assert script.destinations(rows[2].line) == (knock,)
    assert [(item.target_id, item.scene_id, item.method) for item in script.destinations(rows[1].line)] == [
        ('rain', a.scene_id, 'paraphrase'), ('note', second.scene_id, 'inference')]


@pytest.mark.parametrize(('destination', 'reason'), [
    ('story_only', '背景'), ('manual_excluded', '作者删减'), ('duplicate', '重复备注'),
    ('unprocessed', '中断'), ('failed', '解析失败')])
def test_unconverted_text_has_a_reason_and_keeps_its_location(destination, reason):
    rows = parse('备注：雨')
    script = map_script(rows)
    key = script.entries[0].target_id
    script = script.dispose(key, destination, reason)
    item, = script.destinations(rows[0].line)
    assert (item.destination, item.reason, item.text) == (destination, reason, '')
    with pytest.raises(ValueError):
        script.dispose(key, destination, ' ')
    with pytest.raises(ValueError):
        script.dispose(key, 'scene', reason)


def test_manual_edit_retains_origin_and_manual_addition_needs_none():
    rows = parse('动作：敲 门')
    script = map_script(rows)
    key = script.entries[0].target_id
    script = script.convert([key], target_id=key, scene_id=None, field='action',
                            text='敲门', destination='scene', method='format', reason='去空格')
    script = script.edit(key, '敲门！')
    script = script.convert([], target_id='new', scene_id=None, field='action',
                            text='转身', destination='scene', method='manual', reason='作者新增')
    old, new = script.entries
    assert old.edited and old.text == '敲门！' and old.method == 'format'
    assert old.sources == (rows[0].fields['action'],)
    assert new.method == 'manual' and script.origins('new') == ()


def test_overlapping_annotations_count_once_but_repeated_body_is_rejected():
    rows = parse('场1\n甲：开门\n  快！\n动作：敲门\n动作：敲门')
    script = map_script(rows)
    assert script.body == tuple(row.line for row in rows)
    assert len(script.destinations(rows[1].fields['speaker'])) == 2
    assert script.destinations(rows[3].line)[0].target_id != script.destinations(rows[4].line)[0].target_id
    with pytest.raises(ValueError, match='重复'):
        map_script(rows + rows[3:4])


def test_conversion_rejects_missing_evidence_and_ambiguous_targets():
    script = map_script(parse('动作：起身'))
    key = script.entries[0].target_id
    for inputs, target, method in [([], 'new', 'inference'), ([], key, 'manual'),
                                   ([key], 'new', 'manual'), ([key], 'new', 'unknown')]:
        with pytest.raises(ValueError):
            script.convert(inputs, target_id=target, scene_id=None, field='action',
                           text='起身', destination='scene', method=method, reason='调整')


def test_conversion_rejects_invalid_dispositions_and_unknown_targets():
    script = map_script(parse('动作：起身'))
    key = script.entries[0].target_id
    with pytest.raises(KeyError):
        script.origins('missing')
    for destination, reason in [('failed', '理由'), ('merged', ''), ('unknown', '理由')]:
        with pytest.raises(ValueError):
            script.convert([key], target_id='new', scene_id=None, field='action',
                           text='起身', destination=destination, method='format', reason=reason)
