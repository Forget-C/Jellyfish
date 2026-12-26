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


def reserve_review(root, row, budget):
    """在章节首次占用请求的事务中转占，最终报文仍须核准。"""
    reviews = (root.execution_progress or {}).get("reviews")
    if not reviews:
        return
    step = reviews.get(row.id)
    key = step["key"] if step else None
    remaining = len(reviews) - int(bool(step))
    layers = {}
    for name, task, field, limits in (
        ("task", row, "budget_usage", budget.task_limits),
        ("operation", root, "operation_usage", budget.operation_limits),
    ):
        usage = (task.storyboard_interaction or {}).get(field, {})
        pending = usage.get("pending_requests", 0)
        settled = usage.get("requests", 0) - pending
        layers[name] = BudgetLayer({"requests": limits["requests"]}, {"requests": settled}, {"requests": pending})
    plan = {}
    if step:
        received = budget.review_message and key == review_key(*budget.review_message)
        dependencies = frozenset() if received else frozenset({"diagnosis"})
        plan[key] = NecessaryStep({"requests": 1}, "review", dependencies)
    view = ExecutionBudget(layers, plan=plan, other_planned={"requests": remaining})
    decision = reserve_budget(view, {"requests": 1}, step=key)
    if decision.reason == "dependency":
        raise BudgetExceeded("必要复核尚未取得对应诊断")
    if decision.reason != "allow":
        raise BudgetExceeded("操作总预算：已预留必要复核请求", "operation", "requests")
    if step:
        save_review(root, row.id, None)
        row.execution_progress = {**row.execution_progress, "pending_review": step}
