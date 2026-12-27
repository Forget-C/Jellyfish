"""章节查证绑定受理时的身份和依据，使用章节既有的操作累计。"""

from hashlib import sha256
import json
from uuid import uuid4

from app.agent_execution import (
    BudgetLayer, CallDecision, CallLedger, CallRecord, CallRef, Eligibility, ExecutionBudget, ExecutionContext, ExecutionPolicy,
    BasisCheck, ExecutionControl, ExecutionFeedback, ExecutionRules, ModelCheck,
    TokenRequest, TokenUsage, WorkRequest, admit, record_call,
)
from app.core.integrations.media_provider import ProviderDataError
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.integrations.model_capabilities import describe_operation
from .source_evidence import delivery_plan
from .source_reviews import planned_requests, review_key


def duplicate_call(task, accepted_task_id):
    """串行任务以原任务号指明唯一一笔未决调用，缺少调用或归属证据时禁止授权。"""
    if not task or task.id != accepted_task_id or (task.execution_state or {}).get('request_state') != 'pending':
        return None
    calls = (task.execution_progress or {}).get('calls', {})
    pending = [(key, call) for key, call in calls.items() if call.get('status') == 'reserved']
    if len(pending) != 1:
        return None
    key, call = pending[0]
    if call.get('scope') and call.get('operation') == task.input_snapshot.get('operation_root') and call.get('digest'):
        return key
    return None


def storyboard_entry(task):
    """章节候选与工作台分镜共用控制，交付沿用各自授权。"""
    if task.kind in ('directing_storyboard', 'directing_storyboard_check') and task.target_type == 'directing_sequence':
        return 'storyboard_request' in task.input_snapshot
    return (task.kind == 'directing_storyboard' and task.target_type == 'storyboard_draft'
            and task.input_snapshot.get('storyboard_request', {}).get('interactive', False))


def workbench_extraction(task):
    """独立工作台对象提取使用场次依据，章节提取另有草稿及批次归属。"""
    return task.kind == "directing_object_extract" and task.target_type == "directing_sequence"


def object_entry(task):
    """制作对象链各载体独立领取，共用发起目标的累计。"""
    return workbench_extraction(task) or (task.kind, task.target_type) in {
        ("directing_chapter_clues", "storyboard_clues"),
        ("directing_object_extract", "storyboard_objects"),
        ("directing_object_organize", "storyboard_organization"),
    }


def note_entry(task):
    """拍摄说明提炼、草稿分析和工作台整章检查共用说明任务额度及执行进展。"""
    return (task.kind, task.target_type) in {
        ("directing_note_extract", "storyboard_note_extraction"),
        ("directing_shooting_check", "storyboard_notes"),
        ("directing_shooting_check", "directing_chapter"),
    }


async def verify_note_revision(db, task):
    """按草稿受理修订核对配置阶段和项目归属，避免发送已失效的选文或解释。"""
    from sqlalchemy import select
    from app.models.directing import StoryboardDraft
    from app.models.studio import Chapter

    snapshot = task.input_snapshot
    revision = (snapshot["agent_request"]["revision"] if task.target_type == "storyboard_note_extraction"
                else snapshot["note_revision"])
    current = await db.scalar(select(StoryboardDraft.id).join(Chapter).where(
        StoryboardDraft.id == task.target_id, Chapter.project_id == task.project_id,
        StoryboardDraft.revision == revision, StoryboardDraft.stage == "configure",
        StoryboardDraft.created_at <= task.created_at,
    ).with_for_update())
    if not current:
        raise ProviderDataError("草稿已更新，请重新核对拍摄说明")


def chapter_entry(task):
    """正式章与工作稿的剧本请求也共用执行保护，专业分流仍由各自输入决定。"""
    snapshot = task.input_snapshot
    return (task.kind == "chapter_analysis" and task.target_type in {"chapter_analysis", "chapter_draft_analysis"}
            and snapshot.get("agent_request", {}).get("scope", "first") in (
                "first", "full", "selection", "identity", "update", "classification", "identity_reading",
                "references", "story_facts", "outline", "script",
            ))


async def verify_draft_access(db, task, *, lock=False):
    """草稿目标是归属摘要。按受理时的真实项目或章节复查权限。"""
    from fastapi import HTTPException
    from app.schemas.studio.projects import ChapterRead
    from app.services.studio.project_access import require_chapter, require_project

    source_admission(task, db.access.principal)
    if task.input_snapshot.get("chapter_batch"):
        from .batch_basis import require_batch_basis
        await require_batch_basis(db, task, lock=lock)
        return
    owner = task.input_snapshot["task_public_metadata"]
    await require_project(db, task.project_id, "execute", lock=lock)
    if owner["chapter_id"] is not None:
        chapter = await require_chapter(db, owner["chapter_id"], "execute", lock=lock)
        if (chapter.project_id != task.project_id
                or ChapterRead.model_validate(chapter).basis_version != task.input_snapshot.get("draft_basis_version")):
            raise HTTPException(403, "草稿分析归属不符")


def _basis(task):
    snapshot = task.input_snapshot
    facts = [task.project_id, task.target_id, task.initiator_user_id, task.tenant_id,
             snapshot.get("operation_root"), snapshot.get("agent_input"), snapshot.get("agent_request"),
             snapshot.get("source_limits"), snapshot.get("model_execution_basis"),
             snapshot.get("first_basis_version"), snapshot.get("partial_basis_version")]
    if task.kind == "shooting_direction":
        facts.extend([task.kind, task.target_type, snapshot.get("direction_limits"), snapshot.get("task_public_metadata")])
        if "plan_storyboard_limits" in snapshot:
            facts.append(snapshot["plan_storyboard_limits"])
    if task.kind == "directing_divide":
        facts.extend([task.target_type, snapshot.get("division_limits"), snapshot.get("task_public_metadata")])
    if storyboard_entry(task):
        facts.extend([task.kind, task.target_type, snapshot.get("storyboard_limits"), snapshot.get("chapter_id"),
                      snapshot.get("canvas_id"), snapshot.get("interactive_initial_revision"), snapshot.get("run_args"),
                      snapshot.get("storyboard_request"), snapshot.get("review_basis")])
        if task.kind == "directing_storyboard_check":
            facts.extend([snapshot.get("review_retry_from"), snapshot.get("review_targeted_repair")])
        elif not snapshot["storyboard_request"].get("interactive"):
            facts.extend([snapshot["baseline"]["revision"], snapshot.get("reextract_canvas_id")])
    if storyboard_entry(task) and task.target_type == "storyboard_draft":
        facts.extend([snapshot["scene_id"], snapshot["scene_context"]])
    if workbench_extraction(task):
        facts.extend([task.kind, task.target_type, snapshot.get("extraction_limits"), snapshot.get("chapter_id")])
    elif object_entry(task):
        facts.extend([task.kind, task.target_type, snapshot.get("extraction_limits"), snapshot.get("chapter_id"),
                      snapshot.get("clue_limits"), snapshot.get("organization_limits"), snapshot.get("clue_task"),
                      snapshot.get("organization_task"), snapshot.get("task_public_metadata")])
    if note_entry(task):
        facts.extend([task.kind, task.target_type, snapshot.get("note_limits"), snapshot.get("note_revision"),
                      snapshot.get("task_public_metadata")])
    if task.target_type == "chapter_draft_analysis":
        facts.extend([snapshot.get("task_public_metadata"), snapshot.get("last_restoration"),
                      snapshot.get("draft_basis_version")])
    if "chapter_batch" in snapshot:
        facts.append(snapshot["chapter_batch"])
    if "source_plan" in snapshot:
        facts.append(snapshot["source_plan"])
    return sha256(json.dumps(facts, sort_keys=True).encode()).hexdigest()


def preparation_key(task):
    """受理、检查点和发送共用同一组已接入的任务类别。"""
    if task.kind == "shooting_direction":
        return "direction"
    if storyboard_entry(task):
        return "storyboard"
    if object_entry(task):
        return "objects"
    if note_entry(task):
        return "notes"
    return "division" if task.kind == "directing_divide" else None


def preparation_limits(task):
    """对象任务共用检查点类别，但分别保留三种额度。"""
    return {
        "direction": "direction_limits", "storyboard": "storyboard_limits",
        "notes": "note_limits", "division": "division_limits",
    }.get(preparation_key(task)) or {
        "directing_object_organize": "organization_limits", "directing_chapter_clues": "clue_limits",
        "directing_object_extract": "extraction_limits",
    }.get(task.kind)


def attach_predecessor(task, inputs, revision):
    """核对等待时冻结的原授权，只换入已核准的前场和相邻镜头，不重置进展和额度。"""
    state = task.execution_progress or {}
    snapshot = task.input_snapshot
    meta = snapshot['task_public_metadata']
    if (state.get('direction_basis') != _basis(task)
            or inputs['storyboard']['predecessor']['scene'] != meta.get('wait_for_scene')):
        return False
    task.input_snapshot = dict(snapshot, agent_input=inputs, task_public_metadata=dict(meta, revision=revision))
    task.execution_progress = {**state, 'direction_basis': _basis(task)}
    return True


def freeze_preparation(task, principal, prior):
    """同稿重试沿用原操作。划分使用独立依据，不能取得原文分析策略或创建其待核索引。"""
    task.tenant_id = principal.membership.tenant_id
    root = task.input_snapshot.get("operation_root") if (
        object_entry(task) or task.target_type == "storyboard_draft"
        or task.kind == "shooting_direction" and "plan_storyboard_limits" in task.input_snapshot
    ) else None
    task.input_snapshot["operation_root"] = root or prior.get("operation_root", task.id)
    key = preparation_key(task)
    task.execution_progress = {"format_version": 1, key: {}, key + "_basis": _basis(task)}


def preparation_admission(task, principal, budget):
    """核实冻结稿件和领取身份，草稿划分及工作台交互分镜需要工具。"""
    state = task.execution_progress or {}
    snapshot = task.input_snapshot
    kind = preparation_key(task)
    storyboard = kind == "storyboard"
    key = kind + "_basis"
    target_valid = kind != "division" or task.target_type in ("storyboard_division", "directing_chapter")
    if (state.get("format_version") != 1 or state.get(key) != _basis(task)
            or task.tenant_id != principal.membership.tenant_id or task.initiator_user_id != principal.user.user_id
            or not target_valid):
        name = {"direction": "专业拍摄", "storyboard": "分镜生成", "objects": "场次提取", "notes": "拍摄说明", "division": "划分"}[kind]
        raise ProviderDataError(f"{name}依据已失效")
    model = snapshot["model_execution_basis"]
    features = describe_operation(model["provider_key"], model["model_name"],
                                  ModelCapabilityProfile.model_validate(model.get("capability_profile") or {}),
                                  operation="chat").features
    interactive = storyboard and snapshot["storyboard_request"].get("interactive", False)
    if storyboard:
        if task.kind == "directing_storyboard_check":
            revision = snapshot["agent_input"]["revision"]
        else:
            revision = snapshot["interactive_initial_revision"] if interactive else snapshot["baseline"]["revision"]
        target = f"{task.target_id}:{snapshot['canvas_id']}:{revision}"
        scope = frozenset({target + ":" + snapshot["scene_id"] if task.target_type == "storyboard_draft" else target})
    elif kind == "direction":
        metadata = snapshot["task_public_metadata"]
        scope = frozenset({f"{task.target_id}:{metadata['revision']}:{metadata['target']}"})
    elif task.target_type == "storyboard_clues":
        scope = frozenset(f"{task.target_id}:{item['scene_id']}" for item in snapshot["agent_input"]["chapter_scenes"])
    elif task.target_type == "storyboard_organization":
        scope = frozenset(f"{task.target_id}:{scene}" for scene in snapshot["agent_input"]["scenes"])
    elif task.target_type == "storyboard_note_extraction":
        scope = frozenset(f"{task.target_id}:{item}" for item in snapshot["agent_request"]["source_note_ids"])
    else:
        scope = frozenset({f"{task.target_id}:0:{len(snapshot['agent_input']['script_text'])}"})
    context = ExecutionContext(principal, "task", task.id, snapshot["operation_root"], task.kind, scope,
                               state[key], scope, supports_tools=features.tool_results,
                               claim_id=task.worker_instance_id)
    policy = ExecutionPolicy(budget.requests, budget.task_limits["tools"], budget.task_limits["corrections"],
                             requires_tools=interactive or kind == "direction" or task.target_type == "storyboard_division")
    accepted = admit(context, policy)
    if accepted.action != "request":
        raise ProviderDataError(f"拍摄准备请求未获准：{accepted.reason}")
    return accepted


def approve_organization_requests(source, principal, amount, root):
    """在草稿和原任务锁内核实一次审批。直接子任务即该次追加的持久回执。"""
    from fastapi import HTTPException
    from app.agent_execution import BudgetApproval, Operation, extend_budget, operation_key
    from app.services.directing.task_budget import ChapterBudget, LIMITS, OPERATION_LIMITS

    hard, seconds = LIMITS[source.kind]
    budget = ChapterBudget.for_task(source, seconds)
    work = preparation_admission(source, principal, budget)
    layer = BudgetLayer({'requests': budget.requests}, settled={'requests': budget.usage['requests']},
                        extendable=frozenset({'requests'}))
    usage = (root.execution_state or {}).get('operation_usage', {})
    total = BudgetLayer({'requests': OPERATION_LIMITS['requests']}, settled={'requests': usage.get('requests', 0)})
    work = admit(work.context, work.policy.inherit(requests=hard),
                 budget=ExecutionBudget({'task': layer, 'operation': total}))
    operation = Operation(operation_key(work.context, source.kind), budget.operation_root, total)
    approval = BudgetApproval(source.id, budget.operation_root, ('task', source.id), 'requests', amount,
                              verified=True, approved=True, current=True)
    if extend_budget(operation, work, approval, {'requests': 1}).reason != 'extended':
        raise HTTPException(409, '整理请求追加超出可批准范围')


def freeze_source(task, principal):
    """受理时将操作依据写入任务，不复制操作余额。"""
    review = task.input_snapshot.pop('review_segments', False)
    task.tenant_id = principal.membership.tenant_id
    task.execution_progress = {"format_version": 1, "source_basis": _basis(task)}
    snapshot = task.input_snapshot
    requested = task.target_type == "chapter_draft_analysis" or snapshot.get("first_basis_version") or "agent_request" in snapshot
    if (requested and snapshot.get("operation_root") == task.id and not snapshot.get("chapter_batch")
            and snapshot.get("agent_request", {}).get("scope", "first") in ("first", "full")):
        from .analysis import forecast_source
        plan = forecast_source(task)
        if review and len(plan['segments']) > 1:
            from app.services.generation_canvas.errors import diagnostic

            # 仍在受理事务内，尚未登记任务。确认后按当前依据重新估计并冻结。
            raise diagnostic('REVIEW_SOURCE_SEGMENTS', '请核对长文分段与预计消耗',
                             dict(source_plan=plan, request_limit=snapshot['source_limits']['task']['requests']),
                             status=409, blocks=['analysis'])
        snapshot["source_plan"] = plan
        task.execution_progress["source_basis"] = _basis(task)


def transfer_exploration(previous, task, progress):
    """同稿重试只在原查证记录与原冻结依据一致时转交。"""
    exploration = progress.get("exploration")
    if not exploration or not chapter_entry(task):
        return
    origin = (previous.execution_progress or {}).get("source_basis")
    if not origin or origin != _basis(previous) or exploration.get("basis") != origin:
        raise ValueError("查证依据已变更")
    exploration["basis"] = task.execution_progress["source_basis"]


def source_admission(task, principal, *, budget=None):
    """领取及实际发送时按同一策略重审。缺策略不能退回旧循环。"""
    snapshot = task.input_snapshot
    state = task.execution_progress or {}
    limits = (snapshot.get("source_limits") or {}).get("task")
    if not limits:
        raise ProviderDataError("章节查证缺少执行策略")
    if (not chapter_entry(task) or state.get("format_version") != 1 or state.get("source_basis") != _basis(task)
            or task.tenant_id != principal.membership.tenant_id or task.initiator_user_id != principal.user.user_id):
        raise ProviderDataError("章节查证依据已失效")
    model = snapshot["model_execution_basis"]
    features = describe_operation(model["provider_key"], model["model_name"],
                                  ModelCapabilityProfile.model_validate(model.get("capability_profile") or {}),
                                  operation="chat").features
    scope = _scope(task)
    context = ExecutionContext(
        principal, "task", task.id, snapshot["operation_root"], task.kind, scope, state["source_basis"],
        scope, supports_tools=features.tool_results, claim_id=task.worker_instance_id,
    )
    # 发送时沿用 Worker 已核算的批准增量，原始受理快照保持不变。
    if budget is not None:
        limits = budget.task_limits
    policy = ExecutionPolicy(limits["requests"], limits["tools"], limits["corrections"], requires_tools=True)
    accepted = admit(context, policy)
    if accepted.action != "request":
        raise ProviderDataError(f"章节查证需要有效策略和工具能力：{accepted.reason}")
    return accepted


def _scope(task):
    inputs = task.input_snapshot["agent_input"]
    ranges = inputs.get("authorized") or [[0, len(inputs["raw_text"])]]
    return frozenset(f"{task.target_id}:{start}:{end}" for start, end in ranges)


def track_source(root, row, status, call_id=None):
    """章节每个载体串行外发。根锁下仅索引当前待核实调用，原始回执仍归载体。"""
    state = root.execution_progress
    pending = dict(state.get("source_pending", {}))
    if status:
        pending[row.id] = dict(call_id=call_id, status=status, scope=sorted(_scope(row)))
    else:
        pending.pop(row.id, None)
    root.execution_progress = {**state, "source_pending": pending}


def consistent_source_usage(root, row):
    """接管时以本载体的已收回执为下界。操作还可能包含其他载体，不能覆盖为本任务用量。"""
    calls = row.execution_progress.get("calls", {})
    state = row.execution_state or {}
    settled = [call["settled"] for call in calls.values() if call["status"] == "received"]
    if len(state.get("unvalidated_responses", [])) > len(settled):
        return False
    for resource in ("requests", "input", "output"):
        minimum = sum(receipt[resource] for receipt in settled if resource != "output" or resource in receipt)
        for usage in (state.get("budget_usage", {}), (root.execution_state or {}).get("operation_usage", {})):
            if usage.get(resource, 0) < minimum:
                return False
    return True


def finish_source(root, row, result):
    """终态只解除本载体已处理的回执。其他载体的在途和待验范围不能由本次交付宣告完成。"""
    pending = root.execution_progress.get("source_pending", {})
    current = pending.get(row.id)
    if current:
        if current["status"] == "reserved" and current["call_id"]:
            track_source(root, row, "unknown", current["call_id"])
        else:
            track_source(root, row, None)
        pending = root.execution_progress["source_pending"]
    if pending and (goal := (result or {}).get("goal")):
        goal.update(complete=False, reason="verification_pending", verify=pending)


def _layer(limits, used, estimate, output):
    """从最新累计剔除当前临时占用，用最终请求整体替换，绝不另扣一次。"""
    settled = {key: used.get(key, 0) for key in ("requests", "input", "output")}
    settled["requests"] -= 1
    settled["input"] -= estimate
    settled["output"] -= output
    return BudgetLayer({k: limits[k] for k in settled}, settled)


def _dispatch_messages(body):
    """只从最终报文读取证据。Responses 可只带上一轮之后的工具结果。"""
    if "messages" in body:
        return body["messages"]
    if not isinstance(body.get("input"), list):
        raise ProviderDataError("章节查证请求缺少输入")
    return [
        dict(role="tool", tool_call_id=item.get("call_id"), content=item.get("output"))
        if item.get("type") == "function_call_output" else item
        for item in body["input"]
    ]


def _apply_work(row, admission, ledger, facts, work, *, model=None):
    """仅在宿主重核章节与权限后使用。申请方只能提交动作，不能提交资格或改动账本。"""
    expected = row.input_snapshot["model_execution_basis"]["model_name"]
    basis = BasisCheck(version_current=True, references_current=True,
                       model=ModelCheck(expected, model if model is not None else expected, True))
    rules = ExecutionRules(admission, ledger)
    outcome = None

    def decide(request):
        nonlocal outcome
        outcome = rules.decide(facts, basis, ExecutionFeedback(frozenset()), work=request)
        return outcome

    def receipt(ref):
        current = outcome.ledger if outcome else ledger
        record = current.calls.get(ref.call_id)
        return CallDecision(record.status if record and record.ref == ref else "unmatched", current)

    control = ExecutionControl(rules.check, decide, receipt)
    decision = control.decide(work)
    if decision.action != "continue":
        return decision, outcome.decision.capacity, None
    return decision, None, outcome.ledger.calls[work.ref.call_id]


def reserve_source(root, row, principal, budget, body, output):
    """宿主持有根任务和载体锁。临时估算只为组装输出参数，正式发送按实际 JSON 核准。"""
    admission = (preparation_admission(row, principal, budget) if preparation_key(row)
                 else source_admission(row, principal, budget=budget))
    context = admission.context
    payload = json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    operation = dict(root.execution_state["operation_usage"])
    previous = row.execution_state["budget_usage"]
    if (row.execution_state.get("request_state") != "pending" or budget.source_call
            or output != budget.options[budget.output_key] or body.get("functions")):
        raise ProviderDataError("章节查证请求不符合预占")
    # 查证轮必须允许使用已绑定的工具。无工具的独立确认轮不受此约束。
    if body.get("tools") and body.get("tool_choice") == "none":
        raise ProviderDataError("章节查证需要允许自主调用工具，请检查模型工具选择参数")
    layers = {
        "operation": _layer(budget.operation_limits, operation, budget.estimate, output),
        "task": _layer(dict(budget.task_limits, requests=budget.requests), previous, budget.estimate, 0),
    }
    cap = budget.input_cap
    if budget.context_window:
        cap = max(0, min(cap, budget.context_window - output))
    ledger = CallLedger(ExecutionBudget(layers, dict(input=cap, output=budget.output_cap)))
    facts = Eligibility(principal=principal, operation_id=root.id, scope=context.scope,
                        current_claim=row.worker_instance_id, access=True, approved=True)
    ref = CallRef(uuid4().hex, budget.worker_id, "model", context.scope)
    tokens = TokenRequest(0, len(payload), 0, 0, 0, 0, 0, output)
    decision, _, record = _apply_work(row, admission, ledger, facts, WorkRequest(ref, tokens=tokens),
                                      model=body.get("model"))
    if decision.action != "continue":
        raise ProviderDataError(f"章节查证请求未获准：{decision.reason}")
    messages = _dispatch_messages(body)
    delivery = delivery_plan(messages, budget.usage.get("delivery", []))
    progress = dict(row.execution_progress)
    step = progress.pop("pending_review", None)
    if step:
        last = messages[-1] if messages else {}
        if last.get("role") != step.get("role", "tool") or review_key(last.get("tool_call_id"), last.get("content")) != step["key"]:
            raise ProviderDataError("必要复核请求缺少对应诊断")
    delta = record.reserved["input"] - budget.estimate
    for usage in (budget.usage, operation):
        usage["input"] += delta
        if budget.tracks_pending:
            usage["pending_input"] += delta
    budget.operation_used.update(operation)
    budget.estimate = record.reserved["input"]
    budget.current_response = None
    budget.fact_plan = None
    budget.source_ref = ref
    budget.source_call = ref.call_id
    budget.source_usage = {}
    call = dict(delivery=delivery, owner=ref.owner, operation=root.id, scope=sorted(decision.scope), status=record.status,
                digest=sha256(payload).hexdigest(), input_source="utf8_bytes", input=record.reserved["input"],
                output=record.reserved["output"])
    if step:
        call["review_step"] = step
    row.execution_progress = {**progress, "calls": {**progress.get("calls", {}), ref.call_id: call}}

    root.execution_state = {**root.execution_state, "operation_usage": operation}
    row.execution_state = {**row.execution_state, "budget_usage": budget.usage,
                           "dispatch_budget": budget.report()}
    row.execution_state.pop("provisional_request", None)
    if budget.source_basis:
        track_source(root, row, "reserved", ref.call_id)


def settle_source(root, row, budget):
    """在原章节回执事务中登记本次实耗，不持有另一份可修改的累计。"""
    state = row.execution_progress
    call = state["calls"][budget.source_call]
    if call["owner"] != budget.worker_id or call["status"] != "reserved":
        raise ProviderDataError("章节请求不匹配")
    previous = row.execution_state["budget_usage"]
    settled = dict(requests=1, input=budget.usage["input"] - previous["input"] + call["input"],
                   output=budget.usage["output"] - previous["output"])
    if budget.output_unreported:
        del settled["output"]
    if budget.current_response:
        for index, digest in call.get("delivery", ()):
            budget.usage["delivery"][index].update(material=digest, received=budget.usage["requests"])
    receipt = dict(call, settled=settled, status="received" if budget.current_response else "failed")
    row.execution_progress = {**state, "calls": {**state["calls"], budget.source_call: receipt}}
    if budget.source_basis:
        track_source(root, row, "received" if budget.current_response else None, budget.source_call)
    budget.source_call = None


async def verify_organization_read(db, row, budget):
    """指定成员限制写入。补读允许同方案关联场次，在工具扣费前锁定并核对原始出处。"""
    from app.models.directing import StoryboardDraft
    from app.services.chapters.storyboard_organization import draft_scene_context
    from app.services.chapters.storyboards import read_draft
    from app.services.directing.task_budget import BudgetExceeded
    from app.services.studio.project_access import require_chapter

    draft = await db.get(StoryboardDraft, row.target_id, with_for_update=True)
    if not draft or draft.stage != "configure":
        raise BudgetExceeded("整理方案已失效")
    chapter = await require_chapter(db, draft.chapter_id, "execute", lock=True)
    scene = budget.current_response["organization_reads"][-1]
    frozen = next((item for item in row.input_snapshot["scene_context"] if item["scene"] == scene), None)
    if (chapter.project_id != row.project_id or not frozen
            or frozen not in draft_scene_context(read_draft(draft))):
        raise BudgetExceeded("整理场次依据已变化")


def source_tool_decision(root, row, principal, budget):
    """持有操作及任务锁时试算单个工具。实际累计仍由 account_operation 一次写入。"""
    admission = (preparation_admission(row, principal, budget) if row.target_type in ("storyboard_organization", "shooting_direction")
                 else source_admission(row, principal, budget=budget))
    scope = admission.context.scope
    facts = Eligibility(principal=principal, operation_id=root.id, scope=scope, access=True, approved=True,
                        current_claim=row.worker_instance_id)
    ref = CallRef(uuid4().hex, budget.worker_id, "tool", scope)

    def layer(limits, usage, *, task=False):
        caps = {key: limits[key] for key in ("requests", "input", "output", "tools")}
        reserved = {key: usage.get("pending_" + key, 0) for key in caps}
        settled = {key: usage.get(key, 0) - reserved[key] for key in caps}
        # 任务的输出累计只含已结算量，操作的输出累计还包括在途预占。
        if task:
            settled["output"] = usage.get("output", 0)
        return BudgetLayer(caps, settled, reserved)

    # 仅供探索的工具不能借用必要复核的读取机会，已有候选仍可独立交付。
    reviews = (root.execution_progress or {}).get("reviews", {})
    planned = planned_requests(reviews) if budget.tool_value == "inference" else 0
    ledger = CallLedger(ExecutionBudget({
        "operation": layer(budget.operation_limits, root.execution_state["operation_usage"]),
        "task": layer(dict(budget.task_limits, requests=budget.requests), row.execution_state["budget_usage"], task=True),
    }, other_planned={"requests": planned}))
    decision, capacity, _ = _apply_work(row, admission, ledger, facts, WorkRequest(ref, tool_value=budget.tool_value))
    return decision, capacity


def settle_late_source(root, row, budget, worker_id):
    """仅在持有根和载体锁时按原调用结算。迟到正文和旧执行者的累计快照均不写回。"""
    state = row.execution_progress or {}
    calls = state.get("calls", {})
    key = budget.source_call
    call = calls.get(key)

    def verify(reason):
        item = dict(call_id=key, owner=worker_id, reason=reason)
        reviews = state.get("usage_review", [])
        if item not in reviews:
            row.execution_progress = {**state, "usage_review": [*reviews, item]}

    ownership = (worker_id, root.id, budget.source_basis, budget.objects_basis)
    expected = (budget.worker_id, row.input_snapshot.get("operation_root"),
                state.get("source_basis"), state.get("objects_basis"))
    if not call or ownership != expected or call["operation"] != root.id:
        return verify("unmatched")
    ref = CallRef(key, call["owner"], "model", frozenset(call["scope"]))
    settled = call.get("settled", {})
    held = dict(requests=1, input=call["input"], output=call["output"])
    pending = {k: v for k, v in held.items() if k not in settled}
    previous = TokenUsage(input=settled.get("input"), output=settled.get("output"))
    record = CallRecord(ref, pending, call["status"], previous, settled)
    ledger = CallLedger(ExecutionBudget({}), {key: record})
    try:
        incoming = TokenUsage(**budget.source_usage)
    except ValueError:
        return verify("invalid_usage")
    result = record_call(ledger, budget.source_ref, "late", usage=incoming)
    if result.reason in ("conflict", "unmatched"):
        return verify(result.reason)
    updated = result.ledger.calls[key]
    if updated == record:
        return None
    operation = dict(root.execution_state["operation_usage"])
    task = dict(row.execution_state["budget_usage"])
    for resource, amount in updated.settled.items():
        if resource in settled:
            continue
        reserved = pending[resource]
        for usage in (operation, task):
            name = "pending_" + resource
            if usage.get(name, 0) < reserved:
                return verify("reservation_conflict")
            usage[name] -= reserved
            # 任务层输出单列预占，操作层与任务层输入均已含预占。
            usage[resource] += amount - (0 if resource == "output" and usage is task else reserved)
            if resource != "requests":
                released = "released_" + resource
                usage[released] = usage.get(released, 0) + max(0, reserved - amount)
    root.execution_state = {**root.execution_state, "operation_usage": operation}
    interaction = {**row.execution_state, "budget_usage": task}
    if (row.worker_instance_id == worker_id and interaction.get("request_state") == "pending"
            and call["status"] == "reserved"):
        # 请求已送达，后续重试不必再交付原工具消息。只确认发送时记录的摘要。
        if call.get("delivery"):
            task["delivery"] = list(task["delivery"])
            for index, digest in call["delivery"]:
                task["delivery"][index] = dict(task["delivery"][index], material=digest, received=task["requests"])
        interaction["request_state"] = "received"
        interaction.pop("dispatch_budget", None)
    row.execution_state = interaction
    receipt = dict(call, status="late", settled=updated.settled)
    row.execution_progress = {**row.execution_progress, "calls": {**calls, key: receipt}}
    current = root.execution_progress.get("source_pending", {}).get(row.id)
    if current and current["call_id"] == key and not updated.pending:
        track_source(root, row, None)
    return None
