"""固定来源、材料用途及依赖它的业务步骤。"""

from collections.abc import Callable
from dataclasses import dataclass

from app import agent_execution as ae


@dataclass(frozen=True)
class Source:
    """由业务固定的来源。位置精确标识获准片段，全文也须单独声明。"""

    object_ref: str
    owner: str
    revision: str
    basis: str
    location: str


@dataclass(frozen=True)
class Material:
    """宿主按实际来源查回元数据，延迟加载该固定位置的正文。"""

    source: Source
    load: Callable[[], str]
    kind: str = "source"
    origin: ae.ExecutionContext | None = None
    adoption: ae.AdoptionReceipt | None = None

    def rejection(self, purpose: str) -> str | None:
        """业务按固定来源查回原载体及回执。复用不构成本操作的新采用。"""
        if self.kind == purpose and purpose in {"source", "check", "progress", "execution_receipt", "todo"}:
            return None
        if self.kind == "candidate" and purpose == "collaboration":
            return None
        if self.kind not in {"candidate", "formal"} or purpose != "formal":
            return "purpose_mismatch"
        origin, receipt = self.origin, self.adoption
        if not origin or not isinstance(receipt, ae.AdoptionReceipt):
            return "adoption_required"
        if (receipt.scope != self.source.object_ref or receipt.scope not in origin.scope
                or self.source.basis != origin.basis or not receipt.matches(origin, self.source.revision)):
            return "adoption_required"
        return None


@dataclass(frozen=True)
class MaterialUse:
    """本次实际读取的原始资料及获准用途。"""

    source: Source
    kind: str
    purpose: str
    adoption: ae.AdoptionReceipt | None


@dataclass(frozen=True)
class Step:
    """业务核实的步骤与对象成果引用。"""

    name: str
    object_ref: str
    result_ref: str
    task_id: str | None = None
    source: Source | None = None
    purpose: str = "source"
