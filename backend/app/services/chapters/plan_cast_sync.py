"""整套换稿只继承可对应的出镜选择，保留旧图出处供核对。"""


def map_cast(saved, mapping):
    """方案人选按项目角色独立保存。本场人选看参与者，动作人选与图片还须核对动作。"""
    result = {}
    if cast := saved.get("_plan_cast"):
        result["_plan_cast"] = cast
    for field, label in (("_local_cast", "局部选角"), ("_actor_photos", "本次档案照"), ("_look_photos", "本次定妆照"),
                         ("_no_look_photos", "本次不用定妆照")):
        for row in saved.get(field, []):
            person, item = row["participant_id"], row["item_id"]
            reliable = person in mapping.safe and (not item or item in mapping.safe)
            detail = row
            if field in ("_actor_photos", "_look_photos"):
                detail = {
                    "参与者": person, "用途": row["purpose"], "顺序": row.get("order"),
                    "演员": row.get("actor_id"), "角色": row.get("character_id"),
                    "套别": row.get("look_id"), "图片": row.get("look_image_id") or row.get("image_id"),
                    "原件": row["file_id"],
                }
            if mapping.keep(item or person, label, detail, reliable):
                result.setdefault(field, []).append(row)
    return result
