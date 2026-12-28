"""本场或一条表演位置的选角。局部制作角色与演员成对核对，原本场角色不变。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.models.studio_assets import Actor, Character
from app.schemas.studio.production_objects import LocalCastRead
from app.services.chapters.scene_character import pending_items, select_character


def _key(row):
    return row["scene_id"], row["participant_id"], row["item_id"]


async def save_local_cast(db, project_id, plan, edit):
    """沿用位置校验和项目锁，只有撤销才删除本层决定。"""
    base = (plan.arrangements or {}).get(edit.participant_id, {}).get("character_id")
    action = edit.scope == "action"
    if not base or (action and not edit.item_id) or (not action and edit.character_id != base):
        raise HTTPException(422, "请核对本场制作角色与动作位置")
    target = (edit.scene_id, edit.participant_id, edit.item_id if action else None)
    saved = plan.design_data or {}
    rows = {_key(row): row for row in saved.get("_local_cast", [])}
    selected = await select_character(db, project_id, plan, edit)
    if edit.inherit:
        if edit.actor_id or edit.character_id != base or target not in rows:
            raise HTTPException(422, "请核对要撤销的局部选角")
        del rows[target]
    else:
        actor = None
        if edit.actor_id:
            actor = await db.get(Actor, edit.actor_id, with_for_update=True, populate_existing=True)
            if not actor or actor.id != edit.actor_id or actor.project_id != project_id:
                raise HTTPException(422, "请选择本项目可用的演员")
        rows[target] = dict(scene_id=edit.scene_id, participant_id=edit.participant_id, item_id=target[2],
                            base_id=base, character_id=edit.character_id,
                            character_name=selected[edit.participant_id]["character_name"],
                            actor_id=edit.actor_id, actor_name=actor.name if actor else None)
    plan.design_data = dict(saved, _local_cast=list(rows.values()))


async def show_cast(db, chapter, plan, view):
    """只在公开回读装配，局部失效与待核对仍保留原决定，不以方案演员补位。"""
    rows = {_key(row): row for row in (plan.design_data or {}).get("_local_cast", [])}

    async def available(model, ids):
        if not ids:
            return set()
        return set(await db.scalars(select(model.id).where(
            model.project_id == chapter.project_id, model.id.in_(ids))))

    actor_ids = {actor.id for actor in view.plan_cast.values()}
    actor_ids.update(row["actor_id"] for row in rows.values() if row["actor_id"])
    actors = await available(Actor, actor_ids)
    for actor in view.plan_cast.values():
        actor.unavailable = actor.id not in actors
    if not rows:
        return
    characters = await available(Character, {row["character_id"] for row in rows.values()})
    pending = pending_items(plan.structured_script)
    deferred = {(row["scene_id"], row["object_id"]) for row in plan.object_designs or []
                if (row.get("choice") or {}).get("method") in ("defer", "exclude")}
    for obj in view.production_objects:
        for use in obj.uses:
            key = use.scene_id, use.participant_id, use.item_id
            for field, item in (("scene_cast", None), ("action_cast", use.item_id)):
                if field == "action_cast" and not item:
                    continue
                row = rows.get((use.scene_id, use.participant_id, item))
                if not row:
                    continue
                status = "valid"
                if row["character_id"] not in characters or (row["actor_id"] and row["actor_id"] not in actors):
                    status = "unavailable"
                elif (row["base_id"] != use.character_id or pending.intersection(key) or use.review_reason
                      or use.scene_id not in plan.shooting_order or (use.scene_id, obj.id) in deferred):
                    status = "review"
                setattr(use, field, LocalCastRead(**row, status=status))
