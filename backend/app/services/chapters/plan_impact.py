"""按专业采用位置比较直接输入，不沿待复查状态级联传播。"""
from hashlib import sha256
import json


def _digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _inputs(script, direction, requirements):
    """本场例外取代该处共同决定。声音只使用单条，其他专业查阅所在场次。"""
    decisions = {key: group["text"] for group in direction.get("shared", []) for key in group["targets"]}
    decisions.update(direction.get("decisions", {}))
    for scene in script["scenes"]:
        sid = scene["id"]
        items = [item["id"] for item in scene["items"]]
        for part, keys in (("art", [sid]), ("camera", [sid]), ("editing", [sid]), ("sound", items),
                           ("performance", [person["id"] for person in scene["participants"]])):
            for key in keys:
                if key not in direction.get(part, {}):
                    continue
                targets = [sid, key] if part == "sound" else [sid, *items]
                used = {target: decisions[target] for target in targets if target in decisions}
                yield part, key, {"direction": _digest([direction.get("statement", ""), used])}


def adopted_basis(plan, previous, direction, requirements):
    """只更新这次采用的成果，旧稿首次修改时从修改前的有效决定取得基线。"""
    script = plan.structured_script
    old = (plan.design_data or {}).get("_basis")
    if old is None:
        old = {}
        for part, key, inputs in _inputs(script, previous or {}, plan.requirements):
            old.setdefault(part, {})[key] = inputs
    basis = {}
    current = requirements.model_dump() if requirements else plan.requirements
    for part, key, inputs in _inputs(script, direction, current):
        if direction[part][key] == (previous or {}).get(part, {}).get(key):
            inputs = old.get(part, {}).get(key, inputs)
        basis.setdefault(part, {})[key] = inputs
    return dict(direction, _basis=basis)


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
