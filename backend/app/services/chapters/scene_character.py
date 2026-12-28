"""在已采用的剧本位置选用项目制作角色，不更改身份与项目选角。"""
from fastapi import HTTPException

from app.models.studio_assets import Character
from app.schemas.structured_script import AdoptedScript
from app.services.chapters.production_objects import enumerate_objects


def pending_items(script):
    proof = script.get('conversion') or {}
    pending = {row['target'] for row in proof.get('pending_participants', [])}
    pending.update(key for row in proof.get('fact_waits', []) for key in row['targets'])
    pending.update(key for row in script.get('recipient_edits', []) for key in row['pending'])
    return pending


def validate_position(plan, edit):
    """只按稿内唯一参与者编号共享决定。入口仍须对应真实的出镜位置。"""
    script = AdoptedScript.model_validate(plan.structured_script)
    pid = edit.participant_id
    positions = [(obj.id, use) for obj in enumerate_objects(script) for use in obj.uses
                 if use.scene_id == edit.scene_id and use.participant_id == pid]
    if edit.scene_id not in plan.shooting_order or not any(use.item_id == edit.item_id for _, use in positions):
        raise HTTPException(422, "请选择拍摄范围内的有效参与位置")
    pending = pending_items(plan.structured_script)
    methods = {row["object_id"]: (row.get("choice") or {}).get("method")
               for row in plan.object_designs or [] if row["scene_id"] == edit.scene_id}
    current = plan.arrangements or {}
    entry = current.get(pid, {"separate": False, "uses": {}})
    for key, use in positions:
        method = methods.get(f"participant:{pid}" if entry["separate"] else key)
        if (use.review_reason or method in ("exclude", "defer") or
                pending.intersection((pid, edit.scene_id, use.item_id))):
            raise HTTPException(422, "请先核对本场参与者和制作取舍")
    return entry


async def select_character(db, project_id, plan, edit):
    """本场选择只写方案，不增加项目候选。"""
    entry = validate_position(plan, edit)
    character = await db.get(Character, edit.character_id, with_for_update=True)
    if not character or character.project_id != project_id or character.id != edit.character_id:
        raise HTTPException(422, "请选择本项目可用的制作角色")
    entry = {key: value for key, value in entry.items() if key != "from_project_default"}
    return {**(plan.arrangements or {}), edit.participant_id: dict(entry, character_id=character.id, character_name=character.name)}
