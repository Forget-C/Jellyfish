"""供业务图按原目标汇总可信成果，交共享规则核实结束。"""

from collections.abc import Mapping
from dataclasses import dataclass, replace

from app import agent_execution as ae
from .carriers import Source


@dataclass(frozen=True)
class Review:
    """业务查回的通过记录，固定到生成者、版本、位置和依据。"""

    source: Source
    reviewer: str


def conclude(
    context: ae.ExecutionContext, drafts: Mapping[str, Source], *,
    policy: ae.ExecutionPolicy, independent: set[str] | frozenset[str],
    reviews: tuple[Review, ...], formal: bool = False,
    receipts: tuple[ae.AdoptionReceipt, ...] = (),
    remaining: Mapping[tuple[str, str], str] | None = None,
    empty: Mapping[str, str] | None = None,
) -> ae.ExecutionFeedback:
    """业务提供已核实候选和当前无新增依据，仅汇总原目标内可独立交付的单位。

    remaining 由业务核准，按对象与条件索引仍可办理的工作，不授权执行。
    """
    verified, unchanged, gaps, adopted = set(), set(), [], []
    for ref in sorted(context.scope):
        source = drafts.get(ref)
        if (not source and not formal and ref not in independent and policy.allow_empty
                and (empty or {}).get(ref, "").strip()):
            unchanged.add(ref)
            continue
        if (not source or source.object_ref != ref or source.basis != context.basis
                or not source.revision.strip() or not source.owner.strip()):
            gaps.append(ae.GoalGap(ref, "missing_content", context.basis, limitation="缺少有效内容"))
            continue
        if ref in independent and not any(
            r.source == source and r.reviewer.strip() and r.reviewer.strip() != source.owner.strip()
            for r in reviews
        ):
            gaps.append(ae.GoalGap(ref, "independent_review", source.revision, limitation="不能采用"))
            continue
        verified.add(ref)
        receipt = next((r for r in receipts if r.scope == ref and r.matches(context, source.revision)), None)
        if receipt:
            adopted.append(receipt)
        elif formal:
            gaps.append(ae.GoalGap(ref, "adoption_required", source.revision, limitation="未正式采用"))
    if remaining:
        gaps = [replace(g, next_step=remaining.get((g.scope, g.reason))) for g in gaps]
    return ae.ExecutionFeedback(frozenset(verified | unchanged), deliverable=frozenset(verified),
                                empty=frozenset(unchanged), gaps=tuple(gaps), receipts=tuple(adopted))
