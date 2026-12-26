"""保存方案名称、要求、拍摄顺序和导演决定，沿用首次建立时的正式剧本和身份清单。"""
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.studio_projects import Chapter, ShootingPlan
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.projects import ChapterRead
from app.schemas.studio.shooting_plans import PlanRead, PlanSave, PlanSummary
from app.services.chapters.production_objects import arranged, enumerate_objects


async def summaries(db: AsyncSession, chapter_id: str) -> list[PlanSummary]:
    """列表不读取整套剧本。"""
    rows = await db.execute(select(ShootingPlan.id, ShootingPlan.name, ShootingPlan.revision)
                            .where(ShootingPlan.chapter_id == chapter_id)
                            .order_by(ShootingPlan.updated_at.desc(), ShootingPlan.id))
    return [PlanSummary.model_validate(row) for row in rows]


async def read(db: AsyncSession, chapter_id: str, plan_id: str) -> ShootingPlan:
    """按实际授权的章节查找，包括未知回执的核实。"""
    plan = await db.get(ShootingPlan, (chapter_id, plan_id))
    if not plan:
        raise HTTPException(404, "找不到该拍摄方案")
    return plan


def _validate_order(plan: ShootingPlan, order: list[str] | None) -> None:
    """范围只引用本方案正式剧本中的有效场次，不以场号或标题匹配。"""
    if order is None:
        return
    valid = {scene["id"] for scene in plan.structured_script["scenes"]}
    if len(set(order)) != len(order) or not valid.issuperset(order):
        raise HTTPException(422, "拍摄顺序包含重复或无效场次")


async def save(db: AsyncSession, chapter: Chapter, plan_id: str, body: PlanSave) -> ShootingPlan:
    """调用方先锁章。重放只返回当前值，改名不会切换到后来的剧本。"""
    if sum(bool(value) for value in (body.direction, body.add_object, body.arrangement)) > 1:
        raise HTTPException(422, "请分别保存导演决定、制作对象与参与安排")
    direction = body.direction.model_dump() if body.direction else None
    plan = await db.get(ShootingPlan, (chapter.id, plan_id), with_for_update=True)
    if body.direction_task_id and (not plan or not direction):
        raise HTTPException(422, "采用候选须指定已有方案和导演决定")
    arrangements = None
    if plan:
        if body.arrangement:
            arrangements = arranged(AdoptedScript.model_validate(plan.structured_script), plan.arrangements, body.arrangement)
        if body.basis_version != plan.basis_version:
            raise HTTPException(409, "方案依据不一致")
        _validate_order(plan, body.shooting_order)
        if body.add_object:
            for row in plan.manual_objects or []:
                if row["id"] == str(body.add_object.id):
                    if row != body.add_object.model_dump(mode="json"):
                        raise HTTPException(409, "制作对象编号已占用")
                    return plan
        if not body.arrangement and not body.add_object and direction is None and body.revision == 0 and plan.initial_name == body.name:
            return plan
        same_order = body.shooting_order is None or body.shooting_order == plan.shooting_order
        same_requirements = body.requirements is None or body.requirements.model_dump() == plan.requirements
        same_direction = direction is None or direction == plan.direction
        same_content = body.name == plan.name and same_order and same_direction and same_requirements
        same_arrangements = arrangements is None or arrangements == plan.arrangements
        if not body.add_object and body.revision + 1 == plan.revision and same_content and same_arrangements:
            return plan
        if plan.revision != body.revision:
            raise HTTPException(409, "方案已更新，请重新打开核对")
        if body.direction_task_id:
            from app.services.chapters.plan_direction import check_choice
            if not same_order or not same_requirements:
                raise HTTPException(409, "请先保存方案变化")
            await check_choice(db, chapter, plan, body.direction_task_id, direction)
        plan.name = body.name
        plan.revision += 1
    else:
        current = ChapterRead.model_validate(chapter)
        if body.revision or current.basis_version != body.basis_version:
            raise HTTPException(409, "正式章节已更新，请先核对差异")
        script = current.structured_script
        if not script or not script.identity_basis or script.identity_basis.status != "confirmed":
            raise HTTPException(409, "请先采用正式剧本并确认身份")
        if body.arrangement:
            arrangements = arranged(script, None, body.arrangement)
        plan = ShootingPlan(id=plan_id, chapter_id=chapter.id, name=body.name, initial_name=body.name,
                            basis_version=body.basis_version, revision=1, structured_script=script.model_dump(mode="json"))
        _validate_order(plan, body.shooting_order)
    if arrangements is not None:
        plan.arrangements = arrangements
    if body.add_object:
        if not any(s["id"] == body.add_object.scene_id for s in plan.structured_script["scenes"]):
            raise HTTPException(422, "制作对象须属于本方案场次")
        plan.manual_objects = [*(plan.manual_objects or []), body.add_object.model_dump(mode="json")]
    if direction is not None:
        # 场次和条目共用正式剧本的唯一编号空间，调整拍摄范围时保留已有决定。
        targets = {row["id"] for scene in plan.structured_script["scenes"] for row in [scene, *scene["items"]]}
        if not targets.issuperset(direction["decisions"]):
            raise HTTPException(422, "局部决定须属于本方案的场次或剧情条目")
        plan.direction = direction
    if not body.revision:
        db.add(plan)
    if body.requirements is not None:
        plan.requirements = body.requirements.model_dump()
    if body.shooting_order is not None:
        plan.selected_scenes = body.shooting_order
    await db.flush()
    return plan


def detail(plan: ShootingPlan) -> PlanRead:
    """按方案持有的剧本恢复直接列入和手动添加的制作对象。"""
    result = PlanRead.model_validate(plan)
    result.production_objects = enumerate_objects(result.structured_script, plan.manual_objects, plan.arrangements)
    return result
