"""按专业采用位置比较直接输入，不沿待复查状态级联传播。"""
from hashlib import sha256
import json

from app.schemas.structured_script import AdoptedScript
from app.services.chapters.production_objects import enumerate_objects


def production_for_plan(plan):
    """按方案的剧本和人工安排枚举实际参与对象。"""
    return enumerate_objects(AdoptedScript.model_validate(plan.structured_script),
                             plan.manual_objects, plan.arrangements)


def visual_materials(plan, target, production, reveal_check):
    """外发、采用和复查共享同一投影。未引用的造型不改变当前场。"""
    objects = []
    for obj in production:
        uses = [row.model_dump(mode="json", exclude_defaults=True) for row in obj.uses if row.scene_id == target]
        if uses:
            objects.append(dict(id=obj.id, name=obj.name, source=obj.source, uses=uses))
    # 仅在单独核对揭示时授权读取用途文字，始终排除参考文件。
    fields = {'scene_id', 'object_id', 'purposes', 'total', 'members', 'relations', 'look_id', 'variation', 'choice'}
    if reveal_check:
        fields.add('reference_note')
    designs = [{key: value for key, value in row.items() if key in fields}
               for row in plan.object_designs or [] if row['scene_id'] == target]
    look_ids = {row.get('look_id') for row in designs}
    look_ids.update(use.get('look_id') for obj in objects for use in obj['uses'])
    looks = [row for row in plan.shared_looks or [] if row['id'] in look_ids]
    return dict(objects=objects, designs=designs, looks=looks)


def _digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


_FIELDS = {
    "art": ("art_requirements", "visual_style", "style_reference"),
    "camera": ("cinematography_requirements", "visual_style", "style_reference", "video_ratio"),
    "sound": ("sound_requirements",),
    "editing": ("editing_requirements", "performance_requirements", "sound_requirements"),
    "performance": ("performance_requirements",),
    "blocking": ("performance_requirements",),
}


def _requirements(part, requirements, targets):
    """与授权时的专业输入一致，节奏只核对本次查阅的条目。"""
    fields = ("creative_direction", "directing_requirements", *_FIELDS[part])
    values = {name: (requirements.get(name) or "").strip() for name in fields}
    if part not in ("art", "camera"):
        values["timings"] = {key: value for key, value in requirements.get("timings", {}).items()
                             if not key or key in targets}
    return values


def _dependencies(part, key, scene, direction):
    """只比较专业直接读取的已采用内容，未采用的修改和待复查提示不进入下游依据。"""
    sid = scene["id"]
    inputs = {}
    if part in ("editing", "performance", "sound"):
        inputs["cues"] = {item["id"]: direction.get("cues", {}).get(item["id"]) for item in scene["items"]
                          if part != "sound" or item["id"] == key}
    if part == "camera":
        moves = direction.get("blocking", {})
        inputs["blocking"] = {item["id"]: moves[item["id"]] for item in scene["items"] if item["id"] in moves}
    if part in ("camera", "performance"):
        inputs["art"] = direction.get("art", {}).get(sid, {}).get("text")
    if part in ("camera", "performance", "blocking", "sound"):
        space = next((row for row in direction.get("spaces", []) if sid in row["targets"] and not row["conflict"]), {})
        inputs["spaces"] = {name: value for name, value in space.items() if name not in ("targets", "conflict")}
        if part == "sound":
            inputs["spaces"] = space.get("audibility", "")
    if part in ("editing", "blocking"):
        items = [row for row in scene["items"] if part == "editing" or row["id"] == key]
        people = {person for item in items for person in item["participant_ids"]
                  if part == "editing" or not (modes := item["participation"].get(person, {}).get("modes"))
                  or "present" in modes or "hidden" in modes}
        inputs["performance"] = {person: direction.get("performance", {}).get(person) for person in people}
        if part == "editing":
            inputs["sound"] = {item["id"]: direction.get("sound", {}).get(item["id"]) for item in items}
    return {name: _digest(value) for name, value in inputs.items()}


def _inputs(plan, direction, requirements, *, reveal_target=None, production=None):
    """本场例外取代该处共同决定。声音和走位只使用单条，其他专业查阅所在场次。"""
    decisions = {key: group["text"] for group in direction.get("shared", []) for key in group["targets"]}
    decisions.update(direction.get("decisions", {}))
    prior = (plan.design_data or {}).get("_basis", {})
    for scene in plan.structured_script["scenes"]:
        sid = scene["id"]
        items = [item["id"] for item in scene["items"]]
        for part, keys in (("art", [sid]), ("camera", [sid]), ("editing", [sid]), ("sound", items), ("blocking", items),
                           ("performance", [person["id"] for person in scene["participants"]])):
            for key in keys:
                if key not in direction.get(part, {}):
                    continue
                targets = [sid, key] if part in ("sound", "blocking") else [sid, *items]
                used = {target: decisions[target] for target in targets if target in decisions}
                visual = {}
                if part in ("art", "camera"):
                    if production is None:
                        production = production_for_plan(plan)
                    reveal = part == "camera" and (sid == reveal_target or "reveal" in prior.get(part, {}).get(key, {}))
                    visual["objects"] = _digest(visual_materials(plan, sid, production, reveal))
                    if reveal:
                        sounds = direction.get("sound", {})
                        visual["reveal"] = _digest([direction.get("editing", {}).get(sid),
                                                   {item: sounds[item] for item in items if item in sounds}])
                yield part, key, {
                    **visual,
                    **_dependencies(part, key, scene, direction),
                    "direction": _digest([direction.get("statement", ""), used]),
                    "requirements": _digest(_requirements(part, requirements or {}, targets)),
                }


def adopted_basis(plan, previous, direction, requirements, *, reveal_target=None):
    """只更新这次采用的成果，旧稿首次修改时从修改前的有效决定取得基线。"""
    saved = (plan.design_data or {}).get("_basis", {})
    old = {}
    for part, key, inputs in _inputs(plan, previous or {}, plan.requirements):
        # 旧稿缺少新增的依赖时，从修改前补齐，不刷新已有基线。
        old.setdefault(part, {})[key] = {**inputs, **saved.get(part, {}).get(key, {})}
    basis = {}
    current = requirements.model_dump() if requirements else plan.requirements
    for part, key, inputs in _inputs(plan, direction, current, reveal_target=reveal_target):
        if direction[part][key] == (previous or {}).get(part, {}).get(key):
            inputs = old.get(part, {}).get(key, inputs)
        basis.setdefault(part, {})[key] = inputs
    result = dict(direction, _basis=basis)
    if plan.object_reviews:
        result["_object_reviews"] = plan.object_reviews
    if reviews := (plan.design_data or {}).get("_sync_reviews"):
        result["_sync_reviews"] = reviews
    return result


def design_reviews(plan, production=None):
    """按当前位置重算，恢复原值时自动解除相应提示。"""
    reviews = {}
    basis = (plan.design_data or {}).get("_basis", {})
    for part, key, inputs in _inputs(plan, plan.direction or {}, plan.requirements, production=production):
        saved = basis.get(part, {}).get(key, {})
        changes = [name for name, value in inputs.items() if name in saved and saved[name] != value]
        if changes:
            reviews.setdefault(part, {})[key] = changes
    return reviews
