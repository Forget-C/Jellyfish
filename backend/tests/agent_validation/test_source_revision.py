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


@pytest.mark.parametrize('punctuation', ['', '。'])
def test_remove_restatement_keeps_self_supported_name_but_not_external_evidence(punctuation):
    line = '名单列明林渡任顾问'
    before = line + '。\n旁白复述名单。'
    quote = line + punctuation
    person = dict(start=4, end=6, excerpt='林渡', targets=['p'])
    local = dict(start=0, end=len(quote), excerpt=quote)
    external = dict(start=len(line) + 2, end=len(before), excerpt='旁白复述名单。')
    data = dict(identity_reading=dict(identities=[dict(id='p', name='林渡', start=4, end=6, excerpt='林渡')]),
                references=[dict(person, evidence=[local]), dict(person, evidence=[external])])
    kept, lost = relocate(data, before, line + '。')['references']
    assert not kept.get('needs_review')
    assert lost['needs_review']
    assert relocate(data, before, '名单列明林渡不任顾问。')['references'][0]['needs_review']


def test_explicit_name_still_checks_preceding_context_and_same_name_conflicts():
    sentence = '林渡任顾问。'
    before = '档案记载。' + sentence + '\n旁白复述。'
    start = before.index('林渡')
    identity = dict(id='p', name='林渡', start=start, end=start + 2, excerpt='林渡')
    ref = dict(start=start, end=start + 2, excerpt='林渡', targets=['p'],
               evidence=[dict(start=start, end=start + len(sentence), excerpt=sentence)])
    data = dict(identity_reading=dict(identities=[identity]), references=[ref])
    assert relocate(data, before, before.replace('档案记载', '以下是假设'))['references'][0]['needs_review']
    data['identity_reading']['identities'].append(dict(identity, id='q'))
    assert relocate(data, before, before.splitlines()[0])['references'][0]['needs_review']


def test_delete_separate_end_date_keeps_earlier_direct_reference():
    line = '林渡任甲厂顾问。'
    date = '首次离职日期为2024年1月4日。'
    later = '后来另有安排。'
    before = '\n'.join([line, date, later])
    identity = dict(id='p', name='林渡', start=0, end=2, excerpt='林渡')
    mention = dict(start=0, end=2, excerpt='林渡', targets=['p'],
                   evidence=[dict(start=0, end=len(line), excerpt=line)])
    data = dict(identity_reading=dict(identities=[identity]), references=[mention])
    assert not relocate(data, before, line + '\n' + later)['references'][0].get('needs_review')
    assert relocate(data, before, line + '\n更正：林渡未曾任职。')['references'][0]['needs_review']


@pytest.mark.parametrize('suffix', ['', '\n后来另有安排。'])
def test_duplicate_line_deletion_cannot_identify_surviving_reference(suffix):
    line = '林渡任甲厂顾问。'
    identity = dict(id='p', name='林渡', start=0, end=2, excerpt='林渡')
    mention = dict(start=0, end=2, excerpt='林渡', targets=['p'],
                   evidence=[dict(start=0, end=len(line), excerpt=line)])
    data = dict(identity_reading=dict(identities=[identity]), references=[mention])
    moved = relocate(data, line + '\n' + line + suffix, line + suffix)
    assert moved['references'][0]['needs_review']
