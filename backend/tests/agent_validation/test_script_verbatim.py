"""以合成稿和直接转换映射检查候选。"""

from dataclasses import replace

from app.services.structured_script.locations import locate_script_sources
from app.services.structured_script.mapping import map_script
from app.services.structured_script.shots import script_shots
from app.services.structured_script.structure import script_structure
from app.services.structured_script.verbatim import check_verbatim


def direct(source):
    rows = script_structure(source, allowed=[(0, len(source))])
    return map_script([line.row for line in script_shots(rows)])


def test_recover_original_speech_and_display_without_performance():
    source = '小方（耳语）：她呢？！\n画面文字：别走……'
    original = direct(source)
    result = check_verbatim(source, original, original)
    assert {item.field: item.original for item in result.preserved} == {
        'speaker': '小方', 'performance': '（耳语）', 'dialogue': '她呢？！', 'screen_text': '别走……'}


def test_report_each_changed_field_at_its_original_position():
    source = ('镜 01，至少 4 秒\n小方：她呢？！\n画面文字：2026年5月3日\n'
              '画面文字：50元\n动作：搬走3箱\n要求：禁止推镜')
    original = direct(source)
    revised = original
    for entry, value in zip(original.entries, (
            '02', '至少 40 秒', '小芳', '（耳语）她呢？', '2026年5月4日',
            '50美元', '搬走30箱', '推镜'), strict=True):
        revised = revised.edit(entry.target_id, value)
    report = check_verbatim(source, original, revised)
    assert not report.preserved
    assert [(x.original, x.entry.text) for x in report.differences] == [
        ('01', '02'), ('至少 4 秒', '至少 40 秒'), ('小方', '小芳'), ('她呢？！', '（耳语）她呢？'),
        ('2026年5月3日', '2026年5月4日'), ('50元', '50美元'), ('搬走3箱', '搬走30箱'), ('禁止推镜', '推镜')]
    assert report.differences[1].entry.sources[0].span == (5, 11)


def test_identical_words_do_not_hide_changed_speaker_or_origin():
    source = '甲：等等！\n乙：等等！'
    original = direct(source)
    speaker, first, _, second = original.entries
    revised = original.edit(speaker.target_id, '乙')
    revised = replace(revised, entries=(
        revised.entries[0], replace(first, sources=second.sources), *revised.entries[2:]))
    report = check_verbatim(source, original, revised)
    assert [(x.field, x.reason) for x in report.differences] == [
        ('speaker', 'text'), ('dialogue', 'reference')]
    assert report.differences[1].baseline.sources[0].span == (2, 5)
    assert report.differences[1].entry.sources[0].span == (8, 11)


def test_missing_and_unverified_are_distinct():
    source = '画面文字：下雨\n雨声。\n动作：撑伞'
    original = direct(source)
    revised = original.convert(
        [original.entries[-1].target_id], target_id='guess', scene_id=None,
        field='action', text='他怕雨', destination='scene', method='inference', reason='推测动机')
    revised = replace(revised, entries=revised.entries[1:])
    report = check_verbatim(source, original, revised)
    assert [(x.original, x.reason) for x in report.differences] == [
        ('下雨', 'missing'), ('撑伞', 'text')]
    assert [(x.field, x.reason) for x in report.unverified] == [
        ('line', 'review'), ('action', 'inference')]


def test_stale_source_and_ambiguous_reference_are_never_reassigned():
    source = '甲：等等！\n乙：等等！'
    original = direct(source)
    report = check_verbatim(source + '\n等等！', original, original)
    assert not report.preserved and not report.differences
    assert all(x.reason == 'unlocated' and x.original is None for x in report.unverified)


def test_ambiguous_candidate_quote_and_manual_addition_need_review():
    source = '甲：等等！\n乙：等等！'
    original = direct(source)
    ambiguous, = locate_script_sources(source, ['等等！'], allowed=[(0, len(source))])
    speaker, first, *rest = original.entries
    revised = replace(original, entries=(speaker, replace(first, sources=(ambiguous,)), *rest))
    revised = revised.convert([], target_id='extra', field='action', scene_id=None,
                              text='追上去', method='manual', destination='scene', reason='补充动作')
    report = check_verbatim(source, original, revised)
    assert [(x.entry.target_id, x.reason) for x in report.unverified] == [
        (first.target_id, 'unlocated'), ('extra', 'manual')]


def test_inference_cannot_hide_changed_measurement_or_qualifier():
    source = '动作：搬走3箱\n镜 01，至少 4 秒'
    original = direct(source)
    action, _, duration = original.entries
    revised = original.convert([action.target_id], target_id='derived', scene_id=None,
                               field='action', text='搬走3袋', destination='scene',
                               method='inference', reason='猜测包装')
    revised = revised.edit(duration.target_id, '4 秒')
    report = check_verbatim(source, original, revised)
    assert [(x.original, x.entry.text) for x in report.differences] == [
        ('搬走3箱', '搬走3袋'), ('至少 4 秒', '4 秒')]
    assert [x.reason for x in report.unverified] == ['inference']


def test_merged_speaker_cannot_confirm_two_targets_by_shared_origin():
    source = '甲：走\n  快走'
    original = direct(source)
    speakers = [item.target_id for item in original.entries if item.field == 'speaker']
    candidate = original.convert(speakers, target_id='merged', scene_id=None, field='speaker',
                                 text='甲', destination='merged', method='format', reason='合并说话人')
    report = check_verbatim(source, original, candidate)
    assert [check.original for check in report.preserved] == ['走', '快走']
    assert not report.differences
    assert [check.baseline.target_id for check in report.unverified if check.baseline] == speakers
    assert [check.entry.target_id for check in report.unverified if check.entry] == ['merged']
