"""按呈现顺序从剧本恢复对白，切镜不复制原文。"""
from fastapi import HTTPException

from app.schemas.studio.shooting_plans import ShotTiming


def check_beats(plan, incoming):
    texts = {item["id"]: item["text"] for scene in plan.structured_script["scenes"]
             for item in scene["items"] if item["kind"] == "dialogue"}
    for beat in incoming.beats:
        if beat.kind != "dialogue":
            continue
        if beat.item_id not in incoming.item_ids or not beat.first <= beat.last <= len(texts.get(beat.item_id, "")):
            raise HTTPException(422, "请选择本镜正式对白范围")


def speaker_names(scene, item):
    """按正式参与者顺序署名，只取本条承担发声职责的人物。"""
    return [p.name for p in scene.participants if p.id in item.participation
            and "speaker" in item.participation[p.id].roles]


def shot_timing(plan):
    """以参与职责识别说话人，不从画内人物猜测。"""
    items = {item.id: (scene, item) for scene in plan.structured_script.scenes for item in scene.items}
    result = {}
    previous = {}
    offset = 0
    for shot in plan.shots:
        start = offset
        offset += shot.duration
        if not shot.beats:
            continue
        # 各段起点都相对本镜，重叠只计算一次，显式空档保留。
        estimated = max(round(b.start + b.seconds, 9) for b in shot.beats)
        row = result[str(shot.id)] = ShotTiming(estimated=estimated)
        if shot.limit_seconds is not None and estimated > shot.limit_seconds:
            row.issues.append("无法满足时限")
        if estimated > shot.duration:
            row.issues.append("声画超出预计时长")
        for beat in sorted(shot.beats, key=lambda b: b.start):
            if beat.kind != "dialogue":
                continue
            scene, item = items[beat.item_id]
            names = speaker_names(scene, item)
            speaker = "、".join(names) or item.attributes.get("speaker") or "发声者待核对"
            row.lines.append(f"{speaker} · {item.text[beat.first-1:beat.last]}")
            prior = previous.get(item.id)
            expected = prior[0] + 1 if prior else 1
            if beat.first != expected:
                row.issues.append("对白断句" if beat.first > expected else "对白重复或错序")
            if prior and round(start + beat.start - prior[1], 9):
                row.issues.append("对白时间不连续")
            previous[item.id] = (beat.last, start + beat.start + beat.seconds, row)
    for key, (last, _, row) in previous.items():
        if last != len(items[key][1].text):
            row.issues.append("对白未完")
    return result


def check_split(original, parts):
    """切点只改变镜内坐标。保留超时段，按原有时段顺序逐一核对并行内容。"""
    left, right = parts
    if round(left.duration + right.duration, 9) != round(original.duration, 9):
        raise HTTPException(422, "拆镜请保持预计总时长，调时请单独保存")
    if any((part.item_ids, part.original_number, part.limit_seconds, part.source_ranges, part.redesigned) !=
           (original.item_ids, original.original_number, original.limit_seconds, original.source_ranges,
            original.redesigned) for part in parts):
        raise HTTPException(422, "请保留原镜剧本位置、原稿和时限")
    transfers = [part.staging.transfer for part in parts if part.staging and part.staging.transfer]
    if transfers != ([original.staging.transfer] if original.staging and original.staging.transfer else []):
        raise HTTPException(422, "请将原镜交接安排在实际换手的一镜")
    before, after = iter(left.beats), iter(right.beats)
    cut = left.duration
    for beat in original.beats:
        end = round(beat.start + beat.seconds, 9)
        pieces = []
        if beat.start < cut:
            pieces.append((next(before, None), beat.start, min(end, cut) - beat.start))
        if end > cut:
            pieces.append((next(after, None), max(0, beat.start - cut), end - max(beat.start, cut)))
        for piece, start, seconds in pieces:
            if (not piece or piece.kind != beat.kind or round(piece.start - start, 9)
                    or round(piece.seconds - seconds, 9)):
                raise HTTPException(422, "请按切点保留原镜声画和停顿")
        if beat.kind == "dialogue":
            first = beat.first
            for piece, _, _ in pieces:
                if piece.item_id != beat.item_id or piece.first != first:
                    raise HTTPException(422, "请按原顺序分配同一句对白")
                first = piece.last + 1
            if first != beat.last + 1:
                raise HTTPException(422, "请完整保留原镜对白")
    if next(before, None) or next(after, None):
        raise HTTPException(422, "拆镜不能额外增加声画时段")
