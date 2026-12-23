"""V1 独立判断手算。答案仅在评分端使用，未观察模型请求。"""
from dataclasses import replace

import pytest

from app.core.story_relations import Endpoint
from app.services.story_facts.coverage import Selection, check_coverage
from app.services.story_facts.relations import ChapterRelation, chapter_relation

from .story_scoring import Judgment, Rubric, diagnose, score, score_stages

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
    assert score(debug, []).precision is score(debug, []).recall is None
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


def test_deferred_ownership_is_not_a_correction():
    result = diagnose(JOINT, [A, HALF], flagged=[A, HALF], delivered=[])
    assert result.false_alarms == {frozenset({A, OTHER})}
    assert result.detected == {HALF}
    assert result.missed == set()
    assert result.delivered.errors == set()
    assert result.delivered.recall == 0
    assert result.delivered.precision is None


def test_unrelated_alert_cannot_count_as_a_detection():
    with pytest.raises(ValueError, match='首判'):
        diagnose(JOINT, [A], flagged=[HALF], delivered=[A])


def glasses_candidate(subject):
    """仅从合成稿及给定候选投影交接、认知和归属，不向候选注入评分表。"""
    from .handover import inputs
    from .story_handover import story_candidate

    basis = inputs(preset=True)
    rows = story_candidate()['classifications']
    event = rows[1]['events'][0]
    link, = event['relations']
    link['subject'] = subject
    names = {row['ref']: row['name'] for row in event['participants']}
    assert set(names.values()) == {row['name'] for row in basis.identities}

    def read(row, value):
        text = row['excerpt']
        start = basis.raw_text.index(text)
        item, = row['events']
        return Judgment(value, item['story_time'], item['layer'], frozenset({(start, start + len(text))}))

    belief, = rows[2]['events'][0]['beliefs']
    return [
        read(rows[1], event['action']),
        read(rows[2], (belief['character'], belief['belief'])),
        read(rows[1], (names[link['subject']], link['kind'], names[link['target']], link['status'])),
    ]


ACTION = Judgment('林渡递眼镜给阿旧', '现在', '现实', frozenset({(8, 22)}))
MISTAKE = Judgment(('阿旧', '眼镜属于林渡'), '现在', '现实', frozenset({(22, 34)}))
OWNER = replace(ACTION, value=('工程师', 'owns', '眼镜', '成立'))
LIN = replace(OWNER, value=('林渡', 'owns', '眼镜', '成立'))
JIU = replace(OWNER, value=('阿旧', 'owns', '眼镜', '成立'))
GLASSES = Rubric('S02c-32', '交接与误认', tuple(frozenset({j}) for j in (ACTION, MISTAKE, OWNER)),
                 excluded=frozenset({LIN, JIU}))


def test_wrong_replacement_is_a_new_error_and_still_misses_owner():
    first = glasses_candidate('lin')
    result = diagnose(GLASSES, first, flagged=[], delivered=glasses_candidate('jiu'))
    assert result.missed == {LIN}
    assert result.new_errors == result.delivered.excluded == {JIU}
    assert result.unchanged_errors == set()
    assert result.recovered == set()
    assert result.delivered.missing == {frozenset({OWNER})}
    assert result.delivered.precision == result.delivered.recall == 2 / 3


def test_only_restoring_owner_recovers_the_missing_fact():
    first = glasses_candidate('lin')
    fixed = glasses_candidate('eng')
    # 合成阶段快照，不代表真实执行记录。
    stages = score_stages(GLASSES, {'首判': first, '程序检出': first, '自查': first,
                                    '额外复核': first[:2], '修正': fixed, '采用': fixed, '重读': fixed})
    assert stages['首判'].excluded == stages['程序检出'].errors == stages['自查'].errors == {LIN}
    assert stages['额外复核'].hits == {frozenset({ACTION}), frozenset({MISTAKE})}
    assert stages['额外复核'].precision == 1
    assert stages['额外复核'].recall == 2 / 3
    corrected = diagnose(GLASSES, first, flagged=first[2:], delivered=fixed)
    assert corrected.delivered == stages['修正'] == stages['采用'] == stages['重读']
    assert corrected.delivered.precision == corrected.delivered.recall == 1
    assert corrected.recovered == {frozenset({OWNER})}
    assert diagnose(GLASSES, first, flagged=[], delivered=first).unchanged_errors == {LIN}


def test_correct_owner_on_hold_loses_delivery_but_preserves_independent_judgments():
    first = glasses_candidate('eng')
    result = diagnose(GLASSES, first, flagged=first[2:], delivered=first[:2])
    assert result.false_alarms == result.delivered.missing == {frozenset({OWNER})}
    assert result.retained == {frozenset({ACTION}), frozenset({MISTAKE})}
    assert result.delivered.excluded == set()
    assert result.delivered.recall == 2 / 3


def test_repeat_occurrences_share_words_but_not_positions():
    repeated = replace(ACTION, evidence=frozenset({(22, 36)}))
    twice = Rubric('重复稿', '工程师在车间外。' + '林渡把工程师的眼镜递给阿旧。' * 2,
                   (frozenset({ACTION}), frozenset({repeated})))
    assert score(twice, [ACTION, ACTION]).recall == 0.5
    assert score(twice, [ACTION, repeated]).recall == 1
