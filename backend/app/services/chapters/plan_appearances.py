"""把已选镜头的制作对应固定到各镜，共享文字只存放在描述卡上。"""
from collections import Counter
from uuid import uuid4

from fastapi import HTTPException

from app.schemas.generation_canvas import (
    CharacterDescriptionCard, CostumeDescriptionCard, DeliveredAppearance, ObjectDescriptionCard,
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
            # 已决定的本镜引用（含明确不用或待核对）不能退回本场图片。
            inherit = design and not (player and player.reference) and not use.review_reason and (
                not use.look_id or use.look_id == design.look_id)
            basis.appearances.append(DeliveredAppearance(
                object_id=obj.id, look_id=key[1], look_name=look.name if look else "",
                card_id=ids[key], item_id=use.item_id, participant_id=use.participant_id,
                name=member.name if member else obj.name, position=use.position or (member.position if member else ""),
                state=use.state, variation=design.variation if design else "",
                reference_file_id=design.reference_file_id if inherit else None,
                reference_note=design.reference_note if inherit else "",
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
