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
from app.models.canvas_assistant import PlanAssistantTurn
from app.models.studio_projects import ShootingPlan
from app.schemas.plan_assistant import PlanExchange
from app.services.chapters import shooting_plans
from app.services.chapters.plan_role_reference import role_basis
from app.services.chat.compaction import RECENT_COMPLETE_TURNS
from app.services.generation_canvas.assistant import CanvasAssistant, MODEL_DEADLINE_SECONDS
from app.services.generation_canvas.assistant_access import AssistantDispatch
from app.services.generation_canvas.assistant_checkpoint import assistant_lease_now
from app.services.generation_canvas.assistant_execution import accept_turn, require_new_intent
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
                if await role_basis(check, chapter, current, shooting_plans.detail(current), command) != original:
                    raise HTTPException(409, "引用依据已变化，请重新选择")


async def _turns(db, chapter_id, plan_id):
    return (await db.scalars(select(PlanAssistantTurn).filter_by(
        chapter_id=chapter_id, plan_id=plan_id, initiator=request_initiator(db))
        .order_by(PlanAssistantTurn.sequence))).all()


async def history(db, chapter_id, plan_id):
    """保留原场次、版本与专业，未核实完成的请求不当作回复。"""
    exchanges = [PlanExchange.model_validate(row) for row in await _turns(db, chapter_id, plan_id)]
    if any(_uses_project(item.command) for item in exchanges):
        chapter = await require_chapter(db, chapter_id, "read")
        if not await allows_project(db, chapter.project_id, "read"):
            return [item for item in exchanges if not _uses_project(item.command)]
    return exchanges


def _uses_project(command):
    return command.role_reference and command.role_reference.details


def _opening_count(text):
    """只认明确询问开头若干场的句式，其他提问保留选中场次。"""
    match = re.match(r"^(?:请问|请帮我)?(?:怎样|如何|怎么)(?:才能|能)?(?:让|把)?前\s*([一二两三四五六七八九1-9])\s*场", text)
    if not match:
        return None
    number = match[1].replace("两", "二")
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


def _basis(plan, command):
    if plan.revision != command.revision or command.scene_id not in plan.shooting_order:
        raise HTTPException(409, "方案版本或拍摄范围已变化，请重新选择场次")
    index, scene = next((i, row) for i, row in enumerate(plan.structured_script.scenes, 1)
                        if row.id == command.scene_id)
    camera = command.department == "camera"
    role = "摄影" if camera else "美术"
    count = None if command.role_reference else _opening_count(command.text)
    scope = f"前 {count} 场" if count else f"第 {index} 场"
    label = f"{plan.name} · {role} · {scope} · 修订 {plan.revision}"
    data = {"方案": label}
    if command.role_reference:
        return label, data
    if count:
        data["分场规划"] = _opening_basis(plan, command.department, count)
    else:
        data["已采用剧本"] = scene.model_dump(mode="json", exclude_none=True)
    direction = plan.direction
    if direction:
        if direction.statement:
            data["导演阐述"] = direction.statement
        decision = (direction.camera if camera else direction.art).get(scene.id)
        if not count and decision and not plan.design_reviews.get(command.department, {}).get(scene.id):
            data[role + "设计"] = decision.text
    if plan.requirements:
        requirement = (plan.requirements.cinematography_requirements if camera
                       else plan.requirements.art_requirements)
        if requirement:
            data[role + "要求"] = requirement
    return label + " · 依据：" + "、".join(list(data)[1:]), data


async def discuss(db, chapter, plan_id, command):
    """短事务串行受理，重送只查回原请求。模型执行期间释放方案锁。"""
    key = (chapter.id, plan_id)
    plan = await db.get(ShootingPlan, key, with_for_update=True)
    if not plan:
        raise HTTPException(404, "找不到该拍摄方案")
    turns = await _turns(db, *key)
    exchanges = [PlanExchange.model_validate(item) for item in turns]
    for item in exchanges:
        if item.command.request_id == command.request_id:
            if item.command != command:
                raise HTTPException(409, "同一请求不能更换内容")
            if _uses_project(command):
                await require_project(db, chapter.project_id, "read")
            return item
    if exchanges:
        last = turns[-1]
        if last.pending_until and last.pending_until > assistant_lease_now():
            raise HTTPException(409, "请等待上一轮回复")
    view = shooting_plans.detail(plan)
    label, basis = _basis(view, command)
    reference = None
    if command.role_reference:
        selected = await role_basis(db, chapter, plan, view, command)
        reference = (command, selected)
        basis["角色与造型"] = selected
        label = (f'{basis["方案"]} · @{selected["参与者"]} · {selected["参与位置"]} / '
                 f'{selected["动作编号"]} · {selected["阅读范围"]}')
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
    row.pending_request = {"command": request, "execution_progress": execution}
    db.add(row)
    await db.commit()

    messages = []
    for item in exchanges[-RECENT_COMPLETE_TURNS:]:
        if item.reply and not reference and not item.command.role_reference:
            messages.extend([HumanMessage(content=item.label + "\n" + item.command.text), AIMessage(content=item.reply)])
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
