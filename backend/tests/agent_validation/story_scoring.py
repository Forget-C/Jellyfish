"""仅供验证端对人工核对的独立判断复算，不解释原文。"""
from collections.abc import Hashable, Iterable
from dataclasses import dataclass


@dataclass(frozen=True)
class Judgment:
    """value 使用业务规范值，含对象、方向及限定。依据须包含能区分出处的位置。"""

    value: Hashable
    time: str
    layer: str
    evidence: frozenset[Hashable]


@dataclass(frozen=True)
class Rubric:
    """每组是同一判断在指定版本和范围内可接受的完整答案。"""

    version: str
    scope: str
    required: tuple[frozenset[Judgment], ...]
    optional: tuple[frozenset[Judgment], ...] = ()
    excluded: frozenset[Judgment] = frozenset()

    def __post_init__(self):
        seen = set(self.excluded)
        for group in self.required + self.optional:
            if not group or seen.intersection(group):
                raise ValueError("答案组为空、重叠或包含排除项")
            seen.update(group)


@dataclass(frozen=True)
class Score:
    """保留命中、漏提和误提明细以便逐阶段复查。"""

    hits: frozenset[frozenset[Judgment]]
    missing: frozenset[frozenset[Judgment]]
    errors: frozenset[Judgment]
    recalled: int
    excluded: frozenset[Judgment]

    @property
    def correct(self):
        return len(self.hits)

    @property
    def extracted(self):
        return self.correct + len(self.errors)

    @property
    def required(self):
        return self.recalled + len(self.missing)

    @property
    def precision(self):
        return self.correct / self.extracted if self.extracted else None

    @property
    def recall(self):
        return self.recalled / self.required if self.required else None


def score(rubric: Rubric, candidates: Iterable[Judgment]) -> Score:
    """在冻结范围内按等价组计一次，范围外的答案逐项计错。"""
    remaining = set(candidates)
    hits = set()
    for group in rubric.required + rubric.optional:
        if remaining.intersection(group):
            hits.add(group)
            remaining.difference_update(group)
    missing = frozenset(rubric.required).difference(hits)
    return Score(frozenset(hits), missing, frozenset(remaining),
                 len(rubric.required) - len(missing), rubric.excluded.intersection(remaining))


def score_stages(rubric: Rubric, stages: dict[str, Iterable[Judgment]]) -> dict[str, Score | None]:
    """按各阶段实际留下的候选快照复算。空快照有证据，缺席阶段无证据。"""
    names = ('首判', '程序检出', '自查', '额外复核', '修正', '采用', '重读')
    if stages.keys() - set(names):
        raise ValueError("未知评分阶段")
    return {name: score(rubric, stages[name]) if name in stages else None for name in names}


@dataclass(frozen=True)
class Diagnosis:
    """仅对有记录的标记和交付做比较，不从缺项反推复核动作。"""

    initial: Score
    delivered: Score
    false_alarms: frozenset[frozenset[Judgment]]
    detected: frozenset[Judgment]
    missed: frozenset[Judgment]

    @property
    def new_errors(self):
        return self.delivered.errors - self.initial.errors

    @property
    def unchanged_errors(self):
        return self.delivered.errors & self.initial.errors

    @property
    def retained(self):
        return self.initial.hits & self.delivered.hits

    @property
    def recovered(self):
        return self.initial.missing & self.delivered.hits


def diagnose(rubric: Rubric, candidates: Iterable[Judgment], *,
             flagged: Iterable[Judgment], delivered: Iterable[Judgment]) -> Diagnosis:
    """flagged 是本次检查拦下的首判项，delivered 是后续独立快照。"""
    candidates, flagged = set(candidates), set(flagged)
    if not flagged <= candidates:
        raise ValueError("拦截项未出现在首判中")
    initial = score(rubric, candidates)
    alerts = score(rubric, flagged)
    return Diagnosis(initial, score(rubric, delivered), alerts.hits,
                     alerts.errors, initial.errors - alerts.errors)
