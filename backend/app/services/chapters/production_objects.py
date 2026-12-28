"""只投影正式剧本中的明确引用和结构化地点、动作对象，不从正文猜测身份。"""
from fastapi import HTTPException

from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.production_objects import (ManualObject, ObjectDecision, ObjectDesign, ParticipantArrangement,
                                                  ProductionObject, ProductionUse)


def arranged(script: AdoptedScript, current: dict | None, edit: ParticipantArrangement) -> dict:
    """参与者编号在稿内唯一。只允许编辑实际列入的参与位置，保留其他条目的安排。"""
    pid = edit.participant_id
    target = next((use for obj in enumerate_objects(script) for use in obj.uses
                   if use.participant_id == pid and use.scene_id == edit.scene_id and use.item_id == edit.item_id), None)
    if not target:
        raise HTTPException(422, "请选择本方案已列入的参与位置")
    if edit.separate_medium and not target.medium_id:
        raise HTTPException(422, "本次参与未关联媒介物件")
    if edit.modes is not None:
        modes = set(edit.modes)
        if len(modes) != len(edit.modes) or {"present", "voice"} <= modes:
            raise HTTPException(422, "参与方式不能重复，在场与仅出声不能同时选择")
        if target.medium_id and "media" not in modes:
            raise HTTPException(422, "已关联媒介物件，请保留媒介呈现")
    entries = current or {}
    uses = entries.get(pid, {}).get("uses", {})
    local = {"position": edit.position, "state": edit.state}
    if edit.modes is not None:
        local["modes"] = edit.modes
    if edit.look_id:
        local["look_id"] = str(edit.look_id)
    if edit.separate_medium:
        local["separate_medium"] = True
    return {**entries, pid: {**entries.get(pid, {}), "separate": edit.separate, "uses": {**uses, edit.item_id or edit.scene_id: local}}}


def enumerate_objects(script: AdoptedScript, additions: list[dict] | None = None,
                      arrangements: dict | None = None) -> list[ProductionObject]:
    """身份与本稿对象分别按其编号复用，未绑定的地点和道具按原字段所在位置区分。"""
    entries: dict[str, ProductionObject] = {}
    identities = {row["owner"]: row for row in script.identity_basis.assignments} if script.identity_basis else {}
    names = {obj.id: obj.name for obj in script.objects}

    def include(source, key, name, use):
        if not name.strip():
            return
        identifier = f"participant:{use.participant_id}" if use.separate else f"{source}:{key}"
        if identifier not in entries:
            entries[identifier] = ProductionObject(id=identifier, source=source, source_id=key, name=name.strip(), uses=[])
        entries[identifier].uses.append(use)

    def participant(member, at):
        entry = (arrangements or {}).get(member.id, {})
        local = entry.get("uses", {}).get(at.item_id or at.scene_id, {})
        at.position = local.get("position", "")
        at.look_id = local.get("look_id")
        at.state = local.get("state", "")
        at.modes = local.get("modes")
        at.separate_medium = local.get("separate_medium", False)
        at.separate = entry.get("separate", False)
        if member.object_id:
            include("script", member.object_id, names[member.object_id], at)
        else:
            identity = identities.get(member.identity_id, {})
            if not member.role_id and len(identity.get("roles", [])) > 1:
                at.review_reason = "appearance"
            include("identity", member.identity_id, identity.get("name", member.name), at)

    for scene in script.scenes:
        include("location", scene.id, scene.location, ProductionUse(scene_id=scene.id))
        members = {p.id: p for p in scene.participants}
        for item in scene.items:
            use = ProductionUse(scene_id=scene.id, item_id=item.id)
            for header in item.joined:
                include("location", header.id, header.location, use)
            include("location", item.id, item.attributes.get("location", ""), use)
            if item.kind == "action":
                include("prop", item.id, item.attributes.get("objects", ""),
                        use.model_copy(update={"review_reason": "independent"}))
            media = {}
            listed = set()
            for pid in item.participant_ids:
                detail = item.participation.get(pid)
                if detail and detail.modes == ["mentioned"]:
                    continue
                at = ProductionUse(scene_id=scene.id, item_id=item.id, participant_id=pid,
                                   medium_id=detail.medium_id if detail else None)
                participant(members[pid], at)
                listed.add(members[pid].object_id)
                if at.separate_medium and at.medium_id:
                    media[at.medium_id] = names[at.medium_id]
            # 同一物件可能承载多个参与者，也可能已自行参与本项动作。
            for key, name in media.items():
                if key not in listed:
                    include("script", key, name, use)
        referenced = {pid for item in scene.items for pid in item.participant_ids}
        for member in scene.participants:
            if member.position.strip() and member.id not in referenced:
                participant(member, ProductionUse(scene_id=scene.id, participant_id=member.id))

    for row in additions or []:
        # 仅通过补查回执选用的对象保留原剧本条目。手动添加仍仅按场次。
        addition = dict(row)
        item_id = addition.pop("proposal_item", None)
        obj = ManualObject.model_validate(addition)
        include("manual", str(obj.id), obj.name,
                ProductionUse(scene_id=obj.scene_id, item_id=item_id, manual_mode=obj.mode))
    return list(entries.values())


def validate_designs(objects: list[ProductionObject], designs: list[dict]) -> None:
    """同场单列成员只能计入一个群体。拆分或合并参与者时也要避免悬空引用。"""
    available: dict[tuple[str, str], set[str | None]] = {}
    for obj in objects:
        for use in obj.uses:
            available.setdefault((use.scene_id, obj.id), set()).add(use.item_id)
    groups = {(row["scene_id"], row["object_id"]) for row in designs if row["total"]}
    parts = {(row["scene_id"], row["object_id"]): row["choice"]["part_of"]
             for row in designs if row.get("choice", {}).get("method") == "part"}
    counted = set()
    for row in designs:
        scene = row["scene_id"]
        if (scene, row["object_id"]) not in available:
            raise HTTPException(422, "请先清除受影响的对象用途，或选择本场制作对象")
        choice = row.get("choice")
        if choice:
            parent = choice["part_of"]
            if choice["method"] == "part":
                if (scene, parent) in parts or (scene, parent) not in available:
                    raise HTTPException(422, "请选择同场独立的所属对象")
            elif parent is not None:
                raise HTTPException(422, "仅作为其他对象一部分时可指定所属对象")
        references = {entry["item_id"] for entry in row["relations"]}
        if len(references) != len(row["relations"]) or not references <= available[scene, row["object_id"]]:
            raise HTTPException(422, "道具关系必须对应本场对象的参与位置，且不能重复")
        if len(row["purposes"]) != len(set(row["purposes"])):
            raise HTTPException(422, "制作用途不可重复")
        if len(row["members"]) > (row["total"] or 0):
            raise HTTPException(422, "单列人数不能超过群体总人数")
        for member in row["members"]:
            key = (scene, member)
            if key not in available or key in groups or key in counted:
                raise HTTPException(422, "请选择本场尚未计入其他群体的独立成员")
            counted.add(key)


def update_designs(current: list[dict], design: ObjectDesign | None, decision: ObjectDecision | None) -> list[dict]:
    """按场次和对象覆盖本次操作涉及的字段。重放时保留原顺序。"""
    rows = {(row["scene_id"], row["object_id"]): row for row in current}
    if design:
        key = (design.scene_id, design.object_id)
        previous = rows.get(key, {})
        choice = previous.get("choice")
        # 旧客户端省略图片字段时保留原选择，只有明确提交 null 才解除。
        retained = {field: previous[field] for field in ("reference_file_id", "reference_note")
                    if field not in design.model_fields_set and field in previous}
        design = design.model_copy(update=retained)
        if design.reference_file_id and not design.reference_note.strip():
            raise HTTPException(422, "请写明本场参考图的用途")
        if any((choice, design.look_id, design.variation, design.reference_note, design.total,
                design.purposes, design.members, design.relations)):
            rows[key] = design.model_dump(mode="json")
            if choice:
                rows[key]["choice"] = choice
        else:
            rows.pop(key, None)
    if decision:
        if len(set(decision.object_ids)) != len(decision.object_ids):
            raise HTTPException(422, "本场制作取舍不可重复选择同一对象")
        for obj in decision.object_ids:
            key = (decision.scene_id, obj)
            empty = ObjectDesign(scene_id=decision.scene_id, object_id=obj, purposes=[], members=[], relations=[])
            rows[key] = {**rows.get(key, empty.model_dump()), "choice": decision.choice.model_dump()}
    return list(rows.values())


def check_batch(objects: list[ProductionObject], current: list[dict], decision: ObjectDecision) -> None:
    """仅允许同场未决定的独立制作疑问一起处理。形象冲突必须单列。"""
    decided = {row["object_id"] for row in current if row["scene_id"] == decision.scene_id}
    eligible = {obj.id for obj in objects for use in obj.uses
                if use.scene_id == decision.scene_id and use.review_reason == "independent"}
    if not set(decision.object_ids) <= eligible - decided:
        raise HTTPException(422, "批量取舍只能选择本场独立制作待定的对象")


def validate_looks(objects: list[ProductionObject], looks: list[dict], designs: list[dict]) -> None:
    """拆分和合并后也不能把形象引用移给另一个制作对象。"""
    owners = {row["id"]: row["object_id"] for row in looks}
    if not set(owners.values()) <= {obj.id for obj in objects}:
        raise HTTPException(422, "共享形象须属于本方案制作对象")
    for row in designs:
        if row.get("look_id") and owners.get(row["look_id"]) != row["object_id"]:
            raise HTTPException(422, "请选择本对象的默认形象")
    for obj in objects:
        if any(use.look_id and owners.get(str(use.look_id)) != obj.id for use in obj.uses):
            raise HTTPException(422, "请先清除或更换本次形象")
