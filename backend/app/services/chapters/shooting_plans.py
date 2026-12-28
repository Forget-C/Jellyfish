"""保存方案名称、要求、拍摄顺序和导演决定，沿用首次建立时的正式剧本和身份清单。"""
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.tenant_access import TenantAsyncSession
from app.models.directing import StoryboardDraft
from app.models.studio_projects import Chapter, ShootingPlan
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.projects import ChapterRead, ProjectRequirements
from app.schemas.studio.shooting_plans import FirstDeliveryReceipt, PlanActor, PlanRead, PlanRequirements, PlanSave, PlanShot, PlanSummary, PositionPromptRead, ProductionHistory, ShotMergeRecord, ShotSplitRecord, StillPosition, VideoAlternativeRead, VideoPosition
from app.services.generation_canvas.model_options import default_video_option, get_video_planning_option
from app.services.studio.plan_references import player_images, require_plan_image
from app.services.studio.story_change_log import fingerprint
from app.services.studio.project_access import require_project
from app.services.chapters.plan_impact import adopted_basis, design_reviews
from app.services.chapters.shot_production import migrate_production
from app.services.chapters.shot_merge import join_designs, join_stages
from app.services.chapters.shot_constraints import shot_issues
from app.services.chapters.shot_timing import check_beats, check_split, shot_timing
from app.services.chapters.shot_designs import apply_design, changes_original, shot_designs
from app.services.chapters import default_adoption
from app.services.chapters.plan_cast import cast_actor
from app.services.chapters.scene_character import select_character
from app.services.chapters.plan_editor import new_editor, require_editor
from app.services.chapters.production_objects import arranged, check_batch, enumerate_objects, update_designs, validate_designs, validate_looks


async def undelivered_counts(db: AsyncSession, chapter_ids: list[str]) -> dict[str, int]:
    """首次成功后按画布计数，未交付范围不重复计为方案。"""
    if not chapter_ids:
        return {}
    rows = union_all(
        select(ShootingPlan.chapter_id).where(ShootingPlan.chapter_id.in_(chapter_ids),
                                              ShootingPlan.delivery_snapshot["receipt"]["canvas_id"].as_string().is_(None)),
        select(StoryboardDraft.chapter_id).where(StoryboardDraft.chapter_id.in_(chapter_ids),
                                                StoryboardDraft.stage != "delivered"),
    ).subquery()
    return dict((await db.execute(select(rows.c.chapter_id, func.count()).group_by(rows.c.chapter_id))).all())


def _scene_counts(plan) -> dict[str, int]:
    """遗漏问题的相邻镜头仅供定位，按实际问题目标判断受阻场次。"""
    if not plan.shots:
        return {}
    saved = detail(plan)
    pending = {issue.target for issue in saved.shot_issues}
    if "" in pending:
        return {}
    # 跨场镜头对所有承担的条目生效，回执里的首场只用于定位。
    delivered = {row.shot_id for batch in [saved.first_delivery, *saved.additions] if batch
                 for row in (batch.added or [batch])}
    unadded = {item for shot in saved.shots if shot.id not in delivered for item in shot.item_ids}
    complete = [scene for scene in saved.structured_script.scenes
                if scene.id in saved.shooting_order and scene.items and scene.id not in pending
                and all(item.id not in pending for item in scene.items)
                and all(person.id not in pending for person in scene.participants)]
    return {"storyboard_scene_count": len(complete),
            "delivered_scene_count": sum(all(item.id not in unadded for item in scene.items) for scene in complete)}


async def summaries(db: AsyncSession, chapter: Chapter) -> list[PlanSummary]:
    """按实际采用稿比较，原文或保存时间变化不单独构成剧本差异。"""
    current = AdoptedScript.model_validate(chapter.structured_script) if chapter.structured_script else None
    rows = await db.scalars(select(ShootingPlan)
                            .where(ShootingPlan.chapter_id == chapter.id)
                            .order_by(ShootingPlan.updated_at.desc(), ShootingPlan.id))
    return [PlanSummary(id=row.id, first_delivery=row.first_delivery, updated_at=row.updated_at, name=row.name, revision=row.revision,
                        **_scene_counts(row),
                        scene_count=len(row.structured_script["scenes"]),
                        current_script=AdoptedScript.model_validate(row.structured_script) == current)
            for row in rows]


async def read(db: AsyncSession, chapter_id: str, plan_id: str) -> ShootingPlan:
    """按实际授权的章节查找，包括未知回执的核实。"""
    plan = await db.get(ShootingPlan, (chapter_id, plan_id))
    if not plan:
        raise HTTPException(404, "找不到该拍摄方案")
    return plan


def _validate_order(plan: ShootingPlan, order: list[str] | None) -> None:
    """范围只引用本方案正式剧本中的有效场次，不以场号或标题匹配。"""
    if order is None:
        return
    valid = {scene["id"] for scene in plan.structured_script["scenes"]}
    if len(set(order)) != len(order) or not valid.issuperset(order):
        raise HTTPException(422, "拍摄顺序包含重复或无效场次")


async def _check_project(db: TenantAsyncSession, chapter: Chapter, expected: PlanRequirements) -> None:
    """锁定项目后核对本次所见要求，空字符串与未填写等价。风格统一仅控制新建预填。"""
    project = await require_project(db, chapter.project_id, "read", lock=True)
    current = ProjectRequirements.model_validate(project, from_attributes=True).model_dump()
    current.update(visual_style=project.visual_style, video_ratio=project.default_video_ratio)
    if any((getattr(expected, key) or "") != (value or "") for key, value in current.items()):
        raise HTTPException(409, "项目要求已更新，请重新核对")


def performance_targets(script, order):
    """参与者编号在同稿唯一。仅提及或未参与正文者无临场表演。"""
    return {key: scene["id"] for scene in script["scenes"] if scene["id"] in order
            for item in scene["items"] for key in item["participant_ids"]
            if set(item["participation"].get(key, {}).get("modes", [])) != {"mentioned"}}


def blocking_positions(item, people):
    """仅允许该条实际在场者。剧本指定的位置作为不可替换的起点。"""
    return {person["id"]: person.get("position", "").strip() for person in people
            if person["id"] in item["participant_ids"] and
            (not (modes := item["participation"].get(person["id"], {}).get("modes"))
             or "present" in modes or "hidden" in modes)}


def _image_binding(ref):
    """调整顺序不重新选图。已固定的图片可以与当前场次默认图不同。"""
    return {k: v for k, v in ref.items() if k != "input_order"}


async def check_shot_images(db, chapter, plan, before=None):
    """启用时核实原件，历史固定图即使已失效也可以逐处解除。"""
    changed = [(shot, pid, ref) for shot, pid, span_id, ref in player_images(plan.shots)
               if before is None or before.get((shot["id"], pid, span_id)) != _image_binding(ref)]
    if not changed:
        return
    objects = enumerate_objects(AdoptedScript.model_validate(plan.structured_script),
                                plan.manual_objects, plan.arrangements)
    designs = {(d["scene_id"], d["object_id"]): d for d in plan.object_designs or []}
    for shot, pid, ref in changed:
        location = f'{shot["intent"]} · {shot["id"]} · {pid} · ' if before is None else ""
        uses = [use for obj in objects if obj.id == ref["object_id"] for use in obj.uses
                if use.participant_id == pid and use.item_id in shot["item_ids"]]
        if not uses:
            raise HTTPException(422, location + "图片主体不属于本镜参与者")
        for use in uses:
            design = designs.get((use.scene_id, ref["object_id"]), {})
            if design.get("choice", {}).get("method") in {"exclude", "defer"}:
                raise HTTPException(422, location + "请先核对本场制作对象")
            if ref["source"] == "scene" and (design.get("reference_file_id") != ref["file_id"]
                    or use.review_reason or (use.look_id and str(use.look_id) != design.get("look_id"))):
                raise HTTPException(422, location + "请重新核对本场选图与形象")
    for file_id in sorted({ref["file_id"] for _, _, ref in changed}):
        try:
            await require_plan_image(db, chapter, file_id)
        except HTTPException as exc:
            if before is not None:
                raise
            affected = [f'{shot["intent"]} · {pid}' for shot, pid, ref in changed if ref["file_id"] == file_id]
            raise HTTPException(exc.status_code, "、".join(affected) + " · " + exc.detail) from exc


def check_shot_staging(plan, shot):
    """逐人核对正式条目。同一条目记录过的同一交接不能跨镜再记。"""
    staging = shot.get("staging")
    if not staging:
        return
    keys = set(shot["item_ids"])
    available = {key for scene in plan.structured_script["scenes"] for item in scene["items"]
                 if item["id"] in keys for key in item["participant_ids"]
                 if set(item["participation"].get(key, {}).get("modes", [])) != {"mentioned"}}
    if any(player["participant_id"] not in available for player in staging.get("players", [])):
        raise HTTPException(422, "请安排所选剧本条目的参与者，仅提及者不能出镜")
    if transfer := staging.get("transfer"):
        for row in plan.shots:
            prior = (row.get("staging") or {}).get("transfer")
            if row["id"] != shot["id"] and prior and keys.intersection(row["item_ids"]) and all(
                    prior[k] == transfer[k] for k in ("giver", "receiver", "prop")):
                raise HTTPException(422, "该条目已记录同一交接，请只在实际换手的镜头填写")


def _validate_carry(plan, direction, order):
    """按剧本条目、参与者核对，不按拍摄顺序指定前场。"""
    items = {item["id"]: (scene["id"], item.get("participant_ids", []))
             for scene in plan.structured_script["scenes"] for item in scene["items"]}
    seen = set()
    for row in direction.get("carry", []):
        target, people = items.get(row["target"], (None, []))
        source = items.get(row["source"], (None, []))[0]
        key = (row["source"], row["target"], row["participant"], row["subject"])
        if key in seen:
            raise HTTPException(422, "重复的承接说明")
        seen.add(key)
        if row in (plan.direction or {}).get("carry", []):
            continue
        if (not source or source == target or target not in order or row["participant"] not in people
                or not row["participant"]):
            raise HTTPException(422, f"请核对{row['subject']}的来源、后场与参与者")


def _validate_continuity(plan, direction, order):
    """按留存剧本的引用和拆项原位核对，移出范围后仅允许保留旧记录。"""
    script = plan.structured_script
    _validate_carry(plan, direction, order)
    edges = (script.get("conversion") or {}).get("continuity", [])
    items = {item["id"]: (scene["id"], item.get("piece") or {})
             for scene in script["scenes"] for item in scene["items"]}
    seen = set()
    for note in direction.get("continuity", []):
        edge = note["edge"]
        key = tuple(sorted(edge.items()))
        if key in seen:
            raise HTTPException(422, "同一承接位置只能记录一次")
        seen.add(key)
        if note in (plan.direction or {}).get("continuity", []):
            continue
        if note.get("look_id") and not any(look["id"] == note["look_id"] for look in plan.shared_looks or []):
            raise HTTPException(422, "请选择本方案已有造型")
        scene, target = items.get(edge["target"], (None, {}))
        _, source = items.get(edge["source"], (None, {}))
        original = dict(edge, source=source.get("original", edge["source"]), target=target.get("original", edge["target"]))
        if (scene not in order or original not in edges
                or source and (source["end"] <= edge["start"] or source["start"] >= edge["end"])):
            raise HTTPException(422, "请选择方案范围内的剧本承接位置")


def _validate_cues(plan, direction, order):
    """先核对实际次数，再按原次序的结束时间验证重现与反应。"""
    cues = direction.get("cues", {})
    items = {item["id"]: (scene["id"], item["kind"]) for scene in plan.structured_script["scenes"]
             for item in scene["items"]}
    ends = {}
    for key, cue in cues.items():
        if key not in items or (items[key][0] not in order and cue != (plan.direction or {}).get("cues", {}).get(key)):
            raise HTTPException(422, "请选择拍摄范围内的剧本条目")
        if items[key][1] == "dialogue" and cue["count"] != 1:
            raise HTTPException(422, "跨段对白只安排一次")
        actual = sorted((row for row in cue["placements"] if not row["replay"]), key=lambda row: row["start"])
        if [row["ordinal"] for row in actual] != list(range(1, cue["count"] + 1)):
            raise HTTPException(422, "请按顺序核对声画位置，避免重复或遗漏")
        ends[key] = [round(row["start"] + row["duration"], 9) for row in actual]
    for key, cue in cues.items():
        trigger = cue["after"]
        if trigger and (trigger not in cues or items[trigger][0] != items[key][0] or trigger == key):
            raise HTTPException(422, "请指定同场已安排的触发动作")
        for row in cue["placements"]:
            if row["replay"] and (row["ordinal"] > cue["count"] or row["start"] < ends[key][row["ordinal"] - 1]):
                raise HTTPException(422, "重现须在原次序结束后")
            if trigger and row["start"] < ends[trigger][-1]:
                raise HTTPException(422, "反应早于触发动作结束")


def _validate_blocking(plan, direction, order):
    changed = {key: row for key, row in direction.get("blocking", {}).items()
               if row != (plan.direction or {}).get("blocking", {}).get(key)}
    if not changed:
        return
    known = {key for space in direction.get("spaces", []) if not space["conflict"] and space["passage"]
             for key in space["targets"]}
    for scene in plan.structured_script["scenes"]:
        if scene["id"] in order:
            for item in scene["items"]:
                if row := changed.pop(item["id"], None):
                    positions = blocking_positions(item, scene["participants"])
                    for move in row["moves"]:
                        if move["needs_passage"] and scene["id"] not in known and row["outcome"] == "caught":
                            raise HTTPException(422, "通道待核实，交接请先保留未定")
                        key = move["participant"]
                        if key not in positions or positions[key] not in ("", move["start"]):
                            raise HTTPException(422, "请核对本条在场人物和指定位置")
    if changed:
        raise HTTPException(422, "走位须属于本次拍摄范围内的剧本条目")


async def project_place(db, project_id, place_id):
    """场所只能由明确选择的本项目编号取得，不按名称回退，也不读取图片。"""
    from app.models.studio_assets import Scene
    from app.services.studio.asset_access import require_asset_scope
    place = await db.get(Scene, place_id)
    if not place or place.project_id != project_id:
        raise HTTPException(422, "所选项目场所不可用")
    await require_asset_scope(db, place.project_id, "read")
    return dict(id=place.id, name=place.name, description=place.description)


async def _validate_spaces(db, chapter, plan, direction, order):
    """每场共用至多一份布局。更新美术时先保留原布局待核对。"""
    previous = plan.direction or {}
    seen = set()
    for row in direction.get("spaces", []):
        for target in row["targets"]:
            if target in seen or target not in direction.get("art", {}):
                raise HTTPException(422, "拍摄空间须按已采用美术的场次划分且不能重叠")
            seen.add(target)
            art = direction["art"][target]
            if art != previous.get("art", {}).get(target) and not row["conflict"]:
                raise HTTPException(422, "请先采用美术，再核对空间")
            if row not in previous.get("spaces", []):
                if target not in order and not row["conflict"]:
                    raise HTTPException(422, "请选择拍摄范围内的场次")
                if art["place_id"]:
                    await project_place(db, chapter.project_id, art["place_id"])


def _protect_original(plan, body, shots, shot, index):
    """只用正式条目判定保护范围。旧手写镜号不能据此推定为原稿。"""
    items = {item["id"]: item for scene in plan.structured_script["scenes"] for item in scene["items"]
             if item.get("attributes", {}).get("shot_number")}
    if not items:
        return
    order = {key: i for i, key in enumerate(items)}
    linked = [key for key in shot["item_ids"] if key in items]
    if body.add_shot and linked and shot.get("original_number") != items[linked[0]]["attributes"]["shot_number"]:
        raise HTTPException(422, "请核对正式剧本的原稿镜号")
    if body.confirm_original:
        return
    protected = bool(linked)
    if body.add_shot:
        # 多个编号条目可能跨镜，不能用镜号相同推定可合并。
        protected = len(linked) > 1 or bool(shot.get("redesigned"))
        for key in linked:
            if changes_original(items[key], shot):
                protected = True
            for position, other in enumerate(shots):
                for source in other["item_ids"]:
                    if source in items and (source == key or (position < index) != (order[source] < order[key])):
                        protected = True
    elif body.move_shot:
        protected = any(items.keys() & set(row["item_ids"]) for row in shots + [shot])
    elif body.edit_shot:
        previous = plan.shots[index]
        protected = protected or bool(items.keys() & set(previous["item_ids"]))
    if protected:
        raise HTTPException(409, "请先核对原稿镜头的安排和拍摄要求")


def _change_shot(plan: ShootingPlan, body: PlanSave) -> None:
    """只按稳定编号定位，呈现镜号仅用于决定写入位置。已删除的编号不能重新指向别镜。"""
    shots = list(plan.shots)
    saved = dict(plan.design_data or {})
    retired = saved.get("_retired_shots", [])
    incoming = body.add_shot or body.edit_shot
    key = str(incoming.id if incoming else body.move_shot or body.delete_shot)
    index = next((i for i, row in enumerate(shots) if row["id"] == key), None)
    if body.add_shot:
        if index is not None or key in retired:
            raise HTTPException(409, "镜头编号已占用")
        index = len(shots)
        shot = {}
    else:
        if index is None:
            raise HTTPException(409, "镜头已不存在")
        shot = shots.pop(index)
    if incoming:
        # 未提交的人工时限沿用原值，只有明确提交 null 才清除。
        if body.edit_shot and "limit_seconds" not in incoming.model_fields_set:
            incoming = incoming.model_copy(update={"limit_seconds": shot.get("limit_seconds")})
        if body.edit_shot and shot.get("original_number") != incoming.original_number:
            raise HTTPException(422, "不能改写原稿镜号")
        allowed = {item["id"] for scene in plan.structured_script["scenes"] if scene["id"] in plan.shooting_order
                   for item in scene["items"]}
        keys = incoming.item_ids
        if keys != shot.get("item_ids") and (len(set(keys)) != len(keys) or not allowed.issuperset(keys)):
            raise HTTPException(422, "请选择拍摄范围内的剧本条目，每条仅选一次")
        ranges = incoming.source_ranges
        if body.edit_shot and "source_ranges" not in incoming.model_fields_set and shot.get("source_ranges"):
            incoming = incoming.model_copy(update={"source_ranges": PlanShot.model_validate(shot).source_ranges})
            ranges = incoming.source_ranges
        changed = keys != shot.get("item_ids") or shot.get("source_ranges")
        if (ranges or (len(keys) > 1 and changed)) and set(ranges) != set(keys):
            raise HTTPException(422, "请逐项填写所选剧本条目的声画范围")
        if body.edit_shot:
            kept = {field: shot[field] for field in ("staging", "beats")
                    if field not in incoming.model_fields_set and shot.get(field)}
            if kept:
                incoming = type(incoming).model_validate({**incoming.model_dump(), **kept})
        check_beats(plan, incoming)
        shot = incoming.model_dump(mode="json")
        check_shot_staging(plan, shot)
    _protect_original(plan, body, shots, shot, body.shot_position - 1 if body.shot_position else index)
    if body.delete_shot:
        saved["_retired_shots"] = [*retired, key]
        if key in saved.get("_shot_designs", {}):
            saved["_shot_designs"] = {sid: rows for sid, rows in saved["_shot_designs"].items() if sid != key}
    else:
        if body.shot_position:
            index = body.shot_position - 1
        if index > len(shots):
            raise HTTPException(422, "镜号超出呈现范围")
        shots.insert(index, shot)
    plan.design_data = dict(saved, _shots=shots)


def _merge_shots(plan, body):
    """按当前相邻关系替换两镜，复用删除保护与新镜校验，失败时不提交。"""
    request = body.merge_shots
    index = next((i for i, row in enumerate(plan.shots) if row["id"] == str(request.first)), None)
    if index is None or index + 1 >= len(plan.shots) or plan.shots[index + 1]["id"] != str(request.second):
        raise HTTPException(409, "请先调序，只能按当前顺序合并相邻镜头")
    originals = plan.shots[index:index + 2]
    joined = join_stages(*originals, request)
    choices = join_designs((plan.design_data or {}).get("_shot_designs", {}), *originals)
    for key in (request.first, request.second):
        _change_shot(plan, body.model_copy(update=dict(merge_shots=None, delete_shot=key)))
    _change_shot(plan, body.model_copy(update=dict(merge_shots=None, add_shot=joined, shot_position=index + 1)))
    migrate_production(plan, originals, [joined])
    record = dict(originals=originals, child=str(joined.id))
    designs = {**plan.design_data.get("_shot_designs", {}), str(joined.id): choices}
    plan.design_data = dict(plan.design_data, _shot_designs=designs,
                            _shot_merges=[*plan.design_data.get("_shot_merges", []), record])


async def _adopt_structure(db, chapter, plan, body):
    """重算原镜和专业依据，客户端只能指定任务，不能夹带改写。"""
    from app.services.chapters.plan_direction import DirectionScope, matching_inputs, owned_direction_task
    from app.schemas.studio.shooting_plans import ApplyDesign, MergeShots, SplitShot
    task = await owned_direction_task(db, chapter, plan, body.adopt_structure)
    scope = DirectionScope.model_validate(task.input_snapshot["agent_input"])
    proposal = task.result.get("structure")
    if not proposal or not (scope.storyboard or {}).get("structure") or not await matching_inputs(
            db, chapter.project_id, plan, scope, task.result):
        raise HTTPException(409, "请选择当前修订明确授权的结构建议")
    key = proposal["shot_id"]
    action = scope.storyboard["structure"]["action"]
    body = body.model_copy(update=dict(adopt_structure=None, confirm_original=False))
    ids = [row["id"] for row in plan.shots]
    shot = plan.shots[ids.index(key)]
    if action == "handoff":
        from app.services.chapters.plan_video import save_video, selected_positions
        from app.schemas.studio.shooting_plans import VideoPosition
        rows = selected_positions(scope.storyboard, proposal["ends"])
        await save_video(db, plan, [VideoPosition.model_validate(row) for row in rows])
    elif action == "cue":
        source = proposal["source"]
        apply_design(plan, detail(plan), ApplyDesign(shot_id=key, source=source, status="here",
                     note=scope.storyboard["cues"][key][source], cue_start=proposal["seconds"]))
    elif action == "move":
        _change_shot(plan, body.model_copy(update=dict(move_shot=key, shot_position=ids.index(proposal["destination"])+1)))
    elif action == "delete":
        _change_shot(plan, body.model_copy(update=dict(delete_shot=key)))
    elif action == "merge":
        merge = MergeShots(first=key, second=proposal["second"], technique=shot["technique"], id=uuid4())
        _merge_shots(plan, body.model_copy(update=dict(merge_shots=merge)))
    elif action == "split":
        parts = [dict(shot, id=uuid4(), duration=d) for d in (proposal["seconds"], shot["duration"]-proposal["seconds"])]
        split = SplitShot(shot_id=key, parts=parts, kind="time", note=proposal["reason"])
        _split_shot(plan, body.model_copy(update=dict(split_shot=split)))
    elif action == "add":
        extra = PlanShot(id=uuid4(), item_ids=shot["item_ids"], technique=shot["technique"],
                         intent=proposal["reason"], picture=proposal["picture"], duration=proposal["seconds"])
        _change_shot(plan, body.model_copy(update=dict(add_shot=extra, shot_position=ids.index(key)+2)))
        additions = dict(plan.design_data.get("_structure_additions", {}))
        additions[str(extra.id)] = extra.model_dump(mode="json")
        plan.design_data = dict(plan.design_data, _structure_additions=additions)



async def _choose_corrections(db, chapter, plan, body):
    """先以同一初态核实整批。按镜合并不同字段后再写入，避免后一项还原前一项。"""
    from app.services.chapters.plan_direction import checked_draft, correction_key, owned_direction_task
    choice = body.corrections
    groups = {}
    edits = {}
    records = dict(plan.design_data.get("_adopted_drafts", {}))
    choices = dict(plan.design_data.get("_correction_choices", {}))
    for key in choice.task_ids:
        task = await owned_direction_task(db, chapter, plan, key)
        meta = task.input_snapshot['task_public_metadata']
        if not meta.get('correction') or key in records:
            raise HTTPException(409, "请核对尚未采用的局部修正")
        shot, = await checked_draft(db, chapter, plan, key, batch=True)
        location = (shot['id'], meta['inspection'])
        package = frozenset((part['shot_id'], part['focus']) for part in meta.get('package', []))
        if package:
            groups.setdefault((meta['correction'], package), set()).add(location)
        changes = edits.setdefault(shot['id'], {})
        field = 'sound' if location[1] == 'sound' else 'picture'
        if field in changes:
            raise HTTPException(409, "同一位置请选择一份候选")
        changes[field] = shot[field]
        if choice.action == 'adopt':
            records[key] = dict(batch=True, revision=plan.revision, ids=[shot['id']])
        choices[key] = dict(key=correction_key(task), action=choice.action, reason=choice.reason)
    if any(package != locations for (_, package), locations in groups.items()):
        raise HTTPException(409, "请共同核对配套修改")
    for row in plan.shots if choice.action == 'adopt' else ():
        if changes := edits.get(row['id']):
            shot = PlanShot.model_validate({**row, **changes})
            _change_shot(plan, body.model_copy(update=dict(corrections=None, edit_shot=shot)))
    plan.design_data = dict(plan.design_data, _adopted_drafts=records,
                            _correction_choices=choices,
                            _last_corrections=dict(revision=plan.revision, choice=choice.model_dump()))


async def _adopt_draft(db, chapter, plan, body):
    """一次采用不覆盖人工镜头。按原回执次序保存去向，重复提交不再分配编号。"""
    from app.services.chapters.plan_direction import checked_draft
    rows = await checked_draft(db, chapter, plan, body.adopt_draft)
    numbers = {item["id"]: item.get("attributes", {}).get("shot_number")
               for scene in plan.structured_script["scenes"] for item in scene["items"]}
    ids = []
    for row in rows:
        if not row:
            ids.append(None)
            continue
        if 'id' in row:
            shot = PlanShot.model_validate(row)
            _change_shot(plan, body.model_copy(update=dict(adopt_draft=None, edit_shot=shot)))
            ids.append(str(shot.id))
            continue
        number = next((numbers[key] for key in row["item_ids"] if numbers[key]), None)
        shot = PlanShot(id=uuid4(), original_number=number, **row)
        _change_shot(plan, body.model_copy(update=dict(adopt_draft=None, add_shot=shot)))
        ids.append(str(shot.id))
    records = plan.design_data.get("_adopted_drafts", {})
    record = dict(revision=plan.revision, ids=ids)
    plan.design_data = dict(plan.design_data, _adopted_drafts={**records, body.adopt_draft: record})


def _split_shot(plan, body):
    """原镜退役与两个新镜写入共用一次方案修订和事务。"""
    split = body.split_shot
    key = str(split.shot_id)
    index = next((i for i, row in enumerate(plan.shots) if row["id"] == key), None)
    if index is None:
        raise HTTPException(409, "镜头已不存在")
    original = plan.shots[index]
    check_split(PlanShot.model_validate(original), split.parts)
    choices = (plan.design_data or {}).get("_shot_designs", {}).get(key, {})
    if set(split.second_designs) - choices.keys():
        raise HTTPException(422, "请选择原镜已落实的设计")
    _change_shot(plan, body.model_copy(update=dict(split_shot=None, delete_shot=split.shot_id)))
    for i, part in enumerate(split.parts):
        _change_shot(plan, body.model_copy(update=dict(split_shot=None, add_shot=part, shot_position=index+i+1)))
    migrate_production(plan, [original], split.parts)
    children = [str(part.id) for part in split.parts]
    designs = dict(plan.design_data.get("_shot_designs", {}))
    unassigned = {}
    for source, choice in choices.items():
        second = source in split.second_designs
        start = choice.get("cue_start")
        if choice["part"] == "cues" and choice["status"] == "here" and not second and (
                start is None or round(start - split.parts[0].duration, 9) == 0):
            unassigned[source] = choice["note"]
            continue
        if start is not None:
            second = start >= split.parts[0].duration
            if second:
                choice = dict(choice, cue_start=start - split.parts[0].duration)
        child = children[int(second)]
        designs.setdefault(child, {})[source] = choice
    record = dict(original=original, children=children, kind=split.kind, note=split.note,
                  unassigned_cues=unassigned)
    plan.design_data = dict(plan.design_data, _shot_designs=designs,
                            _shot_splits=[*plan.design_data.get("_shot_splits", []), record])


async def _select_video(db, plan, choice):
    """仅新选时核验规划能力。已固定的场次不因接入条件改变而重新选模。"""
    if choice is None:
        default = await default_video_option(db, planning=True)
        model_id = default.id if default else None
    else:
        model_id = choice.model_id
        if model_id:
            option = await get_video_planning_option(db, model_id, selecting=True)
            if option.unavailable_reason == "model_not_found":
                raise HTTPException(422, "目标模型已删除，请换模或仅做设计")
            if option.unavailable_reason == "provider_disabled":
                raise HTTPException(422, "提供方已停用，请换模或仅做设计")
            if option.category != "video":
                raise HTTPException(422, "所选模型不是视频模型，请换模或仅做设计")
            if not option.capability:
                raise HTTPException(422, "缺少视频时长配置，请换模或仅做设计")
    data = plan.design_data or {}
    if choice and choice.scene_id:
        models = {**data.get("_video_models", {}), choice.scene_id: model_id}
    else:
        models = {scene["id"]: model_id for scene in plan.structured_script["scenes"]}
    plan.design_data = dict(data, _video_models=models)


async def save(db: TenantAsyncSession, chapter: Chapter, plan_id: str, body: PlanSave) -> ShootingPlan:
    """调用方先锁章。重放只返回当前值，改名不会切换到后来的剧本。"""
    shot_actions = (body.write_prompt, body.plan_alternative, body.choose_alternative, body.corrections, body.plan_still, body.plan_video, body.adopt_structure, body.adopt_draft, body.merge_shots, body.split_shot, body.apply_design, body.add_shot, body.edit_shot, body.move_shot, body.delete_shot)
    if (body.shot_position and not (body.add_shot or body.move_shot)) or (body.move_shot and not body.shot_position):
        raise HTTPException(422, "请为插入或移动指定呈现镜号")
    actions = (*shot_actions, body.actor_photo, body.look_photo, body.local_cast, body.plan_cast, body.object_review, body.direction, body.add_object, body.scene_character, body.arrangement, body.object_design, body.object_decision, body.shared_look)
    if body.project_defaults and (body.revision or any(actions)):
        raise HTTPException(422, "请在新建方案时单独核对项目默认选角")
    if sum(bool(value) for value in actions) > 1:
        raise HTTPException(422, "请分别保存镜头、导演决定、制作对象、参与安排、用途与制作取舍")
    choice = body.video_selection
    if choice and bool(choice.scene_id) != bool(body.revision):
        raise HTTPException(422, "创建方案时统一选模，已有方案请指定场次")
    if body.expected_project_requirements is not None:
        if not body.revision or body.requirements is None:
            raise HTTPException(422, "核对项目要求需提交已有方案的修订与完整要求")
        await _check_project(db, chapter, body.expected_project_requirements)
    reveal_target = None
    direction = body.direction.model_dump() if body.direction else None
    plan = await db.get(ShootingPlan, (chapter.id, plan_id), with_for_update=True)
    # 新方案以完整首存内容核对重放，窗口凭据不属于业务内容。历史方案沿用原校验。
    digest = None
    if not body.revision or body.look_photo:
        digest = fingerprint(body.model_dump(mode="json", exclude={"edit_token"}))
    if any(shot_actions) and (not plan or not body.revision):
        raise HTTPException(422, "请先保存方案再添加镜头")
    if (body.actor_photo or body.look_photo) and (not plan or not body.revision):
        raise HTTPException(422, "请先保存拍摄方案")
    if (body.scene_character or body.local_cast or body.plan_cast) and (not plan or not body.revision):
        raise HTTPException(422, "请先保存方案再选用制作角色")
    if body.object_review and not plan:
        raise HTTPException(422, "请先创建方案并补查")
    previous = plan.direction if plan else None
    designs = update_designs((plan.object_designs or []) if plan else [], body.object_design, body.object_decision)
    if body.direction_task_id and (not plan or not direction):
        raise HTTPException(422, "采用候选须指定已有方案和导演决定")
    looks = {row["id"]: row for row in plan.shared_looks or []} if plan else {}
    if body.shared_look:
        look = body.shared_look.model_dump(mode="json")
        if looks.get(look["id"], look)["object_id"] != look["object_id"]:
            raise HTTPException(422, "不能改变形象所属的制作对象")
        looks[look["id"]] = {**looks.get(look["id"], {}), **look}
    shared = list(looks.values())
    arrangements = None
    if plan:
        if body.revision:
            require_editor(db, plan, body.edit_token)
        if body.scene_character:
            arrangements = await select_character(db, chapter.project_id, plan, body.scene_character)
        if body.arrangement:
            arrangements = arranged(AdoptedScript.model_validate(plan.structured_script), plan.arrangements, body.arrangement)
        if body.basis_version != plan.basis_version:
            raise HTTPException(409, "方案依据不一致")
        _validate_order(plan, body.shooting_order)
        if body.add_object:
            for row in plan.manual_objects or []:
                if row["id"] == str(body.add_object.id):
                    if row != body.add_object.model_dump(mode="json"):
                        raise HTTPException(409, "制作对象编号已占用")
                    return plan
        models = (plan.design_data or {}).get("_video_models", {})
        if choice and choice.scene_id:
            _validate_order(plan, [choice.scene_id])
        same_choice = not choice or (models.get(choice.scene_id) == choice.model_id if choice.scene_id
                                     else all(value == choice.model_id for value in models.values()))
        if not body.revision:
            original = (plan.design_data or {}).get("_initial_request")
            if original and digest != original:
                raise HTTPException(409, "首次保存的内容已变化，请重新打开核对")
            if original or (same_choice and not any(actions) and plan.initial_name == body.name):
                return plan
        same_order = body.shooting_order is None or body.shooting_order == plan.shooting_order
        same_requirements = body.requirements is None or body.requirements.model_dump() == plan.requirements
        same_direction = direction is None or direction == plan.direction
        same_content = same_choice and body.name == plan.name and same_order and same_direction and same_requirements
        same_arrangements = arrangements is None or arrangements == plan.arrangements
        same_design = designs == (plan.object_designs or []) and shared == (plan.shared_looks or [])
        if any((*shot_actions, body.scene_character, body.actor_photo, body.look_photo, body.local_cast, body.plan_cast)) and not same_content:
            raise HTTPException(409, "请先保存方案变化")
        if body.adopt_draft and (record := (plan.design_data or {}).get("_adopted_drafts", {}).get(body.adopt_draft)):
            if not record.get("batch") and record["revision"] == body.revision == plan.revision - 1:
                return plan
            raise HTTPException(409, "这份草案已采用，请核对正式镜头")
        # 拆合会撤下原镜。仅紧邻修订、同一决定可核实原操作，不再查找或重建原镜。
        structure = None
        # 场次采用先核实编辑权，只查回紧邻修订的现值，不重新登记图片。
        replay = (body.look_photo is not None and body.revision + 1 == plan.revision
                  and digest == (plan.design_data or {}).get("_last_look_photo"))
        if body.split_shot or body.merge_shots or body.adopt_structure:
            structure = fingerprint(body.model_dump(mode="json", exclude={"edit_token"}))
            replay = body.revision + 1 == plan.revision and structure == (plan.design_data or {}).get("_last_structure")
        if body.write_prompt and body.revision + 1 == plan.revision:
            replay = (plan.design_data or {}).get("_last_prompt") == dict(
                revision=body.revision, prompt=body.write_prompt.model_dump(mode="json"))
        if body.plan_still and body.revision + 1 == plan.revision:
            # 拆合历史保留旧位置，不能作为现行镜头选图成功的凭据。
            still = body.plan_still.model_dump(mode="json")
            replay = (any(shot["id"] == still["shot_id"] for shot in plan.shots)
                      and still in (plan.design_data or {}).get("_still_positions", []))
        if body.corrections and body.revision + 1 == plan.revision:
            replay = (plan.design_data or {}).get("_last_corrections") == dict(
                revision=body.revision, choice=body.corrections.model_dump())
        if body.choose_alternative and body.revision + 1 == plan.revision:
            replay = (plan.design_data or {}).get("_last_alternative_choice") == dict(
                revision=body.revision, choice=body.choose_alternative.model_dump(mode="json"))
        if body.plan_alternative and body.revision + 1 == plan.revision:
            replay = dict(body.plan_alternative.model_dump(mode="json"), selected=False) in (
                plan.design_data or {}).get("_alternatives", [])
        if body.plan_video and body.revision + 1 == plan.revision:
            positions = (plan.design_data or {}).get("_video_positions", [])
            shot_id = str(body.plan_video[0].shot_id)
            previous_positions = [row for row in positions if row["shot_id"] == shot_id]
            replay = (any(shot["id"] == shot_id for shot in plan.shots)
                      and previous_positions == [row.model_dump(mode="json") for row in body.plan_video])
        if body.add_shot and body.revision + 1 == plan.revision:
            position = body.shot_position or len(plan.shots)
            if position and position <= len(plan.shots) and plan.shots[position - 1] == body.add_shot.model_dump(mode="json"):
                return plan
        unchanged = not any((*shot_actions, body.actor_photo, body.look_photo, body.local_cast, body.plan_cast, body.object_review, body.add_object)) and same_design and same_content and same_arrangements
        if replay or (unchanged and body.revision + 1 == plan.revision):
            return plan
        if plan.revision != body.revision:
            raise HTTPException(409, "方案已更新，请重新打开核对")
        before = {(shot["id"], pid, span_id): _image_binding(ref) for shot, pid, span_id, ref in player_images(plan.shots)}
        if body.look_photo:
            from app.services.chapters.plan_look_photos import choose_look_photo
            await choose_look_photo(db, chapter, plan, body.look_photo)
            plan.design_data = dict(plan.design_data or {}, _last_look_photo=digest)
            require_editor(db, plan, body.edit_token)
        elif body.local_cast:
            from app.services.chapters.local_cast import save_local_cast
            await save_local_cast(db, chapter.project_id, plan, body.local_cast)
            require_editor(db, plan, body.edit_token)
        elif body.plan_cast:
            await cast_actor(db, chapter.project_id, plan, body.plan_cast)
            require_editor(db, plan, body.edit_token)
        elif body.actor_photo:
            from app.services.chapters.plan_actor_photos import choose_photo
            await choose_photo(db, chapter, plan, body.actor_photo)
            require_editor(db, plan, body.edit_token)
        elif body.apply_design:
            for index, row in enumerate(plan.shots):
                if (row["id"] == str(body.apply_design.shot_id) and body.apply_design.technique
                        and body.apply_design.technique != row["technique"]):
                    _protect_original(plan, body, plan.shots, row, index)
            apply_design(plan, detail(plan), body.apply_design)
        elif body.write_prompt:
            await _write_prompt(db, chapter, plan, body.write_prompt)
        elif body.plan_still:
            from app.services.chapters.plan_still import save_still
            await save_still(db, chapter, plan, body.plan_still)
        elif body.choose_alternative:
            from app.services.chapters.plan_video import choose_alternative
            choose_alternative(plan, body.choose_alternative)
        elif body.plan_alternative:
            from app.services.chapters.plan_video import save_video
            await save_video(db, plan, body.plan_alternative.positions, body.plan_alternative.source_ids)
        elif body.plan_video:
            from app.services.chapters.plan_video import save_video
            await save_video(db, plan, body.plan_video)
        elif body.adopt_structure:
            await _adopt_structure(db, chapter, plan, body)
        elif body.merge_shots:
            _merge_shots(plan, body)
        elif body.corrections:
            await _choose_corrections(db, chapter, plan, body)
        elif body.adopt_draft:
            await _adopt_draft(db, chapter, plan, body)
        elif body.split_shot:
            _split_shot(plan, body)
        elif any(shot_actions):
            _change_shot(plan, body)
        if structure:
            plan.design_data = dict(plan.design_data or {}, _last_structure=structure)
        if any(shot_actions):
            await check_shot_images(db, chapter, plan, before)
        if body.object_review:
            if not same_content:
                raise HTTPException(409, "请单独保存补查取舍")
            from app.services.chapters.plan_object_review import apply_review
            await apply_review(db, chapter, plan, body.object_review)
        if body.direction_task_id:
            from app.services.chapters.plan_direction import check_choice
            if not same_order or not same_requirements:
                raise HTTPException(409, "请先保存方案变化")
            reveal_target = await check_choice(db, chapter, plan, body.direction_task_id, direction, body.exclude_story_change)
        if plan.first_delivery and plan.name != body.name:
            from app.services.generation_canvas.store import CanvasStore
            store = CanvasStore(db, chapter.project_id)
            canvas = await store.get(plan.first_delivery["canvas_id"], lock=True)
            fixed = canvas.document.get("fixed_source") or {}
            if fixed.get("chapter_id") != chapter.id or fixed.get("shooting_plan_id") != plan.id:
                raise HTTPException(409, "请核对方案与画布对应")
            await store.rename(canvas.id, body.name, canvas.revision)
        else:
            plan.name = body.name
            plan.revision += 1
    else:
        current = ChapterRead.model_validate(chapter)
        if body.revision or current.basis_version != body.basis_version:
            raise HTTPException(409, "正式章节已更新，请先核对差异")
        script = current.structured_script
        if not script or not script.identity_basis or script.identity_basis.status != "confirmed":
            raise HTTPException(409, "请先采用正式剧本并确认身份")
        if body.project_defaults:
            arrangements = await default_adoption.adopt(db, chapter, body)
        if body.arrangement:
            arrangements = arranged(script, None, body.arrangement)
        plan = ShootingPlan(id=plan_id, editor=new_editor(db, body.edit_token), chapter_id=chapter.id, name=body.name, initial_name=body.name,
                            basis_version=body.basis_version, revision=1, structured_script=script.model_dump(mode="json"))
        _validate_order(plan, body.shooting_order)
    if arrangements is not None:
        plan.arrangements = arrangements
    if body.shared_look or body.object_design or body.object_decision or body.arrangement:
        objects = enumerate_objects(AdoptedScript.model_validate(plan.structured_script),
                                    plan.manual_objects, plan.arrangements)
        if body.object_decision and len(body.object_decision.object_ids) > 1:
            check_batch(objects, plan.object_designs or [], body.object_decision)
        validate_designs(objects, designs)
        validate_looks(objects, shared, designs)
        if body.object_design and body.object_design.reference_file_id:
            await require_plan_image(db, chapter, body.object_design.reference_file_id)
        if body.shared_look:
            plan.shared_looks = shared
        if body.object_design or body.object_decision:
            plan.object_designs = designs
    if body.add_object:
        if not any(s["id"] == body.add_object.scene_id for s in plan.structured_script["scenes"]):
            raise HTTPException(422, "制作对象须属于本方案场次")
        plan.manual_objects = [*(plan.manual_objects or []), body.add_object.model_dump(mode="json")]
    if direction is not None or (body.requirements and body.requirements.timings):
        # 场次和条目共用正式剧本的唯一编号空间，调整拍摄范围时保留已有决定。
        targets = {row["id"] for scene in plan.structured_script["scenes"] for row in [scene, *scene["items"]]}
        if body.requirements and not (targets | {""}).issuperset(body.requirements.timings):
            raise HTTPException(422, "时长要求须属于本方案的场次或剧情条目")
        if direction:
            _validate_continuity(plan, direction, body.shooting_order if body.shooting_order is not None else plan.shooting_order)
            _validate_cues(plan, direction, body.shooting_order if body.shooting_order is not None else plan.shooting_order)
            _validate_blocking(plan, direction, body.shooting_order if body.shooting_order is not None else plan.shooting_order)
            if performance := direction.get("performance"):
                order = body.shooting_order if body.shooting_order is not None else plan.shooting_order
                allowed = performance_targets(plan.structured_script, order)
                for key, text in performance.items():
                    if key not in allowed and (plan.direction or {}).get("performance", {}).get(key) != text:
                        raise HTTPException(422, "请选择拍摄范围内实际参与表演的人物")
            for key, row in direction.get("editing", {}).items():
                if row != (plan.direction or {}).get("editing", {}).get(key):
                    if key not in (body.shooting_order if body.shooting_order is not None else plan.shooting_order):
                        raise HTTPException(422, "请选择拍摄范围内的剪辑场次")
            if not set(direction.get("sound", {})).issubset(
                    item["id"] for scene in plan.structured_script["scenes"] for item in scene["items"]):
                raise HTTPException(422, "声音决定须属于本方案的剧本条目")
            ratio = (body.requirements.video_ratio if body.requirements else
                     (plan.requirements or {}).get("video_ratio", "")).strip()
            for key, row in direction.get("camera", {}).items():
                if row != (plan.direction or {}).get("camera", {}).get(key):
                    if key not in (body.shooting_order if body.shooting_order is not None else plan.shooting_order):
                        raise HTTPException(422, "请选择拍摄范围内的摄影场次")
                    if row["video_ratio"] != ratio:
                        raise HTTPException(422, "摄影决定须按当前方案画幅核对")
            art = direction.get("art", {})
            if not set(art).issubset(scene["id"] for scene in plan.structured_script["scenes"]):
                raise HTTPException(422, "美术决定须属于本方案场次")
            for key, row in art.items():
                if row["place_id"] and row != (plan.direction or {}).get("art", {}).get(key):
                    await project_place(db, chapter.project_id, row["place_id"])
            await _validate_spaces(db, chapter, plan, direction,
                                   body.shooting_order if body.shooting_order is not None else plan.shooting_order)
            shared = [key for group in direction.get("shared", []) for key in group["targets"]]
            if len(shared) != len(set(shared)) or not targets.issuperset(shared):
                raise HTTPException(422, "共同设计的位置须属于本方案且不能重复")
            if not targets.issuperset(direction["decisions"]):
                raise HTTPException(422, "局部决定须属于本方案的场次或剧情条目")
            if set(direction.get("reasons", {})) - (set(shared) & direction["decisions"].keys()):
                raise HTTPException(422, "仅共同设计的局部例外可以填写原因")
    if direction is not None:
        plan.design_data = adopted_basis(plan, previous, direction, body.requirements, reveal_target=reveal_target)
    if not body.revision or choice:
        await _select_video(db, plan, choice)
    if not body.revision:
        plan.design_data = dict(plan.design_data or {}, _initial_request=digest)
        db.add(plan)
    if body.requirements is not None:
        plan.requirements = body.requirements.model_dump()
    if body.shooting_order is not None:
        plan.selected_scenes = body.shooting_order
    await db.flush()
    if body.revision:
        from app.services.chapters.plan_wait import refresh_waits
        await refresh_waits(db, chapter.project_id, plan)
    return plan


def preview_production_objects(chapter, basis_version):
    """仅预览与当前正式稿一致的制作对象。"""
    current = ChapterRead.model_validate(chapter)
    if current.basis_version != basis_version:
        raise HTTPException(409, "正式章节已更新，请先核对差异")
    return enumerate_objects(current.structured_script) if current.structured_script else []


def detail(plan: ShootingPlan) -> PlanRead:
    """按方案持有的剧本恢复直接列入和手动添加的制作对象。"""
    result = PlanRead.model_validate(plan)
    result.plan_cast = {key: PlanActor.model_validate(value) for key, value in
                        (plan.design_data or {}).get("_plan_cast", {}).items()}
    from app.schemas.studio.shooting_plans import ShotWithdrawal
    result.withdrawals = [ShotWithdrawal.model_validate(record) for record in (plan.delivery_snapshot or {}).get("withdrawals", [])]
    result.kept_designs = (plan.delivery_snapshot or {}).get("kept_designs", {})
    result.applied_designs = (plan.delivery_snapshot or {}).get("applied_designs", {})
    result.additions = [FirstDeliveryReceipt.model_validate(record)
                        for record in (plan.delivery_snapshot or {}).get("additions", [])]
    result.adopted_drafts = {key: row["ids"] for key, row in (plan.design_data or {}).get("_adopted_drafts", {}).items()}
    current = {shot["id"] for shot in plan.shots}
    result.position_prompts = [PositionPromptRead.model_validate(row) for row in
                               (plan.design_data or {}).get("_position_prompts", []) if row["shot_id"] in current]
    result.still_positions = [StillPosition.model_validate(row) for row in
                              (plan.design_data or {}).get("_still_positions", []) if row["shot_id"] in current]
    result.alternatives = [VideoAlternativeRead.model_validate(row) for row in
                           (plan.design_data or {}).get("_alternatives", []) if row["positions"][0]["shot_id"] in current]
    result.video_positions = [VideoPosition.model_validate(row) for row in
                              (plan.design_data or {}).get("_video_positions", []) if row["shot_id"] in current]
    result.video_models = (plan.design_data or {}).get("_video_models", {})
    result.sync_reviews = (plan.design_data or {}).get("_sync_reviews", [])
    result.production_objects = enumerate_objects(result.structured_script, plan.manual_objects, plan.arrangements)
    result.design_reviews = design_reviews(plan, result.production_objects)
    # 选用记录只供方案详情核对，不混入专业设计的外发材料。
    for obj in result.production_objects:
        for use in obj.uses:
            entry = (plan.arrangements or {}).get(use.participant_id, {})
            use.character_id = entry.get("character_id")
            use.character_name = entry.get("character_name")
            use.from_project_default = entry.get("from_project_default", False)
    result.shot_merges = [ShotMergeRecord.model_validate(row) for row in (plan.design_data or {}).get("_shot_merges", [])]
    result.shot_splits = [ShotSplitRecord.model_validate(row) for row in (plan.design_data or {}).get("_shot_splits", [])]
    retired = {str(row.original.id) for row in result.shot_splits}
    retired.update(str(stage.id) for row in result.shot_merges for stage in row.originals)
    if retired:
        saved = plan.design_data or {}
        history = {name: [row for row in saved.get("_" + name, []) if row["shot_id"] in retired]
                   for name in ("still_positions", "video_positions", "position_prompts")}
        history["alternatives"] = [row for row in saved.get("_alternatives", [])
                                   if row["positions"][0]["shot_id"] in retired]
        if any(history.values()):
            result.production_history = ProductionHistory.model_validate(history)
    result.shot_timing = shot_timing(result)
    result.shot_designs = shot_designs(result, (plan.design_data or {}).get("_shot_designs", {}))
    result.shot_issues = shot_issues(result)
    if plan.delivery_snapshot and (revision := plan.delivery_snapshot.get("renamed_canvas_revision")):
        # 与首次正式稿逐项核对，避免改名掩盖一并保存的设计变化。
        ignored = {"name", "revision", "first_delivery"}
        saved = PlanRead.model_validate(plan.delivery_snapshot["plan"])
        if result.model_dump(exclude=ignored) == saved.model_dump(exclude=ignored):
            result.renamed_canvas_revision = revision
    return result


async def _write_prompt(db, chapter, plan, prompt):
    """保存正文与服务端依据，使用方案修订控制重放。"""
    basis = await prompt_basis(db, chapter, plan, prompt)
    value = prompt.model_dump(mode="json")
    key = ("shot_id", "approach_id", "position_id", "purpose")
    saved = plan.design_data or {}
    rows = [row for row in saved.get("_position_prompts", []) if any(row[k] != value[k] for k in key)]
    rows.append(dict(value, basis=basis))
    plan.design_data = dict(saved, _position_prompts=rows, _last_prompt=dict(revision=plan.revision, prompt=value))


async def prompt_basis(db, chapter, plan, prompt):
    """手写和智能编写校验同一制作位置与有序素材。"""
    view = detail(plan)
    positions = [*view.still_positions, *view.video_positions,
                 *(row for alt in view.alternatives for row in alt.positions)]
    matches = [row for row in positions if row.shot_id == prompt.shot_id and row.approach_id == prompt.approach_id
               and row.position.position_id == prompt.position_id and row.position.purpose == prompt.purpose]
    if len(matches) != 1:
        raise HTTPException(422, "请核对本镜拍法、位置和制作用途")
    value = prompt.model_dump(mode="json")
    shot = next(row for row in plan.shots if row["id"] == value["shot_id"])
    await _check_prompt_images(db, chapter, shot, matches[0], value.get("references", []))
    basis = dict(position=matches[0].model_dump(mode="json"), shot=shot,
                 designs=[item.model_dump(mode="json") for item in view.shot_designs.get(shot["id"], [])])
    return basis


async def _check_prompt_images(db, chapter, shot, position, references):
    """显示编号和镜头默认顺序不参与匹配。片段图片只可用于相交的视频范围。"""
    interval = (position.start_seconds, position.end_seconds) if isinstance(position, VideoPosition) else None
    choices = {}
    for _, participant, span_id, image in player_images([shot], interval=interval):
        key = (participant, span_id)
        choices[key] = {k: v for k, v in image.items() if k != "input_order"}
    for index, ref in enumerate(references, 1):
        key = (ref["participant_id"], ref.get("span_id"))
        expected = choices.pop(key, None)
        if expected != {k: v for k, v in ref.items() if k not in ("participant_id", "span_id")}:
            raise HTTPException(422, f"正文素材第{index}项重复或与本位置的成员、原件及用途不符")
        await require_plan_image(db, chapter, ref["file_id"])
