"""按业务给出的稳定问题与事实引用核对进展。"""

from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from .admission import ExecutionFeedback


@dataclass(frozen=True)
class Problem:
    """同一目标和依据下，以业务对象、位置、性质和依赖定位问题。"""

    goal: str
    object_ref: str
    location: str
    nature: str
    basis: str
    dependencies: frozenset[str] = frozenset()


@dataclass(frozen=True)
class HumanAnswer:
    """业务已核实来源的人工决定，meaning 是明确答复的稳定引用。"""

    problem: Problem
    kind: Literal["answer", "negative", "unknown", "refuse", "defer", "abandon"]
    meaning: str = ""


@dataclass(frozen=True)
class Search:
    """空查是否查完获准范围并确实缩小必要范围。"""

    complete: bool
    authorized: bool
    narrows: bool


@dataclass(frozen=True)
class Finding:
    """业务提供的专业核验结论，meaning 是稳定语义引用，label 仅展示。"""

    problem: Problem
    kind: Literal[
        "effective_decision", "dependency_released",
        "failure", "diagnosis", "obtained", "delivered", "judged", "resolved", "reread",
        "empty", "exclusion", "counterevidence", "coverage", "narrowed", "verified_result",
    ]
    meaning: str = ""
    search: Search | None = None
    reliable: bool = True
    label: str = field(default="", compare=False)


@dataclass(frozen=True)
class ExecutionProgress:
    """累计有效事实、本轮新增事实及尚未解决的问题。"""

    facts: frozenset[Finding] = frozenset()
    gains: frozenset[Finding] = frozenset()
    unresolved: frozenset[Problem] = frozenset()
    neutral: frozenset[Problem] = frozenset()

    answers: frozenset[HumanAnswer] = frozenset()

    @property
    def awaiting_delivery(self) -> frozenset[Finding]:
        """仍需送达的材料以原取得位置保留。"""
        return frozenset(
            f for f in self.facts
            if f.kind == "obtained" and replace(f, kind="delivered") not in self.facts
        )

    def observe(self, feedback: "ExecutionFeedback") -> "ExecutionProgress":
        """一次合并业务反馈中的所有问题，不据诊断推断解决。"""
        active = {f for f in feedback.findings if f.kind != "reread"}
        accepted = set()
        for finding in active:
            if finding.reliable is not True:
                continue
            if finding.kind in ("diagnosis", "resolved"):
                accepted.add(Finding(finding.problem, finding.kind))
            elif finding.meaning.strip():
                if finding.kind == "empty":
                    search = finding.search
                    if (search and search.complete is True and search.authorized is True
                            and search.narrows is True):
                        accepted.add(replace(finding, kind="exclusion", search=None))
                elif finding.kind == "dependency_released":
                    if finding.meaning in finding.problem.dependencies:
                        accepted.add(replace(finding, search=None))
                elif finding.kind in (
                    "effective_decision",
                    "obtained", "delivered", "judged", "exclusion", "counterevidence",
                    "coverage", "narrowed", "verified_result",
                ):
                    accepted.add(replace(finding, search=None))
        facts = self.facts | accepted
        # 旧材料重放不撤销解决结论。再次确诊仍是当前缺口，即使同一位置已诊断过。
        gains = facts - self.facts
        known = {f.problem for f in self.facts if f.kind == "resolved"}
        pending = self.unresolved | {f.problem for f in gains}
        pending |= {f.problem for f in active if f.problem not in known or f.kind in ("failure", "diagnosis")}
        solved = {f.problem for f in accepted if f.kind == "resolved"}
        neutral = frozenset(f.problem for f in feedback.findings) - {f.problem for f in active}
        return ExecutionProgress(facts, gains, pending - solved, neutral, self.answers)
