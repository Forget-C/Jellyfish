"""按当前任务的必要判断和实际依赖检查局部采用资格，不执行写回。"""
from dataclasses import dataclass

from .coverage import Coverage, Span


@dataclass(frozen=True)
class Candidate:
    revision: str
    kind: str = "判断"


@dataclass
class AdoptionReview:
    eligible: set[str]
    blocked: dict[str, dict[str, str]]
    stop: str
    complete: bool
    retained: set[str]
    semantic_unchecked: set[str]
    body_errors: list[tuple[str, Span | None]]
    groups: set[frozenset[str]]


def _closure(key, dependencies):
    seen = set()
    todo = [key]
    while todo:
        ref = todo.pop()
        if ref not in seen:
            seen.add(ref)
            todo.extend(dependencies.get(ref, ()))
    return seen


def review_adoption(facts: dict[str, Candidate], coverage: Coverage, *,
                    authorized: set[str], revision: str,
                    protected: set[str] | None = None,
                    unchecked: set[str] | None = None,
                    previous: set[str] | None = None,
                    required: set[str], stop: str = "正常结束",
                    allowed_gaps: dict[str, str] | None = None,
                    dependencies: dict[str, set[str]] | None = None,
                    pending: dict[str, str] | None = None):
    """依赖由业务侧提供，逐项返回阻塞源，单向依赖不反向传播。"""
    deps = dependencies or {}
    reasons = dict(pending or {})
    keys = required | deps.keys()
    for key, fact in facts.items():
        if fact.kind != "撤回":
            keys.add(key)
        if key in (protected or set()):
            reasons[key] = "人工决定"
        elif key not in authorized:
            reasons[key] = "未授权"
        elif fact.revision != revision:
            reasons[key] = "原文已变"
        elif key not in coverage.locations:
            reasons[key] = coverage.reference_errors.get(key, [(0, "缺少引用")])[0][1]
        elif key in (unchecked or set()):
            reasons[key] = "待语义复核"
        elif fact.kind != "判断" and not (
            fact.kind in {"原文未说明", "作者明确留白"}
            and (allowed_gaps or {}).get(key) == fact.kind
        ):
            reasons.setdefault(key, fact.kind)
    keys.update(*deps.values())
    for key in keys - facts.keys():
        reasons.setdefault(key, stop if stop in {"预算不足", "执行失败"} else "分析遗漏")
    paths = {key: _closure(key, deps) for key in keys}
    # 留白可交付该问题的答案，但无法提供下游所需的具体身份。
    blocked = {}
    for key, refs in paths.items():
        causes = {ref: reasons[ref] for ref in refs if ref in reasons}
        for ref in refs - {key} - causes.keys():
            if facts[ref].kind != "判断":
                causes[ref] = facts[ref].kind
        if causes:
            blocked[key] = causes
    # 只有双向可达的判断必须共同采用。
    groups = {frozenset(ref for ref in refs if key in paths[ref])
              for key, refs in paths.items()}
    for group in groups:
        if len(group) > 1 and group.intersection(blocked):
            causes = {ref: reason for key in group for ref, reason in blocked.get(key, {}).items()}
            blocked.update({key: causes.copy() for key in group})
    eligible = keys - blocked.keys()
    return AdoptionReview(eligible, blocked, stop,
                          not required.intersection(blocked) and not coverage.body_errors,
                          (previous or set()) - eligible, (unchecked or set()) & keys,
                          coverage.body_errors,
                          {group for group in groups if len(group) > 1})
