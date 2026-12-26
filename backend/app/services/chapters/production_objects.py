"""只投影正式剧本中的明确引用和结构化地点、动作对象，不从正文猜测身份。"""
from fastapi import HTTPException

from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.production_objects import ManualObject, ParticipantArrangement, ProductionObject, ProductionUse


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
    if edit.separate_medium:
        local["separate_medium"] = True
    return {**entries, pid: {"separate": edit.separate, "uses": {**uses, edit.item_id or edit.scene_id: local}}}


def enumerate_objects(script: AdoptedScript, additions: list[dict] | None = None,
                      arrangements: dict | None = None) -> list[ProductionObject]:
    """身份与本稿对象分别按其编号复用，未绑定的地点和道具按原字段所在位置区分。"""
    entries: dict[str, ProductionObject] = {}
    identities = {row["owner"]: row["name"] for row in script.identity_basis.assignments} if script.identity_basis else {}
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
        at.state = local.get("state", "")
        at.modes = local.get("modes")
        at.separate_medium = local.get("separate_medium", False)
        at.separate = entry.get("separate", False)
        if member.object_id:
            include("script", member.object_id, names[member.object_id], at)
        else:
            include("identity", member.identity_id, identities.get(member.identity_id, member.name), at)

    for scene in script.scenes:
        include("location", scene.id, scene.location, ProductionUse(scene_id=scene.id))
        members = {p.id: p for p in scene.participants}
        for item in scene.items:
            use = ProductionUse(scene_id=scene.id, item_id=item.id)
            for header in item.joined:
                include("location", header.id, header.location, use)
            include("location", item.id, item.attributes.get("location", ""), use)
            if item.kind == "action":
                include("prop", item.id, item.attributes.get("objects", ""), use)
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
        obj = ManualObject.model_validate(row)
        include("manual", str(obj.id), obj.name, ProductionUse(scene_id=obj.scene_id, manual_mode=obj.mode))
    return list(entries.values())
