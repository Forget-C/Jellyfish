"""对冻结的身份出处分组复算。只在验证端接收人工标注，不参与任务执行。"""
from dataclasses import dataclass

from .story_scoring import Score, score


@dataclass(frozen=True)
class Assessment:
    score: Score
    omitted: frozenset[int]
    merged: frozenset[frozenset[int]]
    split: frozenset[frozenset[int]]


def evaluate(rubric, candidates):
    """value 为一项身份的必辨原文起点集合。等价答案可以有不同证明，分组须一致。"""
    required = set()
    origins = set()
    for group in rubric.required:
        anchors, = {item.value for item in group}
        if not anchors or origins.intersection(anchors):
            raise ValueError('必辨位置为空或重叠')
        required.add(anchors)
        origins.update(anchors)
    answers = tuple(candidates)
    found = {item.value for item in answers}
    omitted = frozenset(origins.difference(*found))
    merged = frozenset(row for row in found if sum(bool(row & g) for g in required) > 1)
    split = frozenset(g for g in required if sum(bool(row & g) for row in found) > 1)
    return Assessment(score(rubric, answers), omitted, merged, split)


def replay(raw, initial, revision=None):
    """仅回放本合成样本的追加比较，按公开身份契约重新定位。"""
    from app.core.contracts.source_analysis import AnalysisInput
    from app.services.chapters.identity_reading import Roster, verify_roster
    from app.services.story_facts.source_units import source_units

    inputs = AnalysisInput(raw_text=raw, explanations=[], classifications=[], decisions=[],
                           identities=[], authorized=[[0, len(raw)]])
    roster = Roster.model_validate(initial)
    if revision:
        roster = Roster(identities=roster.identities, comparisons=roster.comparisons + revision['comparisons'])
    return verify_roster(inputs, list(source_units(raw).values()), roster)


def from_reading(raw, reading):
    """本对照中每个称谓都是一个待归组位置，反证约束两端。"""
    from .story_scoring import Judgment

    def position(row):
        start, end = row['start'], row['end']
        if not 0 <= start < end <= len(raw) or raw[start:end] != row['excerpt']:
            raise ValueError('出处与原文不符')
        return start

    for row in reading['identities']:
        anchors = frozenset(position(item) for item in (row, *row.get('aliases', [])))
        evidence = set()
        for link in reading.get('comparisons', []):
            pair = frozenset(position(link[key]) for key in ('left', 'right'))
            if anchors & pair:
                evidence.add((link['status'], pair, position(link), link['excerpt']))
        yield Judgment(anchors, '现在', '现实', frozenset(evidence))
