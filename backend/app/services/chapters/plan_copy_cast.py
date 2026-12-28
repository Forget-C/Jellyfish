"""只重建目标剧本仍可对应的正式决定。预览和创建都执行与手动选用相同的核验。"""
from fastapi import HTTPException

from app.models.studio_assets import Character
from app.schemas.studio.production_objects import ActorPhotoChoice, LookPhotoChoice, SceneCharacter
from app.schemas.studio.shooting_plans import LocalCast, PlanCast
from app.services.chapters.local_cast import save_local_cast, show_cast
from app.services.chapters.plan_actor_photos import choose_photo
from app.services.chapters.plan_cast import cast_actor
from app.services.chapters.plan_look_photos import choose_look_photo, show_photos
from app.services.chapters.scene_character import select_character
from app.services.chapters.shooting_plans import detail


async def copy_cast(db, chapter, source, target, included, mapping):
    """按参与者拷贝本场决定，按动作拷贝替身和图片。失效决定不能悄悄改为沿用。"""
    view = detail(source)
    view.production_objects = [obj for obj in view.production_objects if obj.id in included]
    await show_cast(db, chapter, source, view)
    await show_photos(db, chapter, source, view)
    # 换稿可能删除首次出镜。角色和本场决定从目标稿仍存在的参与位置核验。
    anchors = {use.participant_id: use.item_id for obj in detail(target).production_objects
               for use in obj.uses if use.participant_id}
    people = set()
    roles = set()
    for obj in view.production_objects:
        for use in obj.uses:
            person = use.participant_id
            if person not in anchors or use.scene_id not in target.shooting_order or (mapping and person not in mapping.safe):
                continue
            position = dict(scene_id=use.scene_id, participant_id=person, item_id=anchors[person])
            role = use.character_id
            if role and person not in people:
                people.add(person)
                await select_character(db, chapter.project_id, target, SceneCharacter(**position, character_id=role))
                if role in view.plan_cast and role not in roles:
                    roles.add(role)
                    character = await db.get(Character, role)
                    change = PlanCast(**position, character_id=role, actor_id=view.plan_cast[role].id,
                                      expected_default_actor_id=character.default_actor_id, expected_actor_id=None)
                    await cast_actor(db, chapter.project_id, target, change)
                if use.scene_cast:
                    await _local(db, chapter, target, position, use.scene_cast, "scene")
            if not use.item_id or (mapping and use.item_id not in mapping.safe):
                continue
            position['item_id'] = use.item_id
            if use.action_cast:
                await _local(db, chapter, target, position, use.action_cast, "action")
            if use.photo_unavailable or use.look_photo_unavailable:
                raise HTTPException(409, "请先核对来源方案的出镜图片")
            if use.actor_photo:
                await choose_photo(db, chapter, target, ActorPhotoChoice(**position, photo=use.actor_photo))
            if use.look_photo or use.no_look_photo:
                choice = LookPhotoChoice(**position, photo=use.look_photo, no_look_photo=use.no_look_photo)
                await choose_look_photo(db, chapter, target, choice)


async def _local(db, chapter, target, position, decision, scope):
    if decision.status != "valid":
        raise HTTPException(409, "请先核对来源方案的局部选角")
    change = LocalCast(**position, scope=scope, inherit=False, character_id=decision.character_id,
                       actor_id=decision.actor_id)
    await save_local_cast(db, chapter.project_id, target, change)
