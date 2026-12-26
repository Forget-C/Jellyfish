"""按步骤或实际问题合并一轮探索。"""

from collections import defaultdict
from dataclasses import dataclass, field

from .admission import ExecutionFeedback
from .evidence import ExecutionProgress, Finding, Problem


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
class Exploration:
    """每个探索范围的连续无进展轮数。"""

    progress: ExecutionProgress = ExecutionProgress()
    reasons: dict[Problem | str, frozenset[str]] = field(default_factory=dict)
    misses: dict[Problem | str, int] = field(default_factory=dict)

    def observe(self, step: str, queries: tuple[Query, ...]) -> "Exploration":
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
        advanced = {f.problem for f in progress.gains}
        misses = self.misses.copy()
        for scope in active:
            misses[scope] = 0 if scope in advanced else misses.get(scope, 0) + 1
            reasons[scope].add("progress" if scope in advanced else "no_progress")
        return Exploration(progress, {k: frozenset(v) for k, v in reasons.items()}, misses)
