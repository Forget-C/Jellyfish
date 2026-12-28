"""出镜位置的套内选图。当前主图、角度和常用套均不参与解析。"""
from fastapi import HTTPException

from app.core.contracts.asset_prompts import LookActorRead
from app.models.studio_assets import Actor
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.schemas.studio.production_objects import FixedLookPhoto
from app.services.chapters.plan_actor_photos import show_photos as show_actor_photos, visual_position
from app.services.chapters.local_cast import show_cast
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
    return look, image.view_angle, LookActorRead.model_validate(image.actual_actor) if image.actual_actor else None


def _difference(view, use, actual):
    """按动作、本场、方案逐层取明确决定。失效或明确空选不回退。"""
    local = use.action_cast or use.scene_cast
    if local:
        current = local.actor_id if local.status == "valid" else None
    else:
        actor = view.plan_cast.get(use.character_id)
        current = actor.id if actor and not actor.unavailable else None
    if actual and current and actual.id != current:
        return {"actual_actor_id": actual.id, "cast_actor_id": current}
    return None


async def _retention(db, chapter, view, use, actual, retain):
    if not retain:
        return None
    if _difference(view, use, actual) != retain.model_dump():
        raise HTTPException(409, "选角差异已变化，请重新核对")
    actor = await db.get(Actor, retain.cast_actor_id, with_for_update=True, populate_existing=True)
    if not actor or actor.id != retain.cast_actor_id or actor.project_id != chapter.project_id:
        raise HTTPException(409, "选角已失效，请重新核对")
    return retain.model_dump()


def _bring_look(plan, object_id, change, source):
    """选图和本次形象共用一次修订。保留原有局部安排，复用时只允许采用已核对的项目字段。"""
    edit = change.bring
    key = str(edit.id)
    looks = {row["id"]: row for row in plan.shared_looks or []}
    current = looks.get(key)
    if edit.object_id != object_id or (current and current["object_id"] != object_id):
        raise HTTPException(422, "请选择当前制作对象的形象")
    if edit.create != (current is None):
        raise HTTPException(409, "请重新核对方案形象")
    if (source.name, source.description) != (edit.source_name, edit.source_description):
        raise HTTPException(409, "套别资料已改变，请重新核对")
    if current and (edit.name not in (current["name"], source.name)
                    or edit.description not in (current["description"], source.description)):
        raise HTTPException(422, "请选择保留原文或采用套别资料")
    if not current or (current["name"], current["description"]) != (edit.name, edit.description):
        origin = dict(name=source.name, character_id=source.character_id, look_id=source.id,
                      look_image_id=change.photo.look_image_id)
        looks[key] = dict(id=key, object_id=object_id, name=edit.name, description=edit.description,
                          imported_from=origin)
        plan.shared_looks = list(looks.values())
    entries = plan.arrangements or {}
    entry = entries.get(change.participant_id, {})
    uses = entry.get("uses", {})
    local = {**uses.get(change.item_id, {}), "look_id": key}
    plan.arrangements = {**entries, change.participant_id: {**entry, "uses": {**uses, change.item_id: local}}}


async def choose_look_photo(db, chapter, plan, change):
    """在同一修订内核实所有选中位置。任何一处不合格都不写回。"""
    from app.services.chapters.shooting_plans import detail
    if change.no_look_photo and change.photo:
        raise HTTPException(422, "不能同时指定和停用定妆照")
    if change.retain and not change.photo:
        raise HTTPException(422, "请选择要保留的定妆照")
    if change.bring and not change.photo:
        raise HTTPException(422, "带入形象须选定套内图片")
    view = detail(plan)
    if change.retain or change.update:
        await show_cast(db, chapter, plan, view)
    if change.update and (not change.photo or change.photo.borrowed or change.bring):
        raise HTTPException(422, "统一更新仅支持本角色定妆照")
    choices = [change]
    if change.update:
        for extra in change.update.additional:
            photo = change.photo.model_copy(update=dict(purpose=extra.purpose, order=extra.order))
            choices.append(change.model_copy(update=dict(
                scene_id=extra.scene_id, participant_id=extra.participant_id, item_id=extra.item_id,
                retain=extra.retain, photo=photo)))
    targets = {(row.scene_id, row.participant_id, row.item_id): row for row in choices}
    if len(targets) != len(choices):
        raise HTTPException(422, "请勿重复选用同一位置")
    saved = plan.design_data or {}
    previous = {(r["scene_id"], r["participant_id"], r["item_id"]): r for r in saved.get("_look_photos", [])}
    rows = [row for key, row in previous.items() if key not in targets]
    # 无图决定只占用出镜位置，不登记文件引用。改选、解除和批量更新只清除目标位置。
    omitted = [r for r in saved.get("_no_look_photos", [])
               if (r["scene_id"], r["participant_id"], r["item_id"]) not in targets]
    verified = None
    script = view.structured_script
    items = {item.id: item for scene in script.scenes for item in scene.items}
    for obj in view.production_objects:
        for use in obj.uses:
            key = use.scene_id, use.participant_id, use.item_id
            choice = targets.pop(key, None)
            if not choice:
                continue
            target = choice.model_dump(include={"scene_id", "participant_id", "item_id"})
            original = previous.get(key, {})
            if choice.no_look_photo:
                if not use.character_id or not visual_position(use, items):
                    raise HTTPException(422, "请核对出镜位置与制作角色")
                omitted.append(target)
            if choice.photo:
                role = use.character_id
                method = next(((row.get("choice") or {}).get("method") for row in plan.object_designs or []
                               if row["scene_id"] == use.scene_id and row["object_id"] == obj.id), None)
                if choice.photo.borrowed:
                    if not role or role == choice.photo.character_id or choice.bring or choice.retain:
                        raise HTTPException(422, "只能借用本项目另一角色的单张图片")
                elif role != choice.photo.character_id:
                    raise HTTPException(422, "请核对本场制作角色")
                if (not visual_position(use, items) or use.review_reason
                        or use.scene_id not in plan.shooting_order or method in ("exclude", "defer")
                        or pending_items(plan.structured_script).intersection(target.values())):
                    raise HTTPException(422, "请核对出镜位置与制作角色")
                if verified is None:
                    verified = await _source(db, chapter, choice.photo, True)
                source, _, actual = verified
                if choice.update:
                    local = use.action_cast or use.scene_cast
                    if choice.update.object_id != obj.id or (local and (
                            local.status != "valid" or local.character_id != role)):
                        raise HTTPException(422, "请单独核对制作对象和局部选角")
                    if choice.update.source_name != source.name:
                        raise HTTPException(409, "套别已变化，请重新核对")
                    if _difference(view, use, actual) and not choice.retain:
                        raise HTTPException(409, "请先核对本次出镜的选角差异")
                keep = await _retention(db, chapter, view, use, actual, choice.retain)
                row = dict(target, object_id=obj.id, **choice.photo.model_dump())
                # 用途可编辑。只有同一套内成员、原件和人选对才沿用确认。
                same = all(original.get(k) == row[k] for k in ("character_id", "look_id", "look_image_id", "file_id"))
                retained = original.get("retained", []) if same else []
                if keep and keep not in retained:
                    retained = [*retained, keep]
                if retained:
                    row["retained"] = retained
                rows.append(row)
                if choice.bring:
                    _bring_look(plan, obj.id, choice, source)
    if targets:
        raise HTTPException(422, "请选择本方案已列入的参与位置")
    plan.design_data = dict(saved, _look_photos=rows, _no_look_photos=omitted)


async def show_photos(db, chapter, plan, view):
    """公开回读逐处核实成员归属，不向专业设计输入追加参考图。"""
    await show_actor_photos(db, chapter, plan, view)
    photos = {(row["scene_id"], row["participant_id"], row["item_id"]): row
              for row in (plan.design_data or {}).get("_look_photos", [])}
    omitted = {(r["scene_id"], r["participant_id"], r["item_id"])
               for r in (plan.design_data or {}).get("_no_look_photos", [])}
    if not photos and not omitted:
        return view
    items = {item.id: item for scene in view.structured_script.scenes for item in scene.items}
    for obj in view.production_objects:
        for use in obj.uses:
            key = use.scene_id, use.participant_id, use.item_id
            use.no_look_photo = key in omitted
            row = photos.get(key)
            if not row:
                continue
            if (not row.get("borrowed") and use.character_id != row["character_id"]) or not visual_position(use, items):
                use.look_photo_unavailable = True
                continue
            photo = FixedLookPhoto(character_id=row["character_id"], look_id=row["look_id"],
                                   look_image_id=row["look_image_id"], file_id=row["file_id"],
                                   purpose=row["purpose"], order=row["order"], borrowed=row.get("borrowed", False))
            try:
                source, use.look_angle, use.look_actor = await _source(db, chapter, photo, False)
                use.look_photo_name = source.name
                use.look_retained = _difference(view, use, use.look_actor) in row.get("retained", [])
                use.look_photo = photo
            except HTTPException as exc:
                if exc.status_code not in (403, 404, 409, 410, 422):
                    raise
                use.look_photo_unavailable = True
    return view
