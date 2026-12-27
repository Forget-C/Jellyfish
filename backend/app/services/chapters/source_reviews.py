"""在操作根任务锁内保护已收到诊断的下一次复核。"""
from hashlib import sha256
import json

from app.agent_execution import BudgetLayer, ExecutionBudget, NecessaryStep, reserve_budget
from app.services.directing.task_budget import BudgetExceeded


def review_key(call_id, content):
    """复核须读取对应写入的实际回执，探索步号不能兑换份额。"""
    return sha256(json.dumps([call_id, content]).encode()).hexdigest()


def save_review(root, task_id, step):
    """只替换本载体的下一步，保留其他范围和既有调用。"""
    state = root.execution_progress or {}
    reviews = dict(state.get("reviews", {}))
    if step:
        reviews[task_id] = step
    elif not reviews.pop(task_id, None):
        return
    root.execution_progress = {**state, "reviews": reviews}


def plan_review(root, row, progress):
    """一份写入回执的未决关系同轮复核，完整成果无须再请求。"""
    feedback = progress["feedback"]
    issues = json.loads(feedback).get("issues", [])
    step = None
    if issues:
        step = dict(key=review_key(progress["call"]["id"], feedback),
                    positions=[issue["position"] for issue in issues])
    save_review(root, row.id, step)


def planned_requests(reviews, exclude=None):
    """有未核物主的目标查证还须额外保护一次独立复核。"""
    return sum(1 + bool(item.get("protect_owner")) for task_id, item in reviews.items() if task_id != exclude)


def _request_layers(root, row, task_limit, operation_limit):
    layers = {}
    for name, task, field, limit in (
        ("task", row, "budget_usage", task_limit),
        ("operation", root, "operation_usage", operation_limit),
    ):
        usage = (task.execution_state or {}).get(field, {})
        pending = usage.get("pending_requests", 0)
        settled = usage.get("requests", 0) - pending
        layers[name] = BudgetLayer({"requests": limit}, {"requests": settled}, {"requests": pending})
    return layers


def guard_storyboard(root, row, budget, *, tool=None):
    """与修正请求同事务保留复查。只有原场进入复查阶段才能转占。"""
    reviews = (root.execution_progress or {}).get("reviews", {})
    used = (root.execution_state or {}).get("operation_usage", {})
    limits = budget.operation_limits
    repair = tool == "repair_storyboard_issue"
    if repair and used.get("corrections", 0) >= limits["corrections"]:
        raise BudgetExceeded("操作总预算：自主修正轮次已达上限", "operation", "corrections")
    # 退出本轮而没有可用修改时不再等待复查。别场的预留不能一同释放。
    recheck = not tool and row.stage == "rechecking_storyboard"
    if not recheck and not budget.local:
        save_review(root, row.id, None)
    elif not recheck and not tool and row.id not in reviews:
        save_review(root, row.id, dict(key=row.id, kind="review"))
    reviews = (root.execution_progress or {}).get("reviews", {})
    plan = {row.id: NecessaryStep({"requests": 1}, "review")} if row.id in reviews else {}
    layers = _request_layers(root, row, budget.requests, limits["requests"])
    others = planned_requests(reviews, row.id)
    view = ExecutionBudget(layers, plan=plan, other_planned={"requests": others})
    key = row.id if recheck and plan else None
    decision = reserve_budget(view, {"requests": 1}, step=key)
    if decision.reason != "allow":
        if decision.checks["task", "requests"].gap:
            raise BudgetExceeded("任务模型请求次数已达上限", "task", "requests")
        reason = "已预留必要复核请求" if others or plan else "模型请求次数已达上限"
        raise BudgetExceeded(f"操作总预算：{reason}", "operation", "requests")
    if key:
        save_review(root, row.id, None)


def reserve_review(root, row, budget):
    """在章节首次占用请求的事务中转占，最终报文仍须核准。"""
    reviews = (root.execution_progress or {}).get("reviews")
    if not reviews:
        return
    step = reviews.get(row.id)
    key = step["key"] if step else None
    remaining = planned_requests(reviews, row.id)
    layers = _request_layers(root, row, budget.task_limits["requests"], budget.operation_limits["requests"])
    plan = {}
    if step:
        received = budget.review_message and key == review_key(*budget.review_message)
        dependencies = frozenset() if received else frozenset({"diagnosis"})
        plan[key] = NecessaryStep({"requests": 1}, step.get("kind", "review"), dependencies)
        if step.get("protect_owner"):
            plan["owner"] = NecessaryStep({"requests": 1}, "review")
    view = ExecutionBudget(layers, plan=plan, other_planned={"requests": remaining})
    decision = reserve_budget(view, {"requests": 1}, step=key)
    if decision.reason == "dependency":
        raise BudgetExceeded("必要复核尚未取得对应诊断")
    if decision.reason != "allow":
        raise BudgetExceeded("操作总预算：已预留必要复核请求", "operation", "requests")
    if step:
        # 查证外发期间仍保留独立复核份额，下一次核对按实际进展换成材料摘要。
        protected = dict(key="owner") if step.get("protect_owner") else None
        save_review(root, row.id, protected)
        row.execution_progress = {**row.execution_progress, "pending_review": step}
