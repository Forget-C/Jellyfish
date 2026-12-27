"""同章复制，仅取正式业务字段，副本首次打开时独立领取编辑权。"""
from hashlib import sha256

from fastapi import HTTPException

from app.models.studio_projects import ShootingPlan
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.projects import ChapterRead
from app.schemas.studio.shooting_plans import PlanCopy, PlanDirection, PlanSyncResult
from app.services.chapters.plan_sync import map_script
from app.services.chapters.plan_impact import adopted_basis, design_reviews
from app.services.chapters.production_objects import enumerate_objects, validate_designs, validate_looks
from app.services.chapters.shooting_plans import project_place, read
from app.services.studio.plan_references import require_plan_image


def _objects(source, target, positions):
    """按实际参与范围核对对象归属和形象。"""
    target.manual_objects = [row for row in source.manual_objects or [] if row["scene_id"] in positions]
    target.arrangements = {person: row for person, row in (source.arrangements or {}).items() if person in positions}
    objects = enumerate_objects(AdoptedScript.model_validate(source.structured_script), target.manual_objects, target.arrangements)
    included = {obj.id for obj in objects if any(use.scene_id in positions for use in obj.uses)}
    looks = [row for row in source.shared_looks or [] if row["object_id"] in included]
    designs = [row for row in source.object_designs or [] if row["scene_id"] in positions
               and row.get("choice", {}).get("method") not in ("exclude", "defer")]
    validate_designs(objects, designs)
    validate_looks(objects, looks, designs)
    target.shared_looks = looks
    target.object_designs = designs


def _designs(source, target, positions):
    """缩小共同范围后只有一个位置时转为局部决定，已经存在的例外优先。"""
    data = source.direction
    reviews = design_reviews(source)
    result = {}
    for part in ("decisions", "cues", "performance", "sound", "blocking", "art", "camera", "editing"):
        result[part] = {key: value for key, value in data.get(part, {}).items()
                        if key in positions and key not in reviews.get(part, {})}
    ratio = (target.requirements or {}).get("video_ratio", "").strip()
    result["camera"] = {key: row for key, row in result["camera"].items() if row["video_ratio"] == ratio}
    shared = set()
    for row in data.get("shared", []):
        keys = [key for key in row["targets"] if key in positions]
        if len(keys) == 1:
            result["decisions"].setdefault(keys[0], row["text"])
        elif keys:
            shared.update(keys)
            result.setdefault("shared", []).append(dict(row, targets=keys))
    result["reasons"] = {key: value for key, value in data.get("reasons", {}).items() if key in shared}
    for row in data.get("spaces", []):
        keys = [key for key in row["targets"] if key in result["art"]]
        if keys and not row["conflict"]:
            result.setdefault("spaces", []).append(dict(row, targets=keys))
    looks = {row["id"] for row in target.shared_looks or []}
    for row in data.get("carry", []):
        if row["target"] in positions:
            result.setdefault("carry", []).append(row)
    for note in data.get("continuity", []):
        if note["edge"]["target"] in positions and (not note.get("look_id") or note["look_id"] in looks):
            result.setdefault("continuity", []).append(note)
    return result


async def create(db, chapter, source_id: str, body: PlanCopy) -> ShootingPlan:
    """调用方已持章锁。复用创建重放字段，副本按完整意图匹配，改名后仍能重读。"""
    intent = "copy:" + sha256((source_id + body.model_dump_json(exclude_none=True)).encode()).hexdigest()
    key = (chapter.id, str(body.target_id))
    existing = await db.get(ShootingPlan, key, with_for_update=True)
    if existing:
        if existing.initial_name == intent:
            return existing
        raise HTTPException(409, "副本编号已使用，请重新核对")
    source = await read(db, chapter.id, source_id)
    if source.revision != body.revision or source.basis_version != body.basis_version:
        raise HTTPException(409, "来源方案已更新，请重新核对")
    target = ShootingPlan(chapter_id=chapter.id, id=str(body.target_id), initial_name=intent, name=body.name,
                          revision=1, basis_version=source.basis_version, structured_script=source.structured_script,
                          selected_scenes=source.shooting_order, requirements={})
    positions = {row["id"] for scene in source.structured_script["scenes"] if scene["id"] in target.shooting_order
                 for row in [scene, *scene["items"], *scene["participants"]]}
    if body.requirements and source.requirements:
        timings = {key: value for key, value in source.requirements.get("timings", {}).items() if not key or key in positions}
        target.requirements = dict(source.requirements, timings=timings)
    if body.objects:
        _objects(source, target, positions)
    if source.direction and (body.statement or body.designs):
        direction = PlanDirection.model_validate(_designs(source, target, positions) if body.designs else {})
        direction.statement = source.direction.get("statement", "") if body.statement else ""
        target.design_data = adopted_basis(target, None, direction.model_dump(), None)
    if body.chapter_version:
        current = ChapterRead.model_validate(chapter)
        if current.basis_version != body.chapter_version:
            raise HTTPException(409, "正式章节已更新，请重新打开核对")
        _, changes = map_script(target, current, PlanSyncResult())
        for field, value in changes.items():
            setattr(target, field, value)
    # 只锁定最终仍被引用的文件与场所，随副本在同一事务建立保护。
    for art in (target.direction or {}).get("art", {}).values():
        if art.get("place_id"):
            await project_place(db, chapter.project_id, art["place_id"])
    for file_id in sorted({row["reference_file_id"] for row in target.object_designs or [] if row.get("reference_file_id")}):
        await require_plan_image(db, chapter, file_id)
    db.add(target)
    await db.flush()
    return target
