"""只投影正式剧本中的明确引用和结构化地点、动作对象，不从正文猜测身份。"""
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.production_objects import ManualObject, ProductionObject, ProductionUse


def enumerate_objects(script: AdoptedScript, additions: list[dict] | None = None) -> list[ProductionObject]:
    """身份与本稿对象分别按其编号复用，未绑定的地点和道具按原字段所在位置区分。"""
    entries: dict[str, ProductionObject] = {}
    identities = {row["owner"]: row["name"] for row in script.identity_basis.assignments} if script.identity_basis else {}
    names = {obj.id: obj.name for obj in script.objects}

    def include(source, key, name, use):
        if not name.strip():
            return
        identifier = f"{source}:{key}"
        if identifier not in entries:
            entries[identifier] = ProductionObject(id=identifier, source=source, source_id=key, name=name.strip(), uses=[])
        entries[identifier].uses.append(use)

    def participant(member, at):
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
            for pid in item.participant_ids:
                detail = item.participation.get(pid)
                if detail and detail.modes == ["mentioned"]:
                    continue
                participant(members[pid], ProductionUse(scene_id=scene.id, item_id=item.id, participant_id=pid))
        referenced = {pid for item in scene.items for pid in item.participant_ids}
        for member in scene.participants:
            if member.position.strip() and member.id not in referenced:
                participant(member, ProductionUse(scene_id=scene.id, participant_id=member.id))

    for row in additions or []:
        obj = ManualObject.model_validate(row)
        include("manual", str(obj.id), obj.name, ProductionUse(scene_id=obj.scene_id, manual_mode=obj.mode))
    return list(entries.values())
