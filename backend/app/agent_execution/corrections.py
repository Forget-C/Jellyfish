"""按业务核实的诊断归属计轮。"""

from dataclasses import dataclass
from typing import Literal

from .evidence import Problem


@dataclass(frozen=True)
class Correction:
    """同一诊断的相关问题及修正原因，接续时沿用稳定标识。"""

    diagnosis_id: str
    kind: Literal["structure", "semantic"]
    problems: frozenset[Problem]

    def __post_init__(self):
        if (not isinstance(self.diagnosis_id, str) or not self.diagnosis_id.strip()
                or self.kind not in ("structure", "semantic") or not self.problems
                or not all(isinstance(item, Problem) for item in self.problems)):
            raise ValueError("须明确诊断、修正原因和关联问题")
