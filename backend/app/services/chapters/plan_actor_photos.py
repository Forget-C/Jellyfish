"""本次出镜的一张固定档案照。方案是唯一使用记录，预览不写入。"""

from fastapi import HTTPException

from app.models.studio import Actor, ActorImage
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.production_objects import FixedActorPhoto
from app.services.chapters.production_objects import enumerate_objects
from app.services.chapters.scene_character import pending_items
from app.services.studio.asset_access import require_asset_scope, require_candidate_reference, verify_actor_member
from app.services.studio.character_looks import verify_image_storage
from app.services.studio.files import require_available_file
from app.services.studio.image_upload import require_readable_image
from app.services.studio.project_access import allows_chapter, require_project


async def require_photo(db, chapter, photo, *, saving):
    """与移除操作按演员、成员、原件顺序互斥。只有明确借图才接受库演员。"""
    await require_project(db, chapter.project_id, "read")
    actor = await db.get(Actor, photo.actor_id, with_for_update=saving, populate_existing=True)
    scope = None if photo.borrowed else chapter.project_id
    if not actor or actor.id != photo.actor_id or actor.project_id != scope:
        raise HTTPException(409, "请重新核对档案照来源")
    await require_asset_scope(db, scope, "read")
    image = await db.get(ActorImage, photo.image_id, with_for_update=saving, populate_existing=True)
    if not image or image.id != photo.image_id or image.actor_id != actor.id or image.file_id != photo.file_id:
        raise HTTPException(409, "档案照已变化，请重新选择")
    if saving:
        file = await require_candidate_reference(db, chapter.project_id, photo.file_id)
        await require_readable_image(db.access.storage, file, "档案照")
        await verify_actor_member(db)
        if not await allows_chapter(db, chapter, "update") or not await allows_chapter(db, chapter, "read"):
            raise HTTPException(403, "无法保存方案")
        await require_project(db, chapter.project_id, "read")
    else:
        file = await require_available_file(db, file_id=photo.file_id, lock=False, expected_type="image")
        await verify_image_storage(db.access.storage, file, "档案照")


def visual_position(use, items):
    """人工方式优先。仅出声即使借助媒介也不使用视觉参考。"""
    detail = items[use.item_id].participation.get(use.participant_id)
    modes = use.modes if use.modes is not None else detail.modes if detail else []
    return not modes or ("voice" not in modes and any(mode != "mentioned" for mode in modes))


async def choose_photo(db, chapter, plan, change):
    """按稿内具体参与位置替换或解除，不改变同人物、同原件的其他使用。"""
    saved = plan.design_data or {}
    target = change.model_dump(exclude={"photo"})
    rows = [row for row in saved.get("_actor_photos", []) if any(row[k] != v for k, v in target.items())]
    script = AdoptedScript.model_validate(plan.structured_script)
    items = {item.id: item for scene in script.scenes for item in scene.items}
    for obj in enumerate_objects(script, plan.manual_objects, plan.arrangements):
        for use in obj.uses:
            if any(getattr(use, k) != v for k, v in target.items()):
                continue
            if change.photo:
                design = next((row for row in plan.object_designs or []
                               if row["scene_id"] == use.scene_id and row["object_id"] == obj.id), {})
                method = (design.get("choice") or {}).get("method")
                if not visual_position(use, items):
                    raise HTTPException(422, "请为实际出镜位置选用档案照")
                if (use.scene_id not in plan.shooting_order or use.review_reason
                        or pending_items(plan.structured_script).intersection(target.values())
                        or method not in (None, "independent")):
                    raise HTTPException(422, "请先核对本场制作取舍和拍摄范围")
                await require_photo(db, chapter, change.photo, saving=True)
                rows.append(dict(target, object_id=obj.id, **change.photo.model_dump()))
            plan.design_data = dict(saved, _actor_photos=rows)
            return
    raise HTTPException(422, "请选择本方案已列入的参与位置")


async def show_photos(db, chapter, plan, view):
    """公开详情重新核对来源。来源不可见时保留解除入口，不公开原件和演员。"""
    photos = {(row["scene_id"], row["participant_id"], row["item_id"]): row
              for row in (plan.design_data or {}).get("_actor_photos", [])}
    if photos:
        items = {item.id: item for scene in view.structured_script.scenes for item in scene.items}
        checked = {}
        for obj in view.production_objects:
            for use in obj.uses:
                row = photos.get((use.scene_id, use.participant_id, use.item_id))
                if row and not visual_position(use, items):
                    use.photo_unavailable = True
                elif row:
                    photo = FixedActorPhoto(actor_id=row["actor_id"], image_id=row["image_id"],
                                            file_id=row["file_id"], purpose=row["purpose"],
                                            borrowed=row.get("borrowed", False))
                    key = (photo.actor_id, photo.image_id, photo.file_id, photo.borrowed)
                    if key not in checked:
                        try:
                            await require_photo(db, chapter, photo, saving=False)
                            checked[key] = True
                        except HTTPException as exc:
                            if exc.status_code not in (403, 404, 409, 410, 422):
                                raise
                            checked[key] = False
                    if checked[key]:
                        use.actor_photo = photo
                    else:
                        use.photo_unavailable = True
    return view
