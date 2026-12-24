"""从有据的单件交接结果产生章节关系记录。"""
from dataclasses import dataclass

from .periods import Period
from .relations import chapter_relation


@dataclass(frozen=True)
class Handover:
    """保留实际行动和独立支持的关系变化。"""

    action: str
    periods: tuple[Period, ...]
    pending: frozenset[str] = frozenset()


def handover(action, when, giver, recipient, item, *, owner=None):
    """按单个明确阶段核对。owner 是该阶段有据持续或明确被替代的拥有关系。"""
    completed = action in {"交接完成", "赠与交付", "买卖交付", "借用交付", "委托保管交付"}
    releases = completed or action == "掉地"
    acquires = completed or action == "捡到"
    effective = action in {"赠与生效", "买卖生效"}
    custody = action in {"委托保管交付", "长期受托保管"}
    if item is None:
        affected = {"结束持有": releases, "开始持有": acquires, "归属": owner or effective,
                    "保管": custody}
        return Handover(action, (), frozenset(k for k, v in affected.items() if v))
    if owner and (owner.code != "owns" or owner.target != item.participant):
        raise ValueError("归属须指向交接物件")
    if (releases and giver is None) or (any((acquires, effective, custody)) and recipient is None):
        raise ValueError("缺少关系变化所需的参与者")
    rows = []
    pending = frozenset({"归属"}) if owner and owner.status != "confirmed" else frozenset()
    if owner and not pending:
        rows.append(Period(owner, "ended" if effective else "continued", when))
    if effective and not pending:
        rows.append(Period(chapter_relation("owns", recipient, item), "started", when,
                           replaces=(owner,) if owner else ()))
    replaced = ()
    if releases:
        previous = chapter_relation("holds", giver, item)
        rows.append(Period(previous, "ended", when))
        replaced = (previous,)
    if acquires:
        rows.append(Period(chapter_relation("holds", recipient, item), "started", when,
                           replaces=replaced))
    if custody:
        change = "continued" if action == "长期受托保管" else "started"
        rows.append(Period(chapter_relation("keeps", recipient, item), change, when))
    return Handover(action, tuple(rows), pending)


@dataclass(frozen=True)
class HoldingReview:
    """保留已核实动作，只列本次交接的持有差异。"""

    action: str
    missing: tuple[Period, ...]
    unsupported: tuple[Period, ...]
    pending: frozenset[str]


def review_handover(result: Handover, changes: list[Period]) -> HoldingReview:
    """调用方按单次行动和物件归集实际变化。分别检查两端，替代声明不能代替结束记录。"""
    def holdings(periods):
        return {(row.relation, row.change, row.when): row for row in periods
                if row.relation.code == "holds" and row.change in ("started", "ended")}

    expected = holdings(result.periods)
    actual = holdings(changes)
    return HoldingReview(result.action,
                         tuple(row for key, row in expected.items() if key not in actual),
                         tuple(row for key, row in actual.items() if key not in expected),
                         result.pending & {"开始持有", "结束持有"})
