"""按正式方案恢复同一话题。讨论没有画布、设计写入或媒体工具。"""

import asyncio
import re
from dataclasses import dataclass, field
from datetime import timedelta
from uuid import uuid4

from fastapi import HTTPException
from langchain_core.messages import AIMessage, HumanMessage
from sqlalchemy import select

from app.core.tenant_access import TenantAccess, request_initiator
from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn, PlanAssistantTurn
from app.models.studio_projects import ShootingPlan
from app.schemas.plan_assistant import PlanExchange
from app.schemas.studio.projects import ChapterRead
from app.services.chapters import shooting_plans
from app.services.chapters.plan_role_reference import role_basis
from app.services.chat.compaction import RECENT_COMPLETE_TURNS
from app.services.chapters.canvases import delivered_store
from app.services.generation_canvas.assistant_access import AssistantDispatch
from app.services.generation_canvas.assistant_checkpoint import assistant_lease_now
from app.services.generation_canvas.assistant_execution import accept_turn, require_new_intent
from app.services.generation_canvas.assistant_skills import skill_catalog, skill_mentions
from app.services.studio.project_access import allows_project, require_chapter, require_project


@dataclass(frozen=True)
class PlanAgentAccess(AssistantDispatch):
    """只认原成员、原方案、原修订和本次受理的轮次。"""

    access: TenantAccess
    project_id: str
    key: tuple[str, str, int, str]
    revision: int
    token: str
    reference: tuple | None = None
    progress_lock: asyncio.Lock = field(default_factory=asyncio.Lock, compare=False)

    def turn_scope(self, session, request_id):
        return f"plan:{session.chapter_id}:{session.plan_id}:{request_id}"

    async def lock_session(self, db):
        return await db.get(PlanAssistantTurn, self.key, with_for_update=True)

    async def verify(self):
        await self.access.verify_member()
        async with self.access.session() as check:
            chapter = await require_chapter(check, self.key[0], "read")
            await require_chapter(check, self.key[0], "execute")
            current = await shooting_plans.read(check, *self.key[:2])
            if current.revision != self.revision:
                raise HTTPException(409, "讨论依据已变化")
            if self.reference:
                command, original = self.reference
                if command.upstream_version:
                    _upstream(chapter, command)
                    return
                selected = (await borrow_basis(check, chapter, command.borrow) if command.borrow else
                            await role_basis(check, chapter, current, shooting_plans.detail(current), command))
                if selected != original:
                    raise HTTPException(409, "引用依据已变化，请重新选择")


async def _turns(db, chapter_id, plan_id):
    return (await db.scalars(select(PlanAssistantTurn).filter_by(
        chapter_id=chapter_id, plan_id=plan_id, initiator=request_initiator(db))
        .order_by(PlanAssistantTurn.sequence))).all()


async def _generation(db, chapter_id, plan_id):
    plan = await db.get(ShootingPlan, (chapter_id, plan_id))
    delivery = plan and plan.first_delivery
    session = await db.get(CanvasAssistantSession, delivery["canvas_id"]) if delivery else None
    return session.conversation_generation if session else 0


async def borrow_basis(db, chapter, ref, *, dispatch=True):
    """每次外发重新定位源对象，回读旧回复只要求当前可读。"""
    unavailable = HTTPException(409, "引用已失效，请移除引用继续讨论本场或重新选择")
    source = await require_chapter(db, ref.chapter_id, "read")
    if source.project_id != chapter.project_id:
        raise unavailable
    if dispatch:
        await require_chapter(db, ref.chapter_id, "execute")
    if ref.kind == "exchange":
        turn = await db.scalar(select(PlanAssistantTurn).filter_by(
            chapter_id=source.id, plan_id=str(ref.plan_id), initiator=request_initiator(db),
            request_id=str(ref.request_id)))
        if (not turn or not turn.reply or PlanExchange.model_validate(turn).command.has_reference
                or turn.pending_request.get("canvas_generation", 0) != await _generation(db, source.id, turn.plan_id)):
            raise unavailable
        return {"来源": f"{source.title} · {turn.label} · 历史问答 {ref.request_id}",
                "提问": turn.command["text"], "回复": turn.reply}
    if ref.kind == "scene":
        plan = await shooting_plans.read(db, source.id, str(ref.plan_id))
        if plan.revision != ref.revision or ref.scene_id not in plan.shooting_order:
            raise unavailable
        for index, scene in enumerate(shooting_plans.detail(plan).structured_script.scenes, 1):
            if scene.id == ref.scene_id:
                return {"来源": f"{source.title} · {plan.name} · 第 {index} 场 · 修订 {plan.revision}",
                        "已采用剧本": scene.model_dump(mode="json", exclude_none=True)}
        raise unavailable
    await require_project(db, chapter.project_id, "read")
    if dispatch:
        await require_project(db, chapter.project_id, "execute")
    store = await delivered_store(db, chapter.project_id, source.id, ref.canvas_id)
    canvas = await store.get(ref.canvas_id)
    fixed = canvas.document["fixed_source"]
    if canvas.revision != ref.revision or fixed.get("shooting_plan_id"):
        raise unavailable
    for card in canvas.document["cards"]:
        if card["id"] == ref.card_id and card["type"] == "content.text" and card.get("text", "").strip():
            return {"来源": f"{source.title} · {canvas.document['name']} · 文字卡 {ref.card_id} · 修订 {ref.revision}",
                    "文字": card["text"]}
    raise unavailable


def _current_exchanges(turns, generation):
    return [PlanExchange.model_validate(row) for row in turns
            if row.pending_request.get("canvas_generation", 0) == generation]


async def history(db, chapter_id, plan_id, *, generation=None):
    """保留原场次、版本与专业，未核实完成的请求不当作回复。"""
    if generation is None:
        generation = await _generation(db, chapter_id, plan_id)
    exchanges = _current_exchanges(await _turns(db, chapter_id, plan_id), generation)
    if any(item.command.borrow for item in exchanges):
        chapter = await require_chapter(db, chapter_id, "read")
        visible = []
        for item in exchanges:
            if item.command.borrow:
                try:
                    await borrow_basis(db, chapter, item.command.borrow, dispatch=False)
                except HTTPException as error:
                    if error.status_code in (403, 404, 409):
                        continue
                    raise
            visible.append(item)
        exchanges = visible
    if any(_uses_project(item.command) for item in exchanges):
        chapter = await require_chapter(db, chapter_id, "read")
        if not await allows_project(db, chapter.project_id, "read"):
            return [item for item in exchanges if not _uses_project(item.command)]
    return exchanges


def _uses_project(command):
    return command.role_reference and command.role_reference.details


async def lock_paired_plan(db, canvas):
    """两端按方案、画布会话的顺序串行受理，覆盖首次发送尚无会话行的情况。"""
    source = canvas.document.get("fixed_source") or {}
    plan_id = source.get("shooting_plan_id")
    if plan_id and canvas.kind == "scene":
        await db.get(ShootingPlan, (source["chapter_id"], plan_id), with_for_update=True, populate_existing=True)


_OPENING = re.compile(r"前\s*([一二两三四五六七八九十百几\d]+)\s*场")


def _selected_discussion(source, exchanges, card_ids, text):
    """只认正式交付时固定的镜头场次，不用选区附带的上下游卡片推测授权。"""
    resume = re.search(r"(?:^|[，,。；;\s])(?:请)?(?:沿用|接着|继续|参考)"
                       r"(?:刚才|之前|上次|前面|方案中|方案里)的?(摄影|美术|方案)?(?:建议|讨论|问答|前文)", text)
    if not resume:
        return []
    department = {"摄影": "camera", "美术": "art"}.get(resume[1])
    scenes = set()
    for key in card_ids:
        basis = source.get("shot_basis", {}).get(key)
        if basis:
            scenes.add(basis["scene"]["id"])
            scenes.update(row["id"] for row in basis.get("cross_scenes", []))
    return [row for row in exchanges if row.command.scene_id in scenes and not row.command.has_reference
            and (not department or row.command.department == department) and not _OPENING.search(row.command.text)]


async def paired_history(db, canvas, session, *, accepting=False, selection=None):
    """只有真实交付、双向指向的画布才接续本人本轮会话。"""
    source = canvas.document.get("fixed_source") or {}
    plan_id = source.get("shooting_plan_id")
    if not plan_id or canvas.kind != "scene":
        return None
    chapter_id = source["chapter_id"]
    try:
        await delivered_store(db, canvas.project_id, chapter_id, canvas.id)
        await require_chapter(db, chapter_id, "read")
    except HTTPException as error:
        if error.status_code in (403, 404):
            return None
        raise
    plan = await db.get(ShootingPlan, (chapter_id, plan_id))
    receipt = plan and plan.first_delivery
    if not receipt or (receipt["chapter_id"], receipt["plan_id"], receipt["canvas_id"]) != (
            chapter_id, plan_id, canvas.id):
        return None
    # 受理期间已锁定画布会话。历史展示仍能查看未完成轮次，不能把它当作新一轮的前文。
    if accepting:
        pending = await db.scalar(select(PlanAssistantTurn.sequence).filter_by(
            chapter_id=chapter_id, plan_id=plan_id, initiator=request_initiator(db))
            .where(PlanAssistantTurn.pending_until > assistant_lease_now()).limit(1).with_for_update())
        if pending is not None:
            raise HTTPException(409, "请等待上一轮回复")
    exchanges = await history(db, chapter_id, plan_id, generation=session.conversation_generation if session else 0)
    if selection is not None:
        return _selected_discussion(source, exchanges, *selection)
    return exchanges


def own_canvas_discussion(db, turns):
    """交接可读文字，不跨入口带走外部素材、工具状态或待确认操作。"""
    user = request_initiator(db)
    safe = []
    for turn in turns:
        # 后续普通回复可能转述已借用的内容，不能只跳过借用当轮。
        if turn.attachments or turn.canvas_references:
            break
        if (turn.execution_progress or {}).get("initiator") == user and not (
                turn.stopped or turn.confirmation_submission or turn.confirmation_feedback_intent or turn.proposal):
            safe.append(turn)
    return safe


async def canvas_discussion(db, plan, project_id):
    """从方案反查首交固定来源，按画布读取权限取本人文字。"""
    if not plan.first_delivery:
        return 0, 0, []
    canvas_id = plan.first_delivery["canvas_id"]
    await require_project(db, project_id, "read")
    store = await delivered_store(db, project_id, plan.chapter_id, canvas_id)
    canvas = await store.get(canvas_id)
    source = canvas.document["fixed_source"]
    if (source["chapter_id"], source.get("shooting_plan_id")) != (plan.chapter_id, plan.id):
        raise HTTPException(409, "方案与交付画布不匹配")
    session = await db.get(CanvasAssistantSession, canvas_id, with_for_update=True, populate_existing=True)
    if not session:
        return 0, 0, []
    if session.pending_request:
        raise HTTPException(409, "请等待上一轮回复")
    turns = await db.scalars(select(CanvasAssistantTurn).filter_by(canvas_id=canvas_id)
                             .order_by(CanvasAssistantTurn.sequence))
    return session.conversation_generation, session.sequence, own_canvas_discussion(db, turns)


def discussion_messages(exchanges, canvas_turns=()):
    """只沿用普通问答。位置引用只授权当轮，两端均不可凭旧回复重新外发。"""
    dialogue = [(item.after_canvas_sequence, 1, item.label + "\n" + item.command.text, item.reply)
                for item in exchanges if item.reply and not item.command.has_reference]
    dialogue.extend((turn.sequence, 0, "画布讨论 · 仅供参考\n" + turn.text, turn.reply) for turn in canvas_turns)
    dialogue.sort(key=lambda item: item[:2])
    messages = []
    for _, _, question, reply in dialogue[-RECENT_COMPLETE_TURNS:]:
        messages.extend([HumanMessage(content=question), AIMessage(content=reply)])
    return messages


def _opening_count(text):
    """明确提出的开场范围优先。范围有歧义时先核实，不默认改发当前场。"""
    matches = list(_OPENING.finditer(text))
    if not matches:
        return None
    match = matches[0]
    number = match[1].replace("两", "二")
    prefix = text[:match.start()].rstrip()
    # “前一场”也可能指选中场的上一场，不能据此发送开篇。
    if (len(matches) != 1 or not re.fullmatch(r"[二三四五六七八九2-9]", number)
            or re.search(r"(?:不|别|无需|不用|不要)[^，,。；;：:]*$", prefix)
            or not re.search(r"(?:^(?:授权补齐)?|让|把|讨论|分析|看看|规划|比较|调整|关于|针对|设计|改进|优化|请问|"
                             r"(?:如何|怎样|怎么)(?:才能|能)?|[，,：:])$", prefix)):
        raise HTTPException(409, "请核对要讨论的开场范围")
    return int(number) if number.isdigit() else "一二三四五六七八九".index(number) + 1


def _opening_basis(plan, department, count):
    """沿用剧本场号，范围不完整时不以其他场次补位，待核对内容不作为定稿发出。"""
    scenes = plan.structured_script.scenes[:count]
    if len(scenes) != count or any(scene.id not in plan.shooting_order for scene in scenes):
        raise HTTPException(409, "请求场次超出当前拍摄范围，请核对场次")
    decisions = getattr(plan.direction, department) if plan.direction else {}
    reviews = plan.design_reviews.get(department, {})
    rows = {}
    for index, scene in enumerate(scenes, 1):
        decision = decisions.get(scene.id)
        design = {"已采用": decision.text} if decision else "缺项"
        rows[f"第 {index} 场"] = {
            "已采用剧本": scene.model_dump(mode="json", exclude_none=True),
            "专业设计": "待核对" if reviews.get(scene.id) else design,
        }
    return rows


def _upstream(chapter, command):
    """按打开时的正式章节核对，缺场不借相同场序或名称回填。"""
    current = ChapterRead.model_validate(chapter)
    if current.basis_version != command.upstream_version:
        raise HTTPException(409, "章节资料已变化，请重新查证")
    script = current.structured_script
    scene = next((row for row in script.scenes if row.id == command.scene_id), None) if script else None
    return {"当前正式剧本": scene.model_dump(mode="json", exclude_none=True) if scene else "没有对应场次",
            "当前章节原文": current.raw_text or "暂无原文"}


def _scene_design(plan, scene):
    """只读本场采用记录。人工例外覆盖共同决定，待核内容不当作定稿。"""
    direction = plan.direction.model_dump() if plan.direction else {}
    items = [item.id for item in scene.items]
    people = [person.id for person in scene.participants]
    targets = [scene.id, *items]
    decisions = {key: group["text"] for group in direction.get("shared", []) for key in group["targets"]}
    decisions.update(direction.get("decisions", {}))
    design: dict[str, object] = {"导演决定": {key: decisions[key] for key in targets if key in decisions}}
    for part, keys in (("camera", [scene.id]), ("art", [scene.id]), ("editing", [scene.id]),
                       ("performance", people), ("sound", items), ("blocking", items), ("cues", items)):
        reviews = plan.design_reviews.get(part, {})
        values = direction.get(part, {})
        design[part] = {key: "待核对" if reviews.get(key) else values[key] for key in keys if key in values}
    design["本场承接"] = [{"位置": row["target"], "事项": row["subject"], "所需依据": row["need"]}
                          for row in direction.get("carry", []) if row["target"] in items]
    design["连续性记录"] = [{"位置": row["edge"]["target"], "事项": row["edge"]["subject"],
                            "所需依据": row["need"], "处理": row.get("action") or "待核对"}
                           for row in direction.get("continuity", []) if row["edge"]["target"] in items]
    if plan.requirements:
        design["专业要求"] = {key: value for key, value in plan.requirements.model_dump().items()
                              if key.endswith("_requirements") and value}
    return design


def _kept_camera_shots(plan, scene_id):
    """只传同场的镜号和历史取舍，不从方案讨论外发画布手稿。"""
    if not plan.first_delivery or not plan.kept_designs:
        return []
    withdrawn = {row.card_id for row in plan.withdrawals}
    kept = {row.shot_id for batch in [plan.first_delivery, *plan.additions]
            for row in batch.added or [batch]
            if row.scene_id == scene_id and row.card_id not in withdrawn
            and "camera" in plan.kept_designs.get(row.card_id, {})}
    return [index for index, shot in enumerate(plan.shots, 1) if shot.id in kept]


def _basis(plan, command):
    if plan.revision != command.revision or command.scene_id not in plan.shooting_order:
        raise HTTPException(409, "方案版本或拍摄范围已变化，请重新选择场次")
    index, scene = next((i, row) for i, row in enumerate(plan.structured_script.scenes, 1)
                        if row.id == command.scene_id)
    camera = command.department == "camera"
    role = "摄影" if camera else "美术"
    count = None if command.has_reference else _opening_count(command.text)
    scope = f"前 {count} 场" if count else f"第 {index} 场"
    label = f"{plan.name} · {role} · {scope} · 修订 {plan.revision}"
    data: dict[str, object] = {"方案": label}
    if command.role_reference:
        return label, data
    if count:
        data["分场规划"] = _opening_basis(plan, command.department, count)
    else:
        data["已采用剧本"] = scene.model_dump(mode="json", exclude_none=True)
    if command.upstream_version:
        return label + " · 方案采用场次、当前正式同场与当前章节原文", data
    direction = plan.direction
    if direction:
        if direction.statement:
            data["导演阐述"] = direction.statement
        decision = (direction.camera if camera else direction.art).get(scene.id)
        if not count and decision and not plan.design_reviews.get(command.department, {}).get(scene.id):
            data[role + "设计"] = decision.text
    if not count and not command.has_reference and re.match(r"请?核对本场多专业设计(?:[，,。？?：: ]|$)", command.text):
        data["本场多专业设计"] = _scene_design(plan, scene)
    if camera and not count and not command.has_reference:
        if kept := _kept_camera_shots(plan, scene.id):
            data["摄影取舍记录"] = {"已选择保留画布的镜号": kept,
                               "说明": "尊重人工取舍，不重提这些镜头已拒绝的覆盖建议。现稿如有变化请核对设计差异。"}
    if plan.requirements:
        requirement = (plan.requirements.cinematography_requirements if camera
                       else plan.requirements.art_requirements)
        if requirement:
            data[role + "要求"] = requirement
    return label + " · 依据：" + "、".join(list(data)[1:]), data


async def discuss(db, chapter, plan_id, command):
    """短事务串行受理，重送只查回原请求。模型执行期间释放方案锁。"""
    from app.services.generation_canvas.assistant import CanvasAssistant, MODEL_DEADLINE_SECONDS

    key = (chapter.id, plan_id)
    plan = await db.get(ShootingPlan, key, with_for_update=True)
    if not plan:
        raise HTTPException(404, "找不到该拍摄方案")
    turns = await _turns(db, *key)
    for previous in turns:
        if previous.request_id == str(command.request_id):
            if previous.pending_request.get("canvas_generation", 0) != await _generation(db, *key):
                raise HTTPException(409, "对话已重置，请重新核对")
            item = PlanExchange.model_validate(previous)
            if item.command != command:
                raise HTTPException(409, "同一请求不能更换内容")
            if command.borrow:
                await borrow_basis(db, chapter, command.borrow, dispatch=False)
            if _uses_project(command):
                await require_project(db, chapter.project_id, "read")
            return item
    if turns:
        last = turns[-1]
        if last.pending_until and last.pending_until > assistant_lease_now():
            raise HTTPException(409, "请等待上一轮回复")
    view = shooting_plans.detail(plan)
    label, basis = _basis(view, command)
    reference = None
    if command.upstream_version:
        basis.update(_upstream(chapter, command))
        reference = (command, None)
    elif command.borrow:
        selected = await borrow_basis(db, chapter, command.borrow)
        reference = (command, selected)
        basis["本轮只读参考"] = selected
        label += " · 仅本轮参考 " + selected["来源"]
    elif command.role_reference:
        selected = await role_basis(db, chapter, plan, view, command)
        reference = (command, selected)
        basis["角色与造型"] = selected
        label = (f'{basis["方案"]} · @{selected["参与者"]} · {selected["参与位置"]} / '
                 f'{selected["动作编号"]} · {selected["阅读范围"]}')
    required = set(skill_mentions(command.text)) - {"plan"}
    required.add("shot-staging")
    if "分场规划" in basis:
        required.add("script-planning")
    if required.difference(skill_catalog()):
        raise HTTPException(409, "指定的专业技能不可用，无法按该方法讨论。可在专业区手动编辑，或调整要求后重试。")
    generation, after, canvas_turns = await canvas_discussion(db, plan, chapter.project_id)
    assistant = CanvasAssistant(db, chapter.project_id)
    model_info = await assistant.resolve_model(None)
    model, _, capability = model_info
    request = command.model_dump(mode="json")
    require_new_intent(request, None, turns)
    user = request_initiator(db)
    sequence = len(turns) + 1
    access = PlanAgentAccess(db.access, chapter.project_id, (*key, sequence, user), plan.revision, uuid4().hex, reference)
    row = PlanAssistantTurn(chapter_id=chapter.id, plan_id=plan_id, sequence=sequence,
                            request_id=str(command.request_id), pending_token=access.token,
                            label=label, model_id=model.id, initiator=user,
                            pending_until=assistant_lease_now() + timedelta(seconds=MODEL_DEADLINE_SECONDS))
    execution = accept_turn(access, row, request, model.id, capability, MODEL_DEADLINE_SECONDS, None)
    row.pending_request = {"command": request, "execution_progress": execution,
                           "after_canvas_sequence": after, "canvas_generation": generation}
    db.add(row)
    await db.commit()

    messages = [] if reference else discussion_messages(_current_exchanges(turns, generation), canvas_turns)
    messages.append(HumanMessage(content=command.text))
    try:
        reply, skills, _ = await assistant.discuss_plan(messages, basis, model_info, access)
        await access.verify()
    except Exception:
        row.pending_until = None
        await db.commit()
        raise
    row.reply = reply
    row.skills = [skill.model_dump(mode="json") for skill in skills]
    row.pending_until = None
    await db.commit()
    return PlanExchange.model_validate(row)
