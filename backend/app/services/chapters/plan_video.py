"""方案内直配视频位置，不创建运行资源。"""
from collections import Counter
from uuid import uuid4

from fastapi import HTTPException

from app.models.studio import Chapter
from app.services.chapters.plan_still import IMAGE_PURPOSES
from app.services.studio.plan_references import require_plan_image
from app.services.generation_canvas.capabilities import (
    canvas_video_ratios, video_mode_reference_issues, video_planning_seconds,
)
from app.services.studio.plan_references import player_images
from app.services.generation_canvas.model_options import get_video_planning_option


def check_video_images(shot, capability, row):
    """按每次输入核对用途和原件，多个指向共用同一次处理和模型额度。"""
    if not row.image_inputs:
        return

    def invalid(reason):
        raise HTTPException(422, f"{row.position.position_id} · {reason}")

    refs = {(pid, span): ref for _, pid, span, ref in player_images([shot], interval=(row.start_seconds, row.end_seconds))}
    roles = [image.role for image in row.image_inputs]
    if "subject" in roles and set(roles).intersection({"start_frame", "end_frame"}):
        invalid("主体与首尾帧互斥，请调整用途或换模式")
    expected = {"first_frame": ["start_frame"], "first_last_frames": ["start_frame", "end_frame"]}
    role = {"key_frames": "key_frame", "subject_reference": "subject"}.get(row.mode, "reference")
    if roles != expected.get(row.mode, [role] * len(roles)) or row.references.count("image") != len(roles):
        invalid("请核对当前模式的图片用途、顺序和数量")
    subjects = Counter()
    for index, image in enumerate(row.image_inputs, 1):
        keys = [(source.participant_id, str(source.span_id) if source.span_id else None)
                for source in image.sources]
        if len(set(keys)) != len(keys) or any(refs.get(k, {}).get("file_id") != image.file_id for k in keys):
            invalid(f"第 {index} 项原件或参与位置已变化，请重新指定")
        if len({refs[k]["purpose"] for k in keys}) > 1:
            invalid(f"第 {index} 项图片用途不同，不能共用输入")
        if image.role == "subject":
            subjects[tuple(sorted({k[0] for k in keys}))] += 1
    if capability.max_subjects is not None and len(subjects) > capability.max_subjects:
        invalid("主体数量超出当前模式范围")
    if capability.max_images_per_subject is not None and any(
            count > capability.max_images_per_subject for count in subjects.values()):
        invalid("单个主体图片数量超出当前模式范围")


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


def check_handoffs(positions):
    # 旧直配只记录时间。手工标注后，各段须共享同一个明确的接点。
    if not any(row.segment for row in positions):
        return
    if not all(row.segment for row in positions):
        raise HTTPException(422, "请逐段核对声画安排")
    if positions[-1].segment.bridge:
        raise HTTPException(422, "末段没有后续接点")
    for left, right in zip(positions, positions[1:]):
        bridge = left.segment.bridge
        if bridge and bridge.kind == "last_frame" and bridge.position_id != left.position.position_id:
            raise HTTPException(422, "动态末帧须指定接点前段的输出")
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


async def validate_video(db, plan, positions, source_ids=None):
    """核实同一拍法的连续安排。以稳定位置编号核对替代范围。"""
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
    defaults = {models.get(scenes.get(item)) for item in shot["item_ids"]}
    # 停用后只允许保留场次默认或该位置原选模型，不能借同镜其他段新增选择。
    pinned = {(v["position"]["position_id"], v["model_id"]) for v in saved.get("_video_positions", [])
              if v["shot_id"] == key and not source_ids}
    first = positions[0]
    if None in defaults or (len(positions) == 1 and defaults != {first.model_id}
                            and (first.position.position_id, first.model_id) not in pinned):
        raise HTTPException(422, "请先核对本镜所用场次的目标模型")
    selected = {}
    for row in positions:
        if row.model_id not in defaults and (row.position.position_id, row.model_id) not in pinned:
            selected.setdefault(row.model_id, row.position.position_id)
    by_model = {}
    for row in positions:
        model_id = row.model_id
        if model_id in by_model:
            continue
        option = await get_video_planning_option(db, model_id, selecting=model_id in selected)
        if not option.capability:
            disabled = option.unavailable_reason == "provider_disabled"
            reason = "模型提供方已停用" if disabled else "视频模型不可用或缺少模式、时长"
            position_id = selected[model_id] if disabled else row.position.position_id
            raise HTTPException(422, f"{position_id} · {reason}")
        by_model[model_id] = option.capability
    if len({row.position.position_id for row in positions}) != len(positions):
        raise HTTPException(422, "同镜制作位置不能重复")
    check_handoffs(positions)
    for row in positions:
        bridge = row.segment and row.segment.bridge
        if bridge and bridge.kind == "follow_still":
            target = next((item for item in saved.get("_still_positions", [])
                           if item["shot_id"] == key and item["position"]["position_id"] == bridge.still_id
                           and item["position"]["purpose"] in IMAGE_PURPOSES), None)
            if not target:
                raise HTTPException(409, "请核对本镜动态承接图片位置")
            if target.get("file_id"):
                await require_plan_image(db, await db.get(Chapter, plan.chapter_id), target["file_id"])
        if bridge and bridge.kind == "alternative":
            if not any(item["shot_id"] == key and item.get("file_id") == bridge.file_id
                       for item in saved.get("_still_positions", [])):
                raise HTTPException(409, "请核对本镜替代图片来源")
            await require_plan_image(db, await db.get(Chapter, plan.chapter_id), bridge.file_id)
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
        check_video_images(shot, by_model[row.model_id], row)
        check_video(by_model[row.model_id], row)
        start = row.end_seconds
    if start != end:
        if source_ids:
            raise HTTPException(422, "制作范围须覆盖指定片段")
        raise HTTPException(422, "制作范围须覆盖整镜")
    return by_model


def same_segment(a, b):
    """制作配置可独立更新，位置对应还要核对时段、起止、交接和声画。"""
    return (a.position, a.start_seconds, a.end_seconds, a.segment) == (b.position, b.start_seconds, b.end_seconds, b.segment)


def _renew_positions(plan, primary, previous, alternatives):
    """已交付片段改变承担范围时保留旧位置身份给原成果，不把旧正文带到新段。"""
    snapshot = plan.delivery_snapshot or {}
    shot = primary[0]["shot_id"]
    receipts = [snapshot.get("receipt", {}), *snapshot.get("additions", [])]
    delivered = {key for receipt in receipts for item in receipt.get("added", []) if item["shot_id"] == shot
                 for key in item.get("position_ids") or []}
    original = {item["position"]["position_id"]: item for item in previous if item["shot_id"] == shot}
    changes = {}
    for row in primary:
        key = row["position"]["position_id"]
        old = original.get(key)
        if key not in delivered or not old:
            continue
        if all(old.get(field) == row.get(field) for field in ("position", "start_seconds", "end_seconds", "segment")):
            continue
        changes[key] = row["position"]["position_id"] = str(uuid4())
        if notes := row.get("segment"):
            notes["sources"] = list(dict.fromkeys([*notes["sources"], key]))
            if (bridge := notes.get("bridge")) and bridge["kind"] == "last_frame":
                bridge["position_id"] = changes[key]
    return [dict(alt, source_ids=[changes.get(k, k) for k in alt["source_ids"]])
            if alt["positions"][0]["shot_id"] == primary[0]["shot_id"] else alt for alt in alternatives]


async def save_video(db, plan, positions, source_ids=None):
    await validate_video(db, plan, positions, source_ids)
    key = str(positions[0].shot_id)
    saved = plan.design_data or {}
    alternatives = saved.get("_alternatives", [])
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
    if plan.delivery_snapshot:
        alternatives = _renew_positions(plan, primary, saved.get("_video_positions", []), alternatives)
    plan.design_data = dict(saved, _video_positions=other + primary, _alternatives=alternatives)


def choose_alternative(plan, choice):
    """只替换同镜同一替代区间的正式选择，保留各拍法原安排。"""
    saved = plan.design_data or {}
    alternatives = saved.get("_alternatives", [])
    target = next((row for row in alternatives
                   if row["positions"][0]["approach_id"] == str(choice.approach_id)
                   and any(shot["id"] == row["positions"][0]["shot_id"] for shot in plan.shots)), None)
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


async def handoff_ranges(db, plan, positions, cut_ids=None):
    """逐起点核对可连续制作的区间。只允许同配置，优先最小余量，不枚举所有排列。"""
    from app.schemas.studio.shooting_plans import VideoPosition
    rows = [VideoPosition.model_validate(row) for row in positions]
    try:
        capabilities = await validate_video(db, plan, rows)
    except HTTPException as exc:
        raise HTTPException(422, f"{rows[0].shot_id} · {exc.detail}，请换模型、调段、调整参考或留作外部制作") from exc
    if not all(row.segment for row in rows):
        raise HTTPException(422, "请先逐段标注动作接点")
    if cut_ids:
        ids = [row.position.position_id for row in rows[:-1]]
        offset = ids.index(cut_ids[0]) if cut_ids[0] in ids else -1
        if offset < 0 or ids[offset:offset + len(cut_ids)] != cut_ids:
            raise HTTPException(422, "请按顺序选择连续的可调整接点，保留末段终点")
        rows = rows[offset:offset + len(cut_ids) + 1]
    if any(row.segment.bridge for row in rows):
        raise HTTPException(409, "请先核对并解除所选范围内的承接画面，再调整接点")
    configs = [row.model_dump(exclude={"position", "segment", "start_seconds", "end_seconds", "seconds"})
               for row in rows]
    ranges = []
    for i, row in enumerate(rows):
        cap = capabilities[row.model_id]
        seconds = video_planning_seconds(cap, cap.video_modes[row.mode], row.resolution)
        for j in range(i, len(rows)):
            if configs[i] != configs[j]:
                break
            end = rows[j].end_seconds
            length = next((n for n in seconds if row.start_seconds + n >= end), None)
            if length is None:
                break
            if i == 0 and j == len(rows)-1 and len(rows) == len(positions):
                raise HTTPException(409, "单段已能覆盖整镜，请直接使用直配视频")
            ranges.append([row.start_seconds, end, length])
    if len(ranges) == len(rows):
        raise HTTPException(409, "各接点只有直配安排可用，请调段或换模型")
    return ranges


def selected_positions(board, ends):
    """只能选择完整路径。按来源还原动作与交接，不接受模型提供的配置或表演改写。"""
    from app.services.directing.errors import DirectingOutputError
    options = {(a, b): n for a, b, n in board["ranges"]}
    rows = board["positions"]
    start = board["ranges"][0][0]
    stop = board["ranges"][-1][1]
    before = [row for row in rows if row["end_seconds"] <= start]
    after = [row for row in rows if row["start_seconds"] >= stop]
    rows = rows[len(before):len(rows)-len(after)]
    positions = []
    first = 0
    for end in ends:
        seconds = options.get((start, end))
        if not seconds:
            raise DirectingOutputError(f"{start}–{end} 秒不在可行组合内，请核对接点或换模型")
        last = next(i for i in range(first, len(rows)) if rows[i]["end_seconds"] == end)
        positions.append(_join(rows[first:last+1], seconds, not before and not after and len(ends) == 1))
        first, start = last+1, end
    if start != rows[-1]["end_seconds"]:
        raise DirectingOutputError("接点未覆盖授权范围，请重新安排")
    return before + positions + after


def _join(rows, seconds, whole):
    if len(rows) == 1:
        return dict(rows[0], seconds=seconds)
    first, last = rows[0], rows[-1]

    def join(values):
        return " → ".join(v for v in values if v)

    counts = [row["segment"]["count"] for row in rows]
    segment = {key: join(row["segment"][key] for row in rows) for key in ("dialogue", "pause", "sound")}
    segment["count"] = sum(counts) if None not in counts else None
    segment["sources"] = list(dict.fromkeys(key for row in rows for key in (
        *row["segment"]["sources"], row["position"]["position_id"])))
    segment["action"] = join(v for row in rows for v in (
        row["segment"]["action"], row["position"]["end"] if row is not last else "",
        row["position"]["handoff"] if row is not last else ""))
    position = dict(first["position"], purpose="video" if whole else "segment",
                    intent=join(dict.fromkeys(row["position"]["intent"] for row in rows)),
                    end=last["position"]["end"], handoff=last["position"]["handoff"])
    return dict(first, position=position, segment=segment, end_seconds=last["end_seconds"], seconds=seconds)
