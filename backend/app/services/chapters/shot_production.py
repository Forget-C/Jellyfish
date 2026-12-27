"""拆合只重定位有完整对应的制作安排，保留原镜行供追溯。"""
from fastapi import HTTPException

from app.schemas.studio.shooting_plans import VideoPosition
from app.services.chapters.plan_video import check_handoffs
from app.services.studio.plan_references import player_images


def migrate_production(plan, originals, children):
    """主拍法必须完整覆盖新镜。备选及正文沿稳定位置匹配，不按文本猜测。"""
    saved = plan.design_data
    main = saved.get("_video_positions", [])
    alternatives = saved.get("_alternatives", [])
    prompts = saved.get("_position_prompts", [])
    groups = [[v for v in main if v["shot_id"] == row["id"]] for row in originals]
    if any(not rows or rows[-1]["end_seconds"] != shot["duration"] for rows, shot in zip(groups, originals)):
        return
    if len(children) == 2:
        cut = children[0].duration
        rows = groups[0]
        index = next((i + 1 for i, row in enumerate(rows) if row["end_seconds"] == cut), None)
        if not index or (rows[index - 1].get("segment") or {}).get("bridge"):
            return
        batches = [rows[:index], rows[index:]]
    else:
        batches = [groups[0] + groups[1]]
    for child, batch in zip(children, batches):
        target = str(child.id)
        refs = {(pid, span): image for _, pid, span, image in player_images([child.model_dump(mode="json")])}
        offsets = {originals[0]["id"]: -batch[0]["start_seconds"]}
        if len(originals) == 2:
            offsets[originals[1]["id"]] = originals[0]["duration"]
        moved = _move(batch, target, offsets, refs, True)
        if not moved:
            continue
        positions = list(zip(batch, moved))
        takes = []
        for take in alternatives:
            rows = take["positions"]
            key = rows[0]["shot_id"]
            if not set(take["source_ids"]).issubset(
                    v["position"]["position_id"] for v in batch if v["shot_id"] == key):
                continue
            copied = _move(rows, target, offsets, refs, False)
            if copied:
                takes.append(dict(take, positions=copied))
                positions.extend(zip(rows, copied))
        texts = []
        for old, new in positions:
            for prompt in prompts:
                if (prompt["shot_id"], prompt["approach_id"], prompt["position_id"], prompt["purpose"]) != (
                        old["shot_id"], old["approach_id"], old["position"]["position_id"], old["position"]["purpose"]):
                    continue
                if (prompt["basis"].get("relocated_position", prompt["basis"]["position"]) == old
                        and all(_matches(refs, ref) for ref in prompt.get("references", []))):
                    texts.append(dict(prompt, shot_id=target, approach_id=new["approach_id"],
                                      purpose=new["position"]["purpose"],
                                      basis=dict(prompt["basis"], relocated_position=new)))
        saved = dict(saved, _video_positions=saved["_video_positions"] + moved,
                     _alternatives=saved.get("_alternatives", []) + takes,
                     _position_prompts=saved.get("_position_prompts", []) + texts)
    plan.design_data = saved


def _matches(refs, ref):
    image = refs.get((ref["participant_id"], ref.get("span_id")))
    return image and all(image.get(k) == ref[k] for k in ("file_id", "purpose", "source", "object_id"))


def _move(rows, target, offsets, refs, main):
    if len({row["position"]["position_id"] for row in rows}) != len(rows):
        return []
    result = []
    for row in rows:
        bridge = (row.get("segment") or {}).get("bridge")
        if bridge and bridge["kind"] in ("follow_still", "alternative"):
            return []
        for image in row.get("image_inputs", []):
            if any(refs.get((src["participant_id"], src.get("span_id")), {}).get("file_id") != image["file_id"]
                   for src in image["sources"]):
                return []
        offset = offsets[row["shot_id"]]
        result.append(dict(row, shot_id=target, approach_id=target if main else row["approach_id"],
                           start_seconds=round(row["start_seconds"] + offset, 9),
                           end_seconds=round(row["end_seconds"] + offset, 9),
                           position=dict(row["position"], purpose="video" if len(rows) == 1 else "segment")))
    try:
        check_handoffs([VideoPosition.model_validate(row) for row in result])
    except HTTPException:
        return []
    return result
