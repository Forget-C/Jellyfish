"""结构授权只覆盖所选连续镜头。正式内容由服务器从该修订恢复。"""
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field, StrictFloat, ValidationError

from app.services.directing.errors import DirectingOutputError


class StructureRequest(BaseModel, extra="forbid"):
    action: Literal["cue", "merge", "move", "split", "add", "delete", "handoff"]
    ids: list[UUID] = Field(min_length=1)
    guidance: str | None = Field(None, min_length=1, max_length=500, exclude_if=lambda v: v is None)
    cut_ids: list[str] | None = Field(None, min_length=1, exclude_if=lambda v: v is None)


class Suggestion(BaseModel, extra="forbid", str_strip_whitespace=True):
    shot_id: UUID
    reason: str = Field(min_length=1)
    start_state: str | None = None
    end_state: str | None = None
    ends: list[StrictFloat] | None = Field(None, min_length=1)
    seconds: float | None = Field(None, ge=0, strict=True, allow_inf_nan=False)
    source: str | None = None
    destination: UUID | None = None
    second: UUID | None = None
    picture: str | None = Field(None, min_length=1)


_FIELDS = {"handoff": {"ends"}, "cue": {"source", "seconds"}, "merge": {"second"}, "move": {"destination"},
           "split": {"seconds"}, "add": {"seconds", "picture"}, "delete": set()}


async def attach_structure(db, plan, scope, request):
    """仅把拆后仍未落实的时机交给工具，已由范围外承担的也排除。"""
    from app.services.chapters.shooting_plans import detail
    ids = [str(key) for key in request.ids]
    items = {item["id"] for item in scope.scenes[0]["items"]}
    shots = [shot for shot in plan.shots if shot["id"] in ids and items.issuperset(shot["item_ids"])]
    if [shot["id"] for shot in shots] != ids or plan.shots.index(shots[-1]) - plan.shots.index(shots[0]) != len(ids)-1:
        raise HTTPException(422, "请选择本场按现有顺序相邻的镜头")
    if request.action == "handoff":
        if len(ids) != 1:
            raise HTTPException(422, "请选择一镜判断接点")
        positions = [v for v in (plan.design_data or {}).get("_video_positions", []) if v["shot_id"] == ids[0]]
        if len(positions) < 3:
            raise HTTPException(409, "请用直配视频保存至少两个候选接点，明确安排无需智能判断")
    elif request.guidance is not None or request.cut_ids:
        raise HTTPException(422, "只有接点判断可带本次建议")
    view = detail(plan)
    used = {row.source for rows in view.shot_designs.values() for row in rows if row.status}
    cues = {str(child): {source: note for source, note in split.unassigned_cues.items() if source not in used}
            for split in view.shot_splits for child in split.children if str(child) in ids}
    if request.action == "cue" and not any(cues.values()):
        raise HTTPException(409, "请选择拆镜后仍待分配声画时机的镜头")
    saved = plan.design_data or {}
    removable = [shot["id"] for shot in shots if saved.get("_structure_additions", {}).get(shot["id"]) == shot
                 and not saved.get("_shot_designs", {}).get(shot["id"])
                 and any(other != shot and set(other["item_ids"]).issuperset(shot["item_ids"]) for other in plan.shots)]
    scope.storyboard = dict(removable=removable, design=scope.storyboard["design"], structure=request.model_dump(mode="json"),
                            shots=shots, cues=cues, revision=plan.revision)
    if request.action == "handoff":
        from app.services.chapters.plan_video import handoff_ranges
        ranges = await handoff_ranges(db, plan, positions, request.cut_ids)
        scope.storyboard.update(positions=positions, ranges=ranges,
                                requirements=[row.model_dump(mode="json") for row in view.shot_designs.get(ids[0], [])])


def suggest(scope, text):
    """模型不得返回任意保存指令或覆盖人工要求。"""
    basis = scope.storyboard
    try:
        row = Suggestion.model_validate_json(text)
    except ValidationError as exc:
        raise DirectingOutputError("仅允许指定范围内的结构建议，不能修改拍法或人工要求") from exc
    key = str(row.shot_id)
    shot = next((s for s in basis["shots"] if s["id"] == key), None)
    if not shot:
        raise DirectingOutputError("仅可选择获准镜头")
    action = basis["structure"]["action"]
    values = row.model_dump(mode="json", exclude_none=True)
    expected = _FIELDS[action] | {"shot_id", "reason"}
    if basis["structure"].get("cut_ids"):
        expected.update(("start_state", "end_state"))
    if set(values) != expected:
        raise DirectingOutputError("只允许获准的单项操作，不可改写人工约束")
    ids = basis["structure"]["ids"]
    if action == "handoff":
        from app.services.chapters.plan_video import selected_positions
        if basis["structure"].get("cut_ids"):
            start, end = basis["ranges"][0][0], basis["ranges"][-1][1]
            left = next(v["position"]["start"] for v in basis["positions"] if v["start_seconds"] == start)
            right = next(v["position"]["end"] for v in basis["positions"] if v["end_seconds"] == end)
            conflicts = []
            if row.start_state != left.strip():
                conflicts.append(f"起点 {start} 秒应为「{left}」，建议为「{row.start_state}」")
            if row.end_state != right.strip():
                conflicts.append(f"终点 {end} 秒应为「{right}」，建议为「{row.end_state}」")
            if conflicts:
                raise DirectingOutputError("、".join(conflicts) + "。请先确认是否扩大范围或调整拍法，"
                                           "可换模、改段、加余量、调整参考、转外部制作或只留设计")
        values["positions"] = selected_positions(basis, row.ends)
    if action == "cue" and (row.source not in basis["cues"].get(key, {}) or row.seconds >= shot["duration"]):
        raise DirectingOutputError("仅可分配所选镜头待核对的时机，请核对镜内起点")
    if action == "move" and (str(row.destination) not in ids or str(row.destination) == key):
        raise DirectingOutputError("调序目的地必须是所选范围内的另一镜")
    if action == "delete" and key not in basis["removable"]:
        raise DirectingOutputError("不能删减剧情或人工内容，只能删除仍有其他镜覆盖的未修改补镜")
    if action == "merge":
        index = ids.index(key) + 1
        if ids[index:index+1] != [str(row.second)]:
            raise DirectingOutputError("只能合并所选范围内的相邻两镜")
        if basis["shots"][index]["technique"] != shot["technique"]:
            raise DirectingOutputError("两镜拍法不同，请手工确认连续拍法")
    if action == "split" and (not 0 < row.seconds < shot["duration"] or shot.get("beats") or shot.get("staging")):
        raise DirectingOutputError("请选择镜内切点，有调度或声画时段时请手工拆镜")
    if action == "add" and (not row.seconds or len(shot["item_ids"]) != 1):
        raise DirectingOutputError("请在单条目镜头后补充正时长镜头")
    return values
