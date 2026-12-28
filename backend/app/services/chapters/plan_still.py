"""图片和外部制作只记录方案意向，不创建生成任务。"""


from fastapi import HTTPException

from app.services.studio.plan_references import require_plan_image


IMAGE_PURPOSES = {"start_frame", "end_frame", "key_frame", "image"}
NOTE_PURPOSES = {"external", "black", "audio", "post"}


async def save_still(db, chapter, plan, row):
    """按主拍法和位置增改，保留同镜其他用途。"""
    if row.shot_id != row.approach_id or not any(s["id"] == str(row.shot_id) for s in plan.shots):
        raise HTTPException(422, "请指定本镜主拍法")
    position = row.position
    if position.purpose not in IMAGE_PURPOSES | NOTE_PURPOSES or not position.intent.strip():
        raise HTTPException(422, "请指定图片或外部用途并填写制作要求")
    if position.purpose in NOTE_PURPOSES and row.file_id:
        raise HTTPException(422, "纯说明位置不能绑定项目图片")
    if row.file_id:
        await require_plan_image(db, chapter, row.file_id)
    saved = plan.design_data or {}
    positions = list(saved.get("_still_positions", []))
    for index, existing in enumerate(positions):
        if existing["shot_id"] == str(row.shot_id) and existing["position"]["position_id"] == row.position.position_id:
            if existing["position"]["purpose"] != position.purpose:
                raise HTTPException(422, "不同用途请另建位置")
            positions[index] = row.model_dump(mode="json")
            break
    else:
        positions.append(row.model_dump(mode="json"))
    plan.design_data = dict(saved, _still_positions=positions)
