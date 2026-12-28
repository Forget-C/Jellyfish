"""方案按项目制作角色保存实际演员，与项目默认、定妆照和已受理任务分开。"""
from fastapi import HTTPException

from app.models.studio_assets import Actor, Character
from app.services.chapters.scene_character import select_character


async def cast_actor(db, project_id, plan, edit):
    """复用本场入口的资格核对。禁止借选角改换角色或批准尚待核对的位置。"""
    if (plan.arrangements or {}).get(edit.participant_id, {}).get("character_id") != edit.character_id:
        raise HTTPException(422, "请先为本场参与者选用制作角色")
    await select_character(db, project_id, plan, edit)
    character = await db.get(Character, edit.character_id)
    cast = dict((plan.design_data or {}).get("_plan_cast", {}))
    current = cast.get(edit.character_id, {}).get("id")
    if character.default_actor_id != edit.expected_default_actor_id or current != edit.expected_actor_id:
        raise HTTPException(409, "选角已变化，请重新核对项目默认和方案人选")
    if edit.actor_id is None:
        cast.pop(edit.character_id, None)
    else:
        actor = await db.get(Actor, edit.actor_id, with_for_update=True, populate_existing=True)
        if not actor or actor.id != edit.actor_id or actor.project_id != project_id:
            raise HTTPException(422, "请选择本项目可用的演员")
        cast[edit.character_id] = {"id": actor.id, "name": actor.name}
    plan.design_data = dict(plan.design_data or {}, _plan_cast=cast)
