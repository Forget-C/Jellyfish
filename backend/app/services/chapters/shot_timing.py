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
            names = [p.name for p in scene.participants if p.id in item.participation
                     and "speaker" in item.participation[p.id].roles]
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
