"""只向方案讨论提供点名位置的已核实文本，不读取其他动作的造型或交付来源。"""

from fastapi import HTTPException

from app.services.chapters.local_cast import show_cast
from app.services.chapters.plan_look_photos import show_photos
from app.services.studio.character_looks import require_character
from app.services.studio.project_access import require_project


def _actor(view, use):
    """局部明确空选、失效或待核对均不能回退至方案演员。"""
    local = use.action_cast or use.scene_cast
    if local:
        if local.status != "valid":
            raise HTTPException(409, "局部选角已过期或待核对")
        return {"范围": "动作" if use.action_cast else "本场", "角色": local.character_name,
                "演员": local.actor_name or "明确暂不选角"}
    actor = view.plan_cast.get(use.character_id)
    if actor and actor.unavailable:
        raise HTTPException(409, "方案演员已不可用")
    return {"范围": "方案", "角色": use.character_name, "演员": actor.name if actor else "未选"}


async def role_basis(db, chapter, plan, view, command):
    """只在本次临时视图中缩小范围，沿用公开回读对局部选角和套内图片的核验。"""
    ref = command.role_reference
    scene = next((row for row in view.structured_script.scenes if row.id == command.scene_id), None)
    if not scene or scene.id not in view.shooting_order:
        raise HTTPException(409, "场次已过期，请重新引用")
    participant = next((p for p in scene.participants if p.id == ref.participant_id), None)
    item = next((i for i in scene.items if i.id == ref.item_id), None)
    positions = [(obj, use) for obj in view.production_objects for use in obj.uses
                 if use.scene_id == scene.id and use.participant_id and use.item_id]
    matches = [(obj, use) for obj, use in positions
               if (use.participant_id, use.item_id) == (ref.participant_id, ref.item_id)]
    if not participant or not item or len(matches) != 1:
        raise HTTPException(409, "参与位置已过期，请重新引用")
    obj, use = matches[0]
    summary = {"参与者": participant.name, "参与位置": participant.id, "动作编号": item.id,
               "位置": use.position or participant.position, "本场位置总数": len(positions),
               "阅读范围": "仅本位置摘要，动作与造型正文未读。其他位置及分页未读，不推断原值。"}
    if not ref.details:
        return summary
    await require_project(db, chapter.project_id, "read")
    await require_project(db, chapter.project_id, "execute")
    obj.uses = [use]
    view.production_objects = [obj]
    await show_cast(db, chapter, plan, view)
    await show_photos(db, chapter, plan, view)
    if use.review_reason or use.look_photo_unavailable:
        raise HTTPException(409, "引用已过期或不可用，请重新核对选角和选图")
    local = use.action_cast or use.scene_cast
    character_id = local.character_id if local else use.character_id
    if character_id:
        role = await require_character(db, character_id, write=False)
        if role.project_id != chapter.project_id:
            raise HTTPException(403, "无权读取该角色")
    summary.update({"阅读范围": "仅本位置已读正文，其他位置及分页未读。未看图片内容，不推断原值。",
                    "动作": item.text, "状态": use.state, "选角": _actor(view, use)})
    if use.look_id:
        look = next((row for row in view.shared_looks or []
                     if str(row.id) == str(use.look_id) and row.object_id == obj.id), None)
        if not look:
            raise HTTPException(409, "方案形象已过期")
        summary["方案形象"] = {"名称": look.name, "描述": look.description}
    photo = use.look_photo
    if photo:
        summary["选图"] = {"定妆套": use.look_photo_name, "套编号": photo.look_id,
                         "图片编号": photo.look_image_id, "角度": use.look_angle,
                         "实际演员": use.look_actor.name if use.look_actor else "未记录",
                         "用途": photo.purpose, "顺序": photo.order,
                         "借用": photo.borrowed, "保留差异": use.look_retained}
    else:
        summary["选图"] = "明确不用定妆照" if use.no_look_photo else "未指定定妆照"
    return summary
