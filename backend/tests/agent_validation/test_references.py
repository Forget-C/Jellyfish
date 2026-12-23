import json

import pytest

from app.core.contracts.source_analysis import AnalysisInput
from app.services.directing.errors import DirectingOutputError

from .handover import passage, validate


def test_distinct_references():
    result = read(sample())
    first, second = result.mentions
    assert [(m.start, m.end, m.excerpt, m.name) for m in result.mentions] == [
        (0, 2, '师傅', '林渡'), (9, 11, '师傅', '阿旧')]
    assert first.identity_id != second.identity_id
    assert [(r['start'], r['end'], r['excerpt'], r['targets'], r['certainty'], r['evidence'])
            for r in result.references] == [
        (5, 6, '他', [first.identity_id], '已确定', [dict(start=0, end=4, excerpt='师傅林渡')]),
        (14, 15, '他', [second.identity_id], '已确定', [dict(start=9, end=13, excerpt='师傅阿旧')])]


def sample():
    item = passage('师傅林渡，他开门。师傅阿旧，他关门。', '林渡开门，阿旧关门')
    item['mentions'] = [dict(excerpt='师傅', kind='称谓', name=name) for name in ('林渡', '阿旧')]
    item['references'] = [
        dict(excerpt='他', role='动作主体', occurrence=n, targets=[n], certainty='已确定',
             evidence=[quote], reason='同句前置称谓与姓名')
        for n, quote in [(1, '师傅林渡'), (2, '师傅阿旧')]]
    return item


def read(item):
    basis = AnalysisInput(raw_text='师傅林渡，他开门。师傅阿旧，他关门。', identities=[],
                          classifications=[], explanations=[], decisions=[])
    print('无模型，无预置身份、成果与决定，未验证任务或写回。原文', basis.raw_text, '候选', item)
    result = validate(basis, json.dumps(dict(classifications=[item]), ensure_ascii=False))
    print('现行契约接受，未验证语义消歧', result.mentions, result.references)
    return result


@pytest.mark.parametrize('occurrence', [2, 1], ids=['second', 'wrong_position'])
def test_closing_action(occurrence):
    item = closing_action(occurrence=occurrence)
    result = read(item)
    ref, = result.references
    print('关门应为第二处他 [14,15)，依据师傅阿旧。第一处 [5,6) 属林渡，错位仅人工发现')
    assert (ref['start'], ref['end']) == {2: (14, 15), 1: (5, 6)}[occurrence]
    assert ref['targets'] == [result.mentions[1].identity_id]
    assert ref['evidence'] == [dict(start=9, end=13, excerpt='师傅阿旧')]


def closing_action(**changes):
    item = sample()
    item['references'] = [dict(item['references'][1], **changes)]
    return item


def test_ambiguous_evidence():
    rejected(closing_action(evidence=['师傅']), '师傅重复且依据未标次数，不能核实引用哪一处')


def rejected(item, reason):
    print('人工预期拒绝', reason)
    with pytest.raises(DirectingOutputError) as error:
        read(item)
    print('契约拒绝，原因由单项对照推断', error.value)


@pytest.mark.parametrize('certainty', ['已确定', '未知', '有意留白'], ids=['confirmed', 'unknown', 'withheld'])
def test_empty_targets(certainty):
    item = closing_action(certainty=certainty, targets=[])
    if certainty == '已确定':
        rejected(item, '已确定的指代必须有目标')
        return
    result = read(item)
    ref, = result.references
    print('未知和有意留白允许空目标，仅验证未决表示，不据此判断应否留白')
    assert (ref['start'], ref['end'], ref['certainty'], ref['targets']) == (14, 15, certainty, [])


def test_unlinked_mentions():
    item = sample()
    item['references'] = []
    result = read(item)
    assert not result.references
    assert [(m.start, m.target, m.evidence) for m in result.mentions] == [(0, None, None), (9, None, None)]
    print('原文提及可不关联既有身份，契约生成的局部编号不能证明身份归属。未提供指代，无法核实两处他')


def test_only_the_reference_using_the_changed_chapter_note_requires_review():
    from types import SimpleNamespace
    from app.services.chapters.history import review_references

    item = sample()
    note = dict(id='names', text='师傅是尊称', excerpt='')
    basis = AnalysisInput(raw_text=item['excerpt'], identities=[], classifications=[], explanations=[note], decisions=[])
    first, second = item['references']
    first['explanation_ids'] = ['names']
    second['explanation_ids'] = []
    result = validate(basis, json.dumps(dict(classifications=[item])))
    chapter = SimpleNamespace(raw_text=basis.raw_text, source_identities=[], source_explanations=[note])
    for notes in ([dict(note, text='师傅是昵称')], []):
        affected, independent = review_references(chapter, dict(source_explanations=notes),
                                                  dict(references=result.references))
        assert affected['needs_review'] and affected['start'] == 5
        assert not independent.get('needs_review') and independent['start'] == 14
    first['explanation_ids'] = ['unknown']
    with pytest.raises(DirectingOutputError):
        validate(basis, json.dumps(dict(classifications=[item])))
