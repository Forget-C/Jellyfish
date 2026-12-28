"""把已选镜头的制作对应固定到各镜，共享文字只存放在描述卡上。"""
from collections import Counter
from uuid import uuid4

from fastapi import HTTPException

from app.schemas.generation_canvas import (
    CharacterDescriptionCard, CostumeDescriptionCard, DeliveredCasting, DeliveredAppearance, ObjectDescriptionCard,
    PlaceDescriptionCard, PropDescriptionCard,
)


def _description(obj, design, look, locator):
    purposes = design.purposes if design else []
    card = CharacterDescriptionCard
    if obj.source == "location" or "location" in purposes:
        card = PlaceDescriptionCard
    elif obj.source == "prop" or "prop" in purposes:
        card = PropDescriptionCard
    elif purposes == ["costume"]:
        card = CostumeDescriptionCard
    return card(id=uuid4().hex, object_id=uuid4().hex, name=obj.name[:255],
                text=look.description if look else "", source_locator=locator)


def _uses(plan, scene, shot):
    """采用明确关联条目的对象、本场空间及已核定独立制作的方案原创对象。剧本投影已排除仅提及者。"""
    designs = {d.object_id: d for d in plan.object_designs or [] if d.scene_id == scene.id}
    members = {p.id: p for p in scene.participants}
    for obj in plan.production_objects:
        design = designs.get(obj.id)
        if design and design.choice and design.choice.method in {"exclude", "defer"}:
            continue
        scene_wide = obj.source == "location" or (
            obj.source == "manual" and design and design.choice and design.choice.method == "independent")
        for use in obj.uses:
            if use.scene_id != scene.id:
                continue
            if use.item_id in shot.item_ids or (not use.item_id and scene_wide and shot.picture):
                yield obj, design, use, members.get(use.participant_id)


def _casting(plan, use, player):
    local = use.action_cast or use.scene_cast
    if not local and not use.character_id:
        return None
    if local and local.status != "valid":
        raise HTTPException(409, "请核对本次出镜选角")
    actor = plan.plan_cast.get(use.character_id)
    if not local and actor and actor.unavailable:
        raise HTTPException(409, "请重新核对方案选角")
    explicit = player and player.reference
    if not explicit and (use.look_photo_unavailable or (use.look_photo and use.review_reason)):
        raise HTTPException(409, "请重新核实套内图片")
    photo = None if explicit else use.look_photo
    return DeliveredCasting(
        character_id=local.character_id if local else use.character_id,
        character_name=local.character_name if local else use.character_name or "",
        actor_id=local.actor_id if local else actor.id if actor else None,
        actor_name=local.actor_name if local else actor.name if actor else None,
        scope="action" if use.action_cast else "scene" if local else "plan",
        photo=photo, angle=use.look_angle if photo else None,
        photo_actor_id=use.look_actor.id if photo and use.look_actor else None,
        omitted=bool(not explicit and use.no_look_photo),
    )


def _references(plan, design, use, player):
    """首交和增量使用同一条继承规则，明确不用也属于已作决定。"""
    casting = _casting(plan, use, player)
    if casting and casting.photo:
        return casting, casting.photo.file_id, casting.photo.purpose
    if (player and player.reference) or (casting and casting.omitted):
        return casting, None, ""
    if design and not use.review_reason and (not use.look_id or use.look_id == design.look_id):
        return casting, design.reference_file_id, design.reference_note
    return casting, None, ""


def updated_appearances(plan, basis, shot):
    """已交付位置只能按原对象和剧本位置更新，不猜测新形象对应。"""
    players = {p.participant_id: p for p in shot.staging.players} if shot.staging else {}
    uses = {(obj.id, use.item_id, use.participant_id): (design, use)
            for scene in plan.structured_script.scenes if any(i.id in shot.item_ids for i in scene.items)
            for obj, design, use, _ in _uses(plan, scene, shot)}
    rows = []
    for row in basis.appearances:
        entry = uses.get((row.object_id, row.item_id, row.participant_id))
        if not entry:
            rows.append(row)
            continue
        design, use = entry
        casting, file_id, note = _references(plan, design, use, players.get(use.participant_id))
        if (casting, file_id, note) == (row.casting, row.reference_file_id, row.reference_note):
            rows.append(row)
            continue
        look = use.look_id or (design.look_id if design else None)
        if row.look_id != (str(look) if look else None):
            raise HTTPException(409, "请核对本镜采用的对象形象")
        rows.append(row.model_copy(update=dict(casting=casting, reference_file_id=file_id, reference_note=note)))
    return rows


def appearance_cards(fixed, plan, selected, existing=()):
    """用方案对象与形象二元组复用已交付的卡号，默认形象与任何具名形象分开。"""
    ids = {(a.object_id, a.look_id): a.card_id for basis in fixed.shot_basis.values() for a in basis.appearances}
    looks = {(row.object_id, str(row.id)): row for row in plan.shared_looks or []}
    names = {(card.type, card.name.strip()) for card in existing if isinstance(card, ObjectDescriptionCard)}
    cards = []
    for scene, shot, card in selected:
        basis = fixed.shot_basis[card.id]
        players = {p.participant_id: p for p in shot.staging.players} if shot.staging else {}
        scenes = [s for s in plan.structured_script.scenes
                  if any(row.id == s.id for row in basis.cross_scenes)] if basis.cross_scenes else [scene]
        for obj, design, use, member in (use for s in scenes for use in _uses(plan, s, shot)):
            look_id = use.look_id or (design.look_id if design else None)
            key = (obj.id, str(look_id) if look_id else None)
            look = looks.get(key)
            if look_id and not look:
                raise HTTPException(409, "请核对本镜采用的对象形象")
            if key not in ids:
                description = _description(obj, design, look, plan.name)
                ids[key] = description.id
                cards.append((key, description))
            player = players.get(use.participant_id)
            casting, file_id, note = _references(plan, design, use, player)
            basis.appearances.append(DeliveredAppearance(
                casting=casting,
                object_id=obj.id, look_id=key[1], look_name=look.name if look else "",
                card_id=ids[key], item_id=use.item_id, participant_id=use.participant_id,
                name=member.name if member else obj.name, position=use.position or (member.position if member else ""),
                state=use.state, variation=design.variation if design else "",
                reference_file_id=file_id,
                reference_note=note,
            ))
    # 收齐本批与历史实际对应后，只给新卡消歧，保留画布已有名称。
    counts = Counter(object_id for object_id, _ in ids)
    for key, description in cards:
        if key[1] and counts[key[0]] > 1:
            description.name = f"{description.name}-{looks[key].name}"[:255]
        base = description.name
        number = 1
        while (description.type, description.name.strip()) in names:
            number += 1
            suffix = f"（{number}）"
            description.name = base[:255 - len(suffix)] + suffix
        names.add((description.type, description.name.strip()))
    return [description for _, description in cards]
