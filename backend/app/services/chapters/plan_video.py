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


async def save_video(db, plan, positions):
    """一次保存同镜主拍法的连续安排。按稳定位置身份写入，不按镜号推断。"""
    key = str(positions[0].shot_id)
    shot = next((row for row in plan.shots if row["id"] == key), None)
    if not shot or any(str(row.shot_id) != key for row in positions):
        raise HTTPException(422, "请指定同一有效镜头")
    if any(row.approach_id != row.shot_id for row in positions):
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
    start = 0
    for row in positions:
        if row.position.purpose != ("video" if len(positions) == 1 else "segment"):
            raise HTTPException(422, "单段请选择整镜视频，多段请选择制作片段")
        if row.start_seconds != start or not start < row.end_seconds <= start + row.seconds:
            raise HTTPException(422, "请连续安排镜内范围，生成时长须覆盖本段")
        check_video(option.capability, row)
        start = row.end_seconds
    if start != shot["duration"]:
        raise HTTPException(422, "制作范围须覆盖整镜")
    other = [row for row in saved.get("_video_positions", []) if row["shot_id"] != key]
    plan.design_data = dict(saved, _video_positions=other + [v.model_dump(mode="json") for v in positions])
