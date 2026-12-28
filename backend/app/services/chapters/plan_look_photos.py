"""出镜位置的套内选图。当前主图、角度和常用套均不参与解析。"""
from fastapi import HTTPException

from app.models.character_looks import CharacterLook, CharacterLookImage
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.production_objects import FixedLookPhoto
from app.services.chapters.plan_actor_photos import show_photos as show_actor_photos, visual_position
from app.services.chapters.production_objects import enumerate_objects
from app.services.chapters.scene_character import pending_items
from app.services.studio.character_looks import require_character, verify_image_storage
from app.services.studio.files import require_available_file
from app.services.studio.image_upload import require_readable_image
from app.services.studio.project_access import allows_chapter, require_project


async def _source(db, chapter, photo, saving):
    """与移除共用角色锁，再核对套别、成员、原件和当前授权。"""
    role = await require_character(db, photo.character_id, write=False, stable_read=saving)
    if role.project_id != chapter.project_id:
        raise HTTPException(409, "请选择本项目角色的定妆照")
    look = await db.get(CharacterLook, photo.look_id, populate_existing=True)
    if not look or look.id != photo.look_id or look.character_id != role.id:
        raise HTTPException(409, "请核对套别所属角色")
    image = await db.get(CharacterLookImage, photo.look_image_id, populate_existing=True)
    if not image or image.id != photo.look_image_id or image.look_id != look.id or image.file_id != photo.file_id:
        raise HTTPException(409, "请重新选择套内图片")
    file = await require_available_file(db, file_id=image.file_id, expected_type="image", lock=saving)
    if saving:
        await require_readable_image(db.access.storage, file, "定妆照")
        await require_project(db, chapter.project_id, "read")
        if not await allows_chapter(db, chapter, "read") or not await allows_chapter(db, chapter, "update"):
            raise HTTPException(403, "无法保存方案")
    else:
        await verify_image_storage(db.access.storage, file, "定妆照")
    return look.name


async def choose_look_photo(db, chapter, plan, change):
    """只替换一个参与位置。来源失效仍可解除。"""
    target = change.model_dump(exclude={"photo"})
    saved = plan.design_data or {}
    rows = [row for row in saved.get("_look_photos", []) if any(row[k] != v for k, v in target.items())]
    script = AdoptedScript.model_validate(plan.structured_script)
    items = {item.id: item for scene in script.scenes for item in scene.items}
    for obj in enumerate_objects(script, plan.manual_objects, plan.arrangements):
        for use in obj.uses:
            if any(getattr(use, k) != v for k, v in target.items()):
                continue
            if change.photo:
                role = (plan.arrangements or {}).get(use.participant_id, {}).get("character_id")
                method = next(((row.get("choice") or {}).get("method") for row in plan.object_designs or []
                               if row["scene_id"] == use.scene_id and row["object_id"] == obj.id), None)
                if role != change.photo.character_id:
                    raise HTTPException(422, "请核对本场制作角色")
                if (not visual_position(use, items) or use.review_reason
                        or use.scene_id not in plan.shooting_order or method in ("exclude", "defer")
                        or pending_items(plan.structured_script).intersection(target.values())):
                    raise HTTPException(422, "请核对出镜位置与制作角色")
                await _source(db, chapter, change.photo, True)
                rows.append(dict(target, object_id=obj.id, **change.photo.model_dump()))
            plan.design_data = dict(saved, _look_photos=rows)
            return
    raise HTTPException(422, "请选择本方案已列入的参与位置")


async def show_photos(db, chapter, plan, view):
    """公开回读逐处核实成员归属，不向专业设计输入追加参考图。"""
    await show_actor_photos(db, chapter, plan, view)
    photos = {(row["scene_id"], row["participant_id"], row["item_id"]): row
              for row in (plan.design_data or {}).get("_look_photos", [])}
    if not photos:
        return view
    items = {item.id: item for scene in view.structured_script.scenes for item in scene.items}
    for obj in view.production_objects:
        for use in obj.uses:
            row = photos.get((use.scene_id, use.participant_id, use.item_id))
            if not row:
                continue
            if use.character_id != row["character_id"] or not visual_position(use, items):
                use.look_photo_unavailable = True
                continue
            photo = FixedLookPhoto(character_id=row["character_id"], look_id=row["look_id"],
                                   look_image_id=row["look_image_id"], file_id=row["file_id"],
                                   purpose=row["purpose"], order=row["order"])
            try:
                use.look_photo_name = await _source(db, chapter, photo, False)
                use.look_photo = photo
            except HTTPException as exc:
                if exc.status_code not in (403, 404, 409, 410, 422):
                    raise
                use.look_photo_unavailable = True
    return view
