"""V1 独立判断手算。答案仅在评分端使用，未观察模型请求。"""
from dataclasses import replace

import pytest

from app.core.story_relations import Endpoint
from app.services.story_facts.coverage import Selection, check_coverage
from app.services.story_facts.relations import ChapterRelation, chapter_relation

from .story_scoring import Judgment, Rubric, score, score_stages

# 验收稿 v1，首句同处两项，第二句可独立支持甲。
TEXT = '甲乙共有表。甲是表主之一。'
A = Judgment(ChapterRelation('owns', '甲', '表', 'confirmed', ()), '当日', '现实', frozenset({(0, 6)}))
B = replace(A, value=replace(A.value, source='乙'))
OTHER = replace(A, evidence=frozenset({(6, 13)}))
HALF = replace(B, value=replace(B.value, qualifiers=(('share', '50%'),)))
JOINT = Rubric('v1', TEXT, (frozenset({A, OTHER}), frozenset({B})), excluded=frozenset({HALF}))


def shared_candidates(source):
    a, b, watch = Endpoint('甲', 'person'), Endpoint('乙', 'person'), Endpoint('表', 'object')
    first, last = Selection('一', source[:6]), Selection('二', source[6:])
    refs = check_coverage(source, {'一': (0, 6), '二': (6, 13)}, [first, last],
                          {'甲': [first], '乙': [first], '补证': [last]}).locations
    return [
        Judgment(link, '当日', '现实', frozenset(refs[key]))
        for key, link in [('甲', chapter_relation('owns', a, watch)),
                          ('乙', chapter_relation('owns', b, watch)),
                          ('补证', chapter_relation('owns', watch, a, reverse=True))]
    ]


def test_shared_annotation_and_equivalent_readings():
    candidates = shared_candidates(TEXT)
    result = score(JOINT, candidates + candidates)
    assert (result.extracted, result.correct, result.required, result.recalled) == (2, 2, 2, 2)
    assert result.precision == result.recall == 1


def test_candidate_only_changes():
    for wrong in (HALF, replace(B, time='翌日'), replace(B, layer='梦中'),
                  replace(B, evidence=OTHER.evidence), replace(B, value=replace(B.value, source='丙')),
                  replace(B, value=replace(B.value, source='表', target='乙'))):
        result = score(JOINT, [A, wrong])
        assert result.errors == {wrong}
        assert result.excluded == ({HALF} if wrong == HALF else set())
        assert result.missing == {frozenset({B})}
        assert result.precision == result.recall == 0.5


def test_source_only_and_stage_gaps():
    # 相同候选，只有首句变化。第二句仍只证明甲，另一位的身份未知。
    source = '甲与人共表。甲是表主之一。'
    unknown = replace(B, value=('表', '另一位所有者', '原文未说明'))
    pending = replace(unknown, value=('表', '另一位所有者', '待核对'))
    limited = Rubric('v2', source, (frozenset({A, OTHER}), frozenset({unknown, pending})),
                     excluded=frozenset({B}))
    candidates = shared_candidates(source)
    assert candidates == shared_candidates(TEXT)
    assert score(JOINT, candidates).recall == 1
    stages = score_stages(limited, {'首判': candidates, '程序检出': [], '自查': [A],
                                    '修正': [A, pending], '重读': [A, unknown]})
    assert stages['首判'].excluded == {B}
    assert stages['程序检出'].precision is None
    assert stages['程序检出'].recall == 0
    assert stages['自查'].recall == 0.5
    assert stages['额外复核'] is stages['采用'] is None
    assert stages['修正'].recall == stages['重读'].recall == 1
    # 调试稿独立，仅可选标注，留白不补造所有权。
    debug = Rubric('debug-1', '门开。', (), (frozenset({
        Judgment('门开', '清晨', '现实', frozenset({(0, 3)}))}),))
    assert score(debug, []).recall is None
    line = Selection('首句', '门开。')
    spans = check_coverage('门开。', {'首句': (0, 3)}, [line], {'动作': [line]}).locations
    result = score(debug, [Judgment('门开', '清晨', '现实', frozenset(spans['动作']))])
    assert result.correct == 1
    assert result.recalled == 0


def test_ambiguous_key_cannot_inflate_recall_or_hide_an_exclusion():
    for collision in (frozenset({A}), frozenset({HALF}), frozenset()):
        with pytest.raises(ValueError):
            replace(JOINT, required=(*JOINT.required, collision))
    with pytest.raises(ValueError):
        score_stages(JOINT, {'未知阶段': []})
