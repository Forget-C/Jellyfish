"""依据变化只重核实际依赖的工作，业务负责给出当前一致性事实。"""

from dataclasses import dataclass, replace
from typing import Literal

from .admission import ExecutionContext, ExecutionDecision
from .eligibility import Eligibility, check_eligibility
from .evidence import Finding


@dataclass(frozen=True)
class AdoptionReceipt:
    """业务核实的正式采用回执。after 只更新该生效单位的依据。"""

    operation_id: str
    carrier: str
    carrier_id: str
    scope: str
    before: str
    after: str
    receipt_id: str

    def matches(self, context: ExecutionContext, revision: str | None) -> bool:
        """按原载体、操作和变更前后版本识别本次采用。"""
        return self.belongs_to(context) and self.after == revision

    def belongs_to(self, context: ExecutionContext) -> bool:
        """核对已生效记录的归属，不据此判断当前版本。"""
        if not self.receipt_id.strip() or not self.after.strip():
            return False
        return (
            self.operation_id == context.operation_id and self.carrier == context.carrier
            and self.carrier_id == context.carrier_id
            and self.before == context.basis
        )


@dataclass(frozen=True)
class ModelCheck:
    """只给出型号与服务配置核对结果，无需传递凭据内容。"""

    expected: str
    current: str
    enabled: bool | None
    credentials_changed: bool = False
    service_matches: bool | None = None
    config_matches: bool | None = None

    def restriction(self) -> tuple[str, str] | None:
        """型号变化需确认新依据，单纯轮换凭据仅重核服务归属与配置。"""
        if self.enabled is False:
            return "stop", "model_disabled"
        if self.enabled is not True or not self.current.strip():
            return "verify", "model_unavailable"
        if self.expected != self.current:
            return "verify", "model_changed"
        if self.credentials_changed is not False:
            if self.service_matches is not True:
                return "verify", "service_unverified"
            if self.config_matches is not True:
                return "verify", "config_unverified"
        return None


@dataclass(frozen=True, kw_only=True)
class BasisCheck:
    """changed 包括必要材料、决定或引用失效。问题以 object_ref 对应范围。"""

    version_current: bool | None
    references_current: bool | None
    model: ModelCheck | None = None
    source: Literal["formal", "draft"] = "formal"
    human_edits: frozenset[str] = frozenset()
    revision: str | None = None
    receipt: AdoptionReceipt | None = None
    terminal: bool = False
    deleted: frozenset[str] = frozenset()
    changed: frozenset[str] = frozenset()


@dataclass(frozen=True)
class BasisReview:
    """保留未受影响的进展，另列失效的已验成果。"""

    decision: ExecutionDecision
    regressions: frozenset[Finding] = frozenset()
    adopted: AdoptionReceipt | None = None


def check_basis(
    accepted: ExecutionDecision,
    action: Literal["read", "write", "dispatch"],
    eligibility: Eligibility,
    facts: BasisCheck,
) -> BasisReview:
    """检查指定动作当前可用的依据，不产生实际写入或外发。"""
    work = check_eligibility(accepted, action, eligibility)
    if work.action != "continue":
        return BasisReview(work)
    return _check_current(work, facts, action == "dispatch")


def _check_current(work: ExecutionDecision, facts: BasisCheck, dispatch: bool) -> BasisReview:
    if facts.terminal is not False:
        return BasisReview(replace(work, action="stop", reason="terminal"))
    if facts.source not in ("formal", "draft"):
        return BasisReview(replace(work, action="verify", reason="unknown_source"))
    if facts.version_current is not True:
        reason = "version_changed" if facts.version_current is False else "version_unavailable"
        return BasisReview(replace(work, action="verify", reason=reason))
    if facts.references_current is not True:
        return BasisReview(replace(work, action="verify", reason="references_invalid"))
    if dispatch:
        restriction = facts.model.restriction() if facts.model else ("verify", "model_unavailable")
        if restriction:
            return BasisReview(replace(work, action=restriction[0], reason=restriction[1]))
    return _review_receipt(work, facts)


def _review_receipt(work: ExecutionDecision, facts: BasisCheck) -> BasisReview:
    receipt = facts.receipt
    if (
        not receipt or not receipt.matches(work.context, facts.revision)
        or receipt.scope not in work.scope & facts.changed
        or receipt.scope in facts.deleted | facts.human_edits
    ):
        receipt = None
    progress = work.progress
    problems = progress.unresolved | {f.problem for f in progress.facts | progress.answers}
    changed = facts.changed | facts.deleted | facts.human_edits
    own = frozenset({receipt.scope}) if receipt else frozenset()
    stale = {
        p for p in problems if p.object_ref in work.scope
        and (p.object_ref in changed - own
             or p.dependencies & (changed - own if p.object_ref in own else changed))
    }
    affected = (changed & work.scope - own) | {p.object_ref for p in stale}
    if not affected:
        remaining = work.scope - own
        if not remaining:
            return BasisReview(replace(work, action="reconcile", reason="already_adopted"), adopted=receipt)
        return BasisReview(replace(work, reason="basis_current", scope=remaining), adopted=receipt)
    removed = frozenset(f for f in progress.facts if f.problem in stale)
    updated = replace(
        progress, facts=progress.facts - removed, gains=progress.gains - removed,
        answers=frozenset(a for a in progress.answers if a.problem not in stale),
        unresolved=progress.unresolved | stale, neutral=progress.neutral - stale,
    )
    action, reason = "verify", "basis_changed"
    if facts.deleted & affected:
        action, reason = "stop", "target_deleted"
    elif facts.human_edits & affected:
        action, reason = "stop", "human_edit"
    return BasisReview(
        replace(work, action=action, reason=reason, scope=affected, progress=updated),
        frozenset(f for f in removed if f.kind == "verified_result"), receipt,
    )
