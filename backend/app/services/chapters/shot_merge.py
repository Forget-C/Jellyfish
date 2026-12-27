"""按所见阶段顺序连续表达，避免从剧本首尾区间误取被调走的镜头。"""
from fastapi import HTTPException
from pydantic import ValidationError

from app.schemas.studio.shot_content import ShotStaging

from app.schemas.studio.shooting_plans import PlanShot


def _join_staging(first, second):
    """只合并一致的调度。单次换手保留一次，第二阶段的动作片段转为合镜时间。"""
    left, right = (row.get("staging") or {} for row in (first, second))
    conflict = HTTPException(409, "两镜调度不同，请先核对换手、站位和承接再合镜")
    if left.get("transfer") and right.get("transfer"):
        raise conflict
    if left and right and {k: v for k, v in left.items() if k not in ("transfer", "players")} != {
            k: v for k, v in right.items() if k not in ("transfer", "players")}:
        raise conflict
    players = {p["participant_id"]: dict(p) for p in left.get("players", [])}
    if left and right and players.keys() != {p["participant_id"] for p in right.get("players", [])}:
        raise conflict
    for row in right.get("players", []):
        base = {k: v for k, v in row.items() if k != "spans"}
        previous = players.setdefault(row["participant_id"], base)
        if {k: v for k, v in previous.items() if k != "spans"} != base:
            raise conflict
        spans = list(previous.get("spans", []))
        for span in row.get("spans", []):
            if any(old["id"] == span["id"] for old in spans):
                raise conflict
            spans.append(dict(span, start_seconds=round(first["duration"] + span["start_seconds"], 9),
                              end_seconds=round(first["duration"] + span["end_seconds"], 9)))
        if spans:
            previous["spans"] = spans
    if not left and not right:
        return None
    try:
        return ShotStaging.model_validate(dict(left or right, players=list(players.values()),
                                                transfer=left.get("transfer") or right.get("transfer")))
    except ValidationError as exc:
        raise conflict from exc


def join_stages(first, second, request):
    """仅移动第二阶段的镜内坐标。阶段时限保留在原镜记录中。"""
    if any(row.get("limit_seconds") is not None and max(
            [row["duration"], *(round(b["start"] + b["seconds"], 9) for b in row.get("beats", []))]
            ) > row["limit_seconds"] for row in (first, second)):
        raise HTTPException(409, "阶段超出人工时限，请先调整原镜")

    def combine(*values):
        return " → ".join(value for value in values if value)

    ranges = {}
    for row in (first, second):
        for key in row["item_ids"]:
            source = row.get("source_ranges", {}).get(key, {})
            previous = ranges.get(key, {})
            ranges[key] = dict(scope=combine(previous.get("scope"), source.get("scope") or
                                              combine(row["picture"], row["sound"])),
                               handoff=combine(previous.get("handoff"), source.get("handoff")))
    beats = [*first.get("beats", []), *(dict(beat, start=round(first["duration"] + beat["start"], 9))
                                       for beat in second.get("beats", []))]
    limits = [row.get("limit_seconds") for row in (first, second)]
    return PlanShot(id=request.id, item_ids=list(ranges), source_ranges=ranges, beats=beats,
                    intent=combine(first["intent"], second["intent"]), picture=combine(first["picture"], second["picture"]),
                    sound=combine(first["sound"], second["sound"]), technique=request.technique,
                    duration=round(first["duration"] + second["duration"], 9),
                    limit_seconds=round(sum(limits), 9) if all(limits) else None,
                    staging=_join_staging(first, second),
                    original_number=first.get("original_number") or second.get("original_number"),
                    redesigned=first.get("redesigned", False) or second.get("redesigned", False))


def join_designs(designs, first, second):
    """不同局部决定不能互相覆盖，时机随所属阶段平移。"""
    choices = dict(designs.get(first["id"], {}))
    for key, choice in designs.get(second["id"], {}).items():
        if (start := choice.get("cue_start")) is not None:
            choice = dict(choice, cue_start=round(first["duration"] + start, 9))
        if key in choices and choices[key] != choice:
            raise HTTPException(409, "两镜对同一要求的安排不同，请先核对局部决定")
        choices[key] = choice
    return choices
