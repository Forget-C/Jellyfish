"""以正式条目汇集共同设计，读取时按引用定位，不生成逐镜摘要。"""
from hashlib import sha256
import json

from fastapi import HTTPException

from app.schemas.studio.shooting_plans import ShotDesign


def changes_original(item, shot):
    """手写和智能细化沿用同一原稿时长、内容与拍摄要求。"""
    attrs = item["attributes"]
    seconds = str(float(shot["duration"])).removesuffix(".0")
    return (bool(attrs.get("duration")) and attrs["duration"].replace(" ", "") not in (seconds+"秒", seconds+"s")
            or any(attrs[k] not in shot["technique"] for k in ("camera", "movement", "requirement") if attrs.get(k))
            or item["text"] not in shot["picture"] + shot["sound"])


def _source(part, target, content, *location):
    key = json.dumps([part, target, *location], ensure_ascii=False, separators=(",", ":"))
    return ShotDesign(source=key, part=part, target=target, content=content)


def _sources(plan, shot, direction):
    scenes = set()
    people = set()
    for scene in plan.structured_script.scenes:
        for item in scene.items:
            if item.id in shot.item_ids:
                scenes.add(scene.id)
                people.update(item.participant_ids)
    if direction.get("statement"):
        yield _source("statement", "", dict(text=direction["statement"]))
    decisions = {key: row["text"] for row in direction.get("shared", []) for key in row["targets"]}
    decisions.update(direction.get("decisions", {}))
    for target in sorted(scenes.union(shot.item_ids)):
        if target in decisions:
            yield _source("decisions", target, dict(text=decisions[target]))
    for part, targets in (("art", scenes), ("camera", scenes), ("editing", scenes),
                          ("sound", shot.item_ids), ("blocking", shot.item_ids), ("performance", people)):
        for key, value in direction.get(part, {}).items():
            if key in targets:
                yield _source(part, key, dict(text=value) if isinstance(value, str) else value)
    for row in direction.get("spaces", []):
        for target in row["targets"]:
            if target in scenes:
                yield _source("spaces", target, {k: v for k, v in row.items() if k != "targets"})
    for target in shot.item_ids:
        cue = direction.get("cues", {}).get(target)
        if cue:
            for placement in cue["placements"]:
                yield _source("cues", target, dict(placement, after=cue["after"]), placement["ordinal"],
                              placement["start"] if placement["replay"] else None)
    for design in plan.object_designs or []:
        if design.scene_id not in scenes:
            continue
        obj = next((row for row in plan.production_objects if row.id == design.object_id), None)
        if not obj or not any(use.scene_id == design.scene_id and (not use.item_id or use.item_id in shot.item_ids)
                              for use in obj.uses):
            continue
        content = design.model_dump(mode="json", exclude={"scene_id", "object_id", "look_id", "reference_file_id"})
        content["relations"] = [r for r in content["relations"] if not r["item_id"] or r["item_id"] in shot.item_ids]
        content["name"] = obj.name
        content["look"] = next((look.description for look in plan.shared_looks or [] if look.id == design.look_id), "")
        yield _source("objects", design.scene_id, content, design.object_id)


def _basis(content):
    return sha256(json.dumps(content, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def shot_designs(plan, choices):
    """只比较本镜确实采用的内容。取消后保留原决定供核对，改回原值自动解除。"""
    direction = plan.direction.model_dump() if plan.direction else {}
    result = {}
    for shot in plan.shots:
        rows = {row.source: row for row in _sources(plan, shot, direction)}
        for key, choice in choices.get(str(shot.id), {}).items():
            row = rows.setdefault(key, ShotDesign(source=key, part=choice["part"], target=choice["target"], content={}))
            row.changed = choice["basis"] != _basis(row.content)
            row.status = choice["status"]
            row.note = choice["note"]
            row.cue_start = choice.get("cue_start")
            row.other_id = choice["other_id"]
        result[str(shot.id)] = rows
    for rows in result.values():
        for row in rows.values():
            if row.other_id:
                other = result.get(str(row.other_id), {}).get(row.source)
                row.changed |= not other or other.status != "here" or other.changed
    return {key: list(rows.values()) for key, rows in result.items()}


def apply_design(plan, detail, request):
    """只保存来源、采用依据指纹与本镜决定，禁止把本镜例外推广到其他镜头。"""
    def find(key):
        return next((row for row in detail.shot_designs.get(str(key), []) if row.source == request.source), None)

    shot_id = str(request.shot_id)
    source = find(shot_id)
    if not source or not source.content:
        raise HTTPException(422, "请选择本镜当前适用的设计")
    if request.cue_start is not None and (source.part != "cues" or request.status != "here"):
        raise HTTPException(422, "只有本镜落实的声画时机可填写镜内起点")
    if request.other_id:
        other = find(request.other_id)
        if not other or other.status != "here" or other.changed:
            raise HTTPException(422, "请先在承担镜头落实这项要求")
    choices = dict((plan.design_data or {}).get("_shot_designs", {}))
    choice = request.model_dump(mode="json", exclude={"source", "shot_id", "technique"})
    choice.update(part=source.part, target=source.target, basis=_basis(source.content))
    choices[shot_id] = {**choices.get(shot_id, {}), source.source: choice}
    shots = [dict(row, technique=request.technique) if row["id"] == shot_id and request.technique else row
             for row in plan.shots]
    plan.design_data = dict(plan.design_data or {}, _shots=shots, _shot_designs=choices)
