"""同章复制，仅取正式业务字段，副本首次打开时独立领取编辑权。"""
from hashlib import sha256

from fastapi import HTTPException

from app.models.studio_projects import ShootingPlan
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.projects import ChapterRead
from app.schemas.studio.shooting_plans import PlanCopy, PlanDirection, PlanSyncResult
from app.services.chapters.plan_copy_cast import copy_cast
from app.services.chapters.plan_sync import map_script
from app.services.chapters.plan_impact import adopted_basis, design_reviews
from app.services.chapters.production_objects import enumerate_objects, validate_designs, validate_looks
from app.services.chapters.shooting_plans import check_shot_images, check_shot_staging, detail, project_place, read
from app.services.chapters.plan_still import save_still
from app.services.chapters.plan_video import save_video
from app.services.generation_canvas.model_options import get_video_planning_option
from app.services.studio.plan_references import require_plan_image


def _objects(source, target, positions, requested):
    """先按来源的独立参与者划分选择，再用副本实际保留的安排复核形象归属。"""
    script = AdoptedScript.model_validate(source.structured_script)
    original = enumerate_objects(script, source.manual_objects, source.arrangements)
    eligible = {obj.id for obj in original if any(use.scene_id in positions for use in obj.uses)}
    included = set(requested) if requested else eligible
    if not included <= eligible or (requested and len(included) != len(requested)):
        raise HTTPException(422, "请核对拍摄范围内的制作对象")
    people = {use.participant_id for obj in original if obj.id in included
              for use in obj.uses if use.scene_id in positions}
    target.manual_objects = [row for row in source.manual_objects or []
                             if row["scene_id"] in positions and f"manual:{row['id']}" in included]
    target.arrangements = {person: row for person, row in (source.arrangements or {}).items() if person in people}
    objects = enumerate_objects(script, target.manual_objects, target.arrangements)
    looks = [row for row in source.shared_looks or [] if row["object_id"] in included]
    designs = [row for row in source.object_designs or [] if row["scene_id"] in positions and row["object_id"] in included
               and (row.get("choice") or {}).get("method") not in ("exclude", "defer")]
    for row in designs:
        parent = (row.get("choice") or {}).get("part_of")
        if (parent and parent not in included) or not included.issuperset(row["members"]):
            raise HTTPException(422, "请一并选择群体及关联对象")
    validate_designs(objects, designs)
    validate_looks(objects, looks, designs)
    target.shared_looks = looks
    target.object_designs = designs
    return included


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


async def _videos(db, target, view, requested):
    """先重验主拍法的完整范围，再按所选备选重建替代关系。"""
    selected = set(map(str, requested))
    primary = {row["id"] for row in target.shots} & selected
    scenes = {item["id"]: scene["id"] for scene in target.structured_script["scenes"]
              for item in scene["items"]}
    models = {scenes[item]: view.video_models.get(scenes[item]) for shot in target.shots
              if shot["id"] in primary for item in shot["item_ids"]}
    for model in sorted(filter(None, set(models.values()))):
        if not (await get_video_planning_option(db, model, selecting=True)).capability:
            raise HTTPException(422, f"{model} · 请重新核对视频目标模型")
    target.design_data = dict(target.design_data, _video_models=models)
    copied = set()
    for key in sorted(primary):
        positions = [row for row in view.video_positions if str(row.shot_id) == key]
        if positions:
            await save_video(db, target, positions)
            copied.add(key)
    for alt in view.alternatives:
        first = alt.positions[0]
        if str(first.approach_id) in selected and str(first.shot_id) in primary:
            await save_video(db, target, alt.positions, alt.source_ids)
            target.design_data["_alternatives"][-1]["selected"] = alt.selected
            copied.add(str(first.approach_id))
    if len(copied) != len(requested):
        raise HTTPException(422, "请核对镜头、主拍法与备选拍法")


async def _storyboard(db, chapter, source, target, body, mapping):
    """只带入对应的正式条目，重新核实副本实际使用。"""
    view = detail(source)
    chosen = set(map(str, body.shot_ids or []))
    stills = set(map(str, body.still_shot_ids or []))
    shots = [row for row in source.shots if row["id"] in chosen]
    eligible = {str(row.shot_id) for row in view.still_positions}
    if (len(shots) != len(body.shot_ids or []) or not stills <= chosen & eligible
            or len(stills) != len(body.still_shot_ids or [])):
        raise HTTPException(422, "请核对正式镜头与图片位置")
    allowed = {item["id"] for scene in source.structured_script["scenes"]
               if scene["id"] in source.shooting_order for item in scene["items"]}
    if mapping:
        allowed.intersection_update(mapping.safe)
    target.design_data = dict(target.design_data or {}, _shots=shots)
    for shot in shots:
        if not allowed.issuperset(shot["item_ids"]):
            raise HTTPException(409, f'{shot["id"]} · 请核对目标剧本条目')
        check_shot_staging(target, shot)
    await check_shot_images(db, chapter, target)
    for row in view.still_positions:
        if str(row.shot_id) in stills:
            try:
                await save_still(db, chapter, target, row)
            except HTTPException as exc:
                raise HTTPException(exc.status_code, f"{row.position.position_id} · {exc.detail}") from exc


async def create(db, chapter, source_id: str, body: PlanCopy, *, preview=False) -> ShootingPlan:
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
    if body.object_ids and not body.objects:
        raise HTTPException(422, "请先勾选制作对象")
    included = _objects(source, target, positions, body.object_ids) if body.objects else set()
    if source.direction and (body.statement or body.designs):
        direction = PlanDirection.model_validate(_designs(source, target, positions) if body.designs else {})
        direction.statement = source.direction.get("statement", "") if body.statement else ""
        target.design_data = adopted_basis(target, None, direction.model_dump(), None)
    mapping = None
    if body.chapter_version:
        current = ChapterRead.model_validate(chapter)
        if current.basis_version != body.chapter_version:
            raise HTTPException(409, "正式章节已更新，请重新打开核对")
        mapping, changes = map_script(target, current, PlanSyncResult())
        for field, value in changes.items():
            setattr(target, field, value)
    if included:
        await copy_cast(db, chapter, source, target, included, mapping)
    # 只锁定最终仍被引用的文件与场所，随副本在同一事务建立保护。
    for art in (target.direction or {}).get("art", {}).values():
        if art.get("place_id"):
            await project_place(db, chapter.project_id, art["place_id"])
    for file_id in sorted({row["reference_file_id"] for row in target.object_designs or [] if row.get("reference_file_id")}):
        await require_plan_image(db, chapter, file_id)
    if body.shot_ids or body.still_shot_ids or body.approach_ids:
        await _storyboard(db, chapter, source, target, body, mapping)
    if body.approach_ids:
        await _videos(db, target, detail(source), body.approach_ids)
    if preview:
        return target
    db.add(target)
    await db.flush()
    return target
