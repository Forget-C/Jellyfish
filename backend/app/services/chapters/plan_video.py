"""方案内直配视频位置，不创建运行资源。"""
from fastapi import HTTPException

from app.services.generation_canvas.capabilities import (
    canvas_video_ratios, video_mode_reference_issues, video_planning_seconds,
)
from app.services.generation_canvas.model_options import get_video_planning_option


def check_video(capability, video):
    """沿用画布的模式声明与输出限制，参考仅表示预计种类，不绑定文件。"""
    def invalid(reason):
        raise HTTPException(422, f"{video.position.position_id} · {reason}")

    mode = video.mode
    rule = capability.video_modes.get(mode)
    if not rule or not rule.supported:
        invalid("当前视频模式不可用")
    if rule.duration_by_resolution:
        if video.resolution not in rule.duration_by_resolution:
            invalid("当前模式不支持该分辨率")
    elif video.resolution and video.resolution != getattr(capability.video_default_outputs.get(mode), "resolution", None):
        invalid("当前模式未声明该分辨率")
    if video.seconds not in video_planning_seconds(capability, rule, video.resolution):
        invalid("当前模式与分辨率不支持该时长")
    if video.ratio not in canvas_video_ratios(capability, mode):
        invalid("当前模式不支持该画幅")
    if video.audio is not None and not rule.audio_switch:
        invalid("当前模式无法指定声音开关")
    refs = video.references
    expected = {"text_to_video": [], "first_frame": ["image"], "first_last_frames": ["image", "image"]}
    if mode in expected and refs != expected[mode]:
        invalid("参考组合与视频模式不符")
    if mode not in expected and not refs:
        invalid("该模式需要参考")
    if mode in ("reference_videos", "edit_video") and "video" not in refs:
        invalid("该模式需要视频参考")
    if issues := video_mode_reference_issues(capability, mode, refs):
        invalid(issues[0][1])


def _check_handoffs(positions):
    # 旧直配只记录时间。手工标注后，各段须共享同一个明确的接点。
    if not any(row.segment for row in positions):
        return
    if not all(row.segment for row in positions):
        raise HTTPException(422, "请逐段核对声画安排")
    for left, right in zip(positions, positions[1:]):
        if not left.position.end.strip() or left.position.end != right.position.start:
            raise HTTPException(422, f"{left.end_seconds} 秒的动作接点为空或前后状态不一致")


def _interval(main, source_ids):
    """只接受按主拍法顺序列出的连续位置，不用秒数猜测对应。"""
    ids = [v["position"]["position_id"] for v in main]
    if source_ids[0] not in ids:
        raise HTTPException(422, "请先整理备选范围")
    offset = ids.index(source_ids[0])
    if ids[offset:offset + len(source_ids)] != source_ids:
        raise HTTPException(422, "请先整理备选范围，按顺序指定连续主位置")
    return main[offset]["start_seconds"], main[offset + len(source_ids) - 1]["end_seconds"]


async def save_video(db, plan, positions, source_ids=None):
    """一次保存同一拍法的连续安排。按稳定位置身份写入，不按镜号推断。"""
    key = str(positions[0].shot_id)
    shot = next((row for row in plan.shots if row["id"] == key), None)
    if not shot or any(str(row.shot_id) != key for row in positions):
        raise HTTPException(422, "请指定同一有效镜头")
    if not source_ids and any(row.approach_id != row.shot_id for row in positions):
        raise HTTPException(422, "请指定本镜主拍法")
    saved = plan.design_data or {}
    models = saved.get("_video_models", {})
    scenes = {item["id"]: scene["id"] for scene in plan.structured_script["scenes"]
              if scene["id"] in plan.shooting_order for item in scene["items"]}
    model_id = positions[0].model_id
    if any(models.get(scenes.get(item)) != model_id for item in shot["item_ids"]) or any(
            row.model_id != model_id for row in positions):
        raise HTTPException(422, "请先核对本镜所用场次的目标模型")
    option = await get_video_planning_option(db, model_id)
    if not option.capability:
        raise HTTPException(422, "视频模型不可用或缺少模式、时长")
    if len({row.position.position_id for row in positions}) != len(positions):
        raise HTTPException(422, "同镜制作位置不能重复")
    _check_handoffs(positions)
    start, end = 0, shot["duration"]
    alternatives = saved.get("_alternatives", [])
    if source_ids:
        main = [v for v in saved.get("_video_positions", []) if v["shot_id"] == key]
        if not main or main[-1]["end_seconds"] != end:
            raise HTTPException(422, "请先整理主拍法的制作范围")
        start, end = _interval(main, source_ids)
        approach = positions[0].approach_id
        if (any(v.approach_id != approach for v in positions)
                or any(row["id"] == str(approach) for row in plan.shots)
                or any(row["positions"][0]["approach_id"] == str(approach) for row in alternatives)):
            raise HTTPException(422, "请指定同一个独立备选拍法编号")
        for row in alternatives:
            scope = row["source_ids"]
            if row["positions"][0]["shot_id"] == key and scope != source_ids and set(scope).intersection(source_ids):
                raise HTTPException(422, "请先整理交叉或嵌套的备选范围")
    for row in positions:
        if row.position.purpose != ("video" if len(positions) == 1 else "segment"):
            raise HTTPException(422, "单段请选择整镜视频，多段请选择制作片段")
        if row.start_seconds != start or not start < row.end_seconds <= start + row.seconds:
            raise HTTPException(422, "请连续安排镜内范围，生成时长须覆盖本段")
        check_video(option.capability, row)
        start = row.end_seconds
    if start != end:
        if source_ids:
            raise HTTPException(422, "制作范围须覆盖指定片段")
        raise HTTPException(422, "制作范围须覆盖整镜")
    if source_ids:
        take = dict(source_ids=source_ids, positions=[v.model_dump(mode="json") for v in positions], selected=False)
        plan.design_data = dict(saved, _alternatives=[*alternatives, take])
        return
    primary = [v.model_dump(mode="json") for v in positions]
    for row in alternatives:
        parts = row["positions"]
        if parts[0]["shot_id"] == key and _interval(primary, row["source_ids"]) != (
                parts[0]["start_seconds"], parts[-1]["end_seconds"]):
            raise HTTPException(422, "请先整理备选范围，不能改变替代区间")
    other = [row for row in saved.get("_video_positions", []) if row["shot_id"] != key]
    plan.design_data = dict(saved, _video_positions=other + primary)


def choose_alternative(plan, choice):
    """只替换同镜同一替代区间的正式选择，保留各拍法原安排。"""
    saved = plan.design_data or {}
    alternatives = saved.get("_alternatives", [])
    target = next((row for row in alternatives
                   if row["positions"][0]["approach_id"] == str(choice.approach_id)), None)
    if not target:
        raise HTTPException(422, "请指定已有备选拍法")
    key = target["positions"][0]["shot_id"]
    shot = next((row for row in plan.shots if row["id"] == key), None)
    main = [v for v in saved.get("_video_positions", []) if v["shot_id"] == key]
    if not shot or not main or main[-1]["end_seconds"] != shot["duration"]:
        raise HTTPException(422, "请先整理主拍法的制作范围")
    if not choice.selected and not target["selected"]:
        raise HTTPException(422, "请指定正在使用的备选拍法")
    updated = [
        dict(row, selected=choice.selected and row is target)
        if row["positions"][0]["shot_id"] == key and row["source_ids"] == target["source_ids"] else row
        for row in alternatives
    ]
    plan.design_data = dict(saved, _alternatives=updated, _last_alternative_choice=dict(
        revision=plan.revision, choice=choice.model_dump(mode="json")))
