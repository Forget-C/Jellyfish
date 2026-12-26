"""按专业采用位置比较直接输入，不沿待复查状态级联传播。"""
from hashlib import sha256
import json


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


def _inputs(script, direction, requirements):
    """本场例外取代该处共同决定。声音和走位只使用单条，其他专业查阅所在场次。"""
    decisions = {key: group["text"] for group in direction.get("shared", []) for key in group["targets"]}
    decisions.update(direction.get("decisions", {}))
    for scene in script["scenes"]:
        sid = scene["id"]
        items = [item["id"] for item in scene["items"]]
        for part, keys in (("art", [sid]), ("camera", [sid]), ("editing", [sid]), ("sound", items), ("blocking", items),
                           ("performance", [person["id"] for person in scene["participants"]])):
            for key in keys:
                if key not in direction.get(part, {}):
                    continue
                targets = [sid, key] if part in ("sound", "blocking") else [sid, *items]
                used = {target: decisions[target] for target in targets if target in decisions}
                yield part, key, {
                    **_dependencies(part, key, scene, direction),
                    "direction": _digest([direction.get("statement", ""), used]),
                    "requirements": _digest(_requirements(part, requirements or {}, targets)),
                }


def adopted_basis(plan, previous, direction, requirements):
    """只更新这次采用的成果，旧稿首次修改时从修改前的有效决定取得基线。"""
    script = plan.structured_script
    saved = (plan.design_data or {}).get("_basis", {})
    old = {}
    for part, key, inputs in _inputs(script, previous or {}, plan.requirements):
        # 旧稿缺少新增的依赖时，从修改前补齐，不刷新已有基线。
        old.setdefault(part, {})[key] = {**inputs, **saved.get(part, {}).get(key, {})}
    basis = {}
    current = requirements.model_dump() if requirements else plan.requirements
    for part, key, inputs in _inputs(script, direction, current):
        if direction[part][key] == (previous or {}).get(part, {}).get(key):
            inputs = old.get(part, {}).get(key, inputs)
        basis.setdefault(part, {})[key] = inputs
    result = dict(direction, _basis=basis)
    if plan.object_reviews:
        result["_object_reviews"] = plan.object_reviews
    if reviews := (plan.design_data or {}).get("_sync_reviews"):
        result["_sync_reviews"] = reviews
    return result


def design_reviews(plan):
    """按当前位置重算，恢复原值时自动解除相应提示。"""
    reviews = {}
    basis = (plan.design_data or {}).get("_basis", {})
    for part, key, inputs in _inputs(plan.structured_script, plan.direction or {}, plan.requirements):
        saved = basis.get(part, {}).get(key, {})
        changes = [name for name, value in inputs.items() if name in saved and saved[name] != value]
        if changes:
            reviews.setdefault(part, {})[key] = changes
    return reviews
