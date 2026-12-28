"""按步骤或实际问题合并一轮探索。"""

from collections import defaultdict
from dataclasses import dataclass, field, replace

from .admission import ExecutionFeedback
from .evidence import ExecutionProgress, Finding, Problem


_REASSESSMENT_KINDS = ("obtained", "counterevidence", "effective_decision", "dependency_released")


@dataclass(frozen=True)
class Query:
    """一次查询的业务反馈，未明确问题时归当前步骤。"""

    problem: Problem | None = None
    findings: tuple[Finding, ...] = ()
    error: str = ""

    def __post_init__(self):
        if self.error not in ("", "invalid_parameters", "ineligible", "service_failure"):
            raise ValueError("未知查询错误")


@dataclass(frozen=True)
class Judgment:
    """业务核对后的关联候选组合、诊断及处理方式，均为稳定语义引用。"""

    candidate: str
    diagnosis: str
    method: str

    def __post_init__(self):
        if not all(isinstance(v, str) and v.strip() for v in (self.candidate, self.diagnosis, self.method)):
            raise ValueError("判断组合须含候选、诊断及处理方式")

    def repetition(self, prior: tuple["Judgment", ...], alternative: bool) -> str | None:
        """忽略展示名称，区分连续重复和离开后回到旧判断。"""
        state = self.candidate, self.diagnosis
        states = [(j.candidate, j.diagnosis) for j in prior]
        if state in states and state != states[-1]:
            return "judgment_cycle"
        if prior and self == prior[-1] and not alternative:
            return "no_progress"
        return None


@dataclass(frozen=True)
class Exploration:
    """每个探索范围的连续无进展轮数。"""

    progress: ExecutionProgress = ExecutionProgress()
    reasons: dict[Problem | str, frozenset[str]] = field(default_factory=dict)
    misses: dict[Problem | str, int] = field(default_factory=dict)

    pending: frozenset[Finding] = frozenset()
    limits: dict[Problem | str, int] = field(default_factory=dict)
    history: dict[Problem | str, tuple[Judgment, ...]] = field(default_factory=dict)
    stopped: dict[Problem | str, str] = field(default_factory=dict)

    current_step: str | None = None

    def __post_init__(self):
        if any(not isinstance(n, int) or isinstance(n, bool) or n <= 0 for n in self.limits.values()):
            raise ValueError("探索轮数上限须为正整数")

    def stop_reason(self, scope: Problem | str, *, alternative: bool = False) -> str | None:
        """仅核对局部探索，仍需另核本次动作的授权和资源。"""
        if scope in self.stopped:
            return self.stopped[scope]
        if self.misses.get(scope) and alternative is not True:
            return "no_progress"
        return None

    def observe(
        self, step: str, queries: tuple[Query, ...], *,
        judgments: dict[Problem | str, Judgment] | None = None,
        alternatives: frozenset[Problem | str] = frozenset(),
    ) -> "Exploration":
        """调用由 record_call 分别计量，此处一次接收完整一轮。"""
        if not isinstance(step, str) or not step.strip():
            raise ValueError("须提供当前目标、步骤或必要范围引用")
        reasons = defaultdict(set)
        active = set()
        findings = []
        for query in queries:
            scope = query.problem or step
            if query.error:
                reasons[scope].add(query.error)
                continue
            findings.extend(query.findings)
            if not query.findings or any(f.kind != "reread" for f in query.findings):
                active.add(scope)
            for finding in query.findings:
                if finding.kind == "reread":
                    reasons[finding.problem].add("reread")
                else:
                    active.add(finding.problem)

        progress = self.progress.observe(ExecutionFeedback(frozenset(), findings=tuple(findings)))
        pending = self.pending.union(f for f in progress.gains if f.problem in self.stopped)
        advanced = {f.problem for f in progress.gains}
        changed = {f.problem for f in progress.gains if f.kind in _REASSESSMENT_KINDS}
        misses = self.misses.copy()
        history = self.history.copy()
        stopped = self.stopped.copy()
        for scope in active - stopped.keys():
            misses[scope] = 0 if scope in advanced else misses.get(scope, 0) + 1
            reasons[scope].add("progress" if scope in advanced else "no_progress")
            # 同一判断仅在依据不变时算重复。已停问题仍须经 reassess 核准。
            if scope in changed:
                history.pop(scope, None)
            judgment = (judgments or {}).get(scope)
            if judgment:
                prior = history.get(scope, ())
                repeated = judgment.repetition(prior, scope in alternatives)
                history[scope] = (*prior, judgment)
                if repeated:
                    stopped[scope] = repeated
                    continue
            if misses[scope] >= self.limits.get(scope, 2):
                stopped[scope] = "no_progress"
        return replace(self, progress=progress, reasons={k: frozenset(v) for k, v in reasons.items()},
                       current_step=step, misses=misses, stopped=stopped, history=history, pending=pending)

    def reassess(
        self, finding: Finding, *, authorized: bool, within_limits: bool, terminal: bool,
    ) -> "Exploration":
        """只解除局部停因。业务须重核资格与范围、时间与各层预算和固定限制。"""
        problem = finding.problem
        if (terminal is not False or authorized is not True or within_limits is not True
                or problem not in self.stopped):
            return self
        if finding.kind not in _REASSESSMENT_KINDS:
            return self
        progress = self.progress.observe(ExecutionFeedback(frozenset(), findings=(finding,)))
        if not progress.gains and replace(finding, search=None) not in self.pending:
            return self
        stopped = self.stopped.copy()
        del stopped[problem]
        return replace(
            self, progress=progress, stopped=stopped, misses=self.misses | {problem: 0},
            history=self.history | {problem: ()}, reasons={problem: frozenset({"reassess"})},
            pending=frozenset(f for f in self.pending if f.problem != problem),
        )
