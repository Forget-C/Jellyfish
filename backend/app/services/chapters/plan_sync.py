"""交付前整套换稿。只按留存的稳定引用对应，预览和提交共用同一份计算。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.models.studio_projects import ShootingPlan
from app.models.task import Task
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.projects import ChapterRead
from app.schemas.studio.shooting_plans import PlanSync, PlanSyncResult
from app.services.chapters.plan_editor import require_editor
from app.services.chapters.direction_agent import DirectionScope, LABELS
from app.services.chapters.plan_direction import matching_inputs
from app.services.task_service import WAITING_PLAN_STORYBOARD, usage_projection
from app.services.task_visibility import TARGET_COLUMNS, TaskRead, task_reads
from app.services.chapters.production_objects import enumerate_objects, validate_designs, validate_looks


def _positions(script):
    """身份、角色和作用位置也属于依据。同文换人不能沿用原参与决定。"""
    identities = {row["owner"]: row for row in script.identity_basis.assignments}
    objects = {row.id: row for row in script.objects}
    positions = {}
    labels = {}
    for n, scene in enumerate(script.scenes, 1):
        label = labels[scene.id] = f"第 {n} 场"
        members = {}
        for person in scene.participants:
            labels[person.id] = f"{label} · {person.name}"
            members[person.id] = positions[person.id] = (
                scene.id, person, identities.get(person.identity_id), objects.get(person.object_id))
        positions[scene.id] = (scene, members)
        for i, item in enumerate(scene.items, 1):
            speakers = [members[key][1].name + "（" + key + "）" for key, detail in item.participation.items()
                        if "speaker" in detail.roles]
            voice = "对白 · " + "、".join(speakers) + " " if item.kind == "dialogue" else ""
            labels[item.id] = f"{label} · {i} {voice}{item.text}"
            positions[item.id] = (scene.id, item, [members[key] for key in item.participant_ids])
    return positions, labels


def _continuity(script):
    """按实际事件和交接覆盖定位后场，拍摄顺序不参与剧情承接。"""
    result = {}
    proof = script.conversion
    if proof:
        for edge in proof.continuity:
            result.setdefault(edge.target, []).append(edge)
        for edit in script.recipient_edits:
            for key in [*proof.events[edit.event_index].targets, *edit.pending]:
                result.setdefault(key, []).append(edit)
        for row in [*proof.events, *proof.fact_waits]:
            for key in row.targets:
                result.setdefault(key, []).append(row)
        for row in proof.pending_participants:
            result.setdefault(row.target, []).append(row)
    return result


def _describe(value):
    if isinstance(value, dict):
        return " · ".join(f"{key}={_describe(row)}" for key, row in value.items()
                          if row is not None and row != "" and row != [])
    if isinstance(value, list):
        return " / ".join(map(_describe, value))
    return str(value)


class _Mapping:
    """稳定位置决定是否能沿用。失去依据的决定保存原位置与内容，退出正式设计。"""
    def __init__(self, before, after, report):
        old, self.old_labels = _positions(before)
        new, self.labels = _positions(after)
        self.report = report
        self.safe = {key for key, row in old.items() if new.get(key) == row}
        first, last = _continuity(before), _continuity(after)
        # 同一后场可有多个前提。按各自来源判断人工例外，不因另一前提变化全部撤下。
        changed = {key for key in first.keys() | last.keys() if first.get(key) != last.get(key)}
        self.direct = self.safe - changed
        self.edges = [edge.model_dump() for edge in after.conversion.continuity] if after.conversion else []
        self.originals = {item.id: item.piece.original for scene in after.scenes for item in scene.items if item.piece}
        for key in sorted(first.keys() | last.keys()):
            if key in changed or any(
                    getattr(edge, "source", key) not in self.direct for edge in last.get(key, [])):
                self.safe.discard(key)
                report.review.append("后场状态 · " + self.old_labels.get(key, self.labels.get(key, key)))
        for scene in after.scenes:
            if any(item.id not in self.safe for item in scene.items):
                self.safe.discard(scene.id)
        self.scenes = {scene.id for scene in after.scenes}
        headers = {scene.id: scene.model_dump(exclude={"participants", "items"}) for scene in before.scenes}
        self.art = {scene.id for scene in after.scenes
                    if scene.model_dump(exclude={"participants", "items"}) == headers.get(scene.id)}

    def keep_note(self, note, looks):
        """关联前后项、拆项出处及形象须同时仍在，不能只看后场编号。"""
        edge = note["edge"]
        source, target = edge["source"], edge["target"]
        original = dict(edge, source=self.originals.get(source, source), target=self.originals.get(target, target))
        valid = (source in self.direct and target in self.direct and original in self.edges
                 and (not note.get("look_id") or note["look_id"] in looks))
        return self.keep(target, "后场状态 · " + edge["subject"], note, valid)

    def keep(self, key, kind, value, reliable):
        """明细按旧位置及新去向成对显示，不能对应的位置单列。"""
        destination = self.labels.get(key)
        group = self.report.retained if reliable else self.report.review if destination else self.report.unavailable
        detail = " · " + _describe(value) if value else ""
        group.append(f"{kind} · {self.old_labels[key]} → {destination or '位置已移除'}{detail}")
        return reliable


def _direction(plan, mapping, looks):
    direction = plan.direction
    if not direction:
        return {}
    result = {"statement": direction["statement"], "decisions": {}}
    for row in direction.get("carry", []):
        if mapping.keep(row["target"], "承接说明", row, {row["source"], row["target"]} <= mapping.safe):
            result.setdefault("carry", []).append(row)
    for note in direction.get("continuity", []):
        if mapping.keep_note(note, looks):
            result.setdefault("continuity", []).append(note)
    if direction["statement"]:
        mapping.report.retained.append("导演阐述 · " + direction["statement"])
    for category, title in (("spaces", "拍摄空间"), ("shared", "共同设计")):
        for group in direction.get(category, []):
            valid = mapping.art if category == "spaces" else mapping.safe
            content = {k: v for k, v in group.items() if k != "targets"}
            targets = [k for k in group["targets"] if mapping.keep(k, title, content, k in valid)]
            if category == "shared" and len(targets) == 1:
                result["decisions"][targets[0]] = group["text"]
            elif targets:
                result.setdefault(category, []).append(dict(group, targets=targets))
    # 整场相对场首计时，换稿后场内顺序改变也要重新确认。
    timed = {item["id"] for scene in plan.structured_script["scenes"] if scene["id"] in mapping.safe
             for item in scene["items"]}
    for key, cue in direction.get("cues", {}).items():
        valid = key in timed
        if mapping.keep(key, "共用声画时机", cue, valid):
            result.setdefault("cues", {})[key] = cue
    shared = {key for row in result.get("shared", []) for key in row["targets"]}
    for part, title in (("art", "美术"), ("camera", "摄影"), ("sound", "声音"), ("blocking", "走位"),
                        ("editing", "剪辑"), ("performance", "表演"), ("decisions", "导演决定与揭示位置"),
                        ("reasons", "例外原因")):
        for key, value in direction.get(part, {}).items():
            valid = mapping.art if part == "art" else shared if part == "reasons" else mapping.safe
            if mapping.keep(key, title, value, key in valid):
                result.setdefault(part, {})[key] = value
    result["_basis"] = {part: {key: row for key, row in entries.items() if key in result.get(part, {})}
                        for part, entries in plan.design_data.get("_basis", {}).items()}
    return result


def _objects(plan, before, after, mapping):
    """先核对每次参与，再按新稿实际列入的对象检查形象、群体和道具关系。"""
    manual = [row for row in plan.manual_objects or []
              if mapping.keep(row.get("proposal_item", row["scene_id"]), "补查对象" if "proposal_item" in row else "手动对象",
                              row, row["scene_id"] in mapping.scenes and
                              ("proposal_item" not in row or row["proposal_item"] in mapping.safe))]
    arrangements = {}
    for person, row in (plan.arrangements or {}).items():
        uses = {key: value for key, value in row["uses"].items()
                if mapping.keep(key, "参与安排", dict(value, separate=row["separate"]),
                                person in mapping.safe and key in mapping.safe)}
        retained_role = row.get("character_id") and mapping.keep(
            person, "本场制作角色", row["character_name"], person in mapping.safe)
        if uses or retained_role:
            arrangements[person] = dict(row if retained_role else {"separate": row["separate"]}, uses=uses)
    old = {obj.id: obj for obj in enumerate_objects(before, plan.manual_objects, plan.arrangements)}
    objects = enumerate_objects(after, manual, arrangements)
    available = {(use.scene_id, obj.id) for obj in objects for use in obj.uses}
    retained = {obj.id for obj in objects if obj.id in old and obj.name == old[obj.id].name
                and obj.source_id == old[obj.id].source_id}
    for row in old.values():
        group = mapping.report.retained if row.id in retained else mapping.report.unavailable
        group.append("制作对象 · " + row.name)
    mapping.report.review.extend("新增对象 · " + obj.name for obj in objects if obj.id not in retained)
    looks = []
    for row in plan.shared_looks or []:
        keep = row["object_id"] in retained
        (mapping.report.retained if keep else mapping.report.unavailable).append(
            f"形象 · {row['name']} · {row['description']} · {row['object_id']}")
        if keep:
            looks.append(row)
    designs = []
    for row in plan.object_designs or []:
        scene = row["scene_id"]
        parent = row.get("choice", {}).get("part_of")
        refs = [row["object_id"], *row["members"], *([parent] if parent else [])]
        valid = all(key in retained and (scene, key) in available for key in refs)
        valid = valid and all((rel["item_id"] or scene) in mapping.safe for rel in row["relations"])
        if mapping.keep(scene, "对象用途与取舍", row, valid):
            designs.append(row)
    validate_designs(objects, designs)
    validate_looks(objects, looks, designs)
    return dict(manual_objects=manual, arrangements=arrangements, shared_looks=looks, object_designs=designs)


async def _task_impacts(db, project_id, proposed, mapping):
    """只向可查原任务的人展示输入影响。预览不保存、不转移授权。"""
    report = mapping.report
    rows = (await db.execute(select(*TARGET_COLUMNS, Task.title, Task.status, Task.stage, Task.result,
        Task.input_snapshot['agent_input'].label('scope'),
        Task.input_snapshot['task_public_metadata'].label('meta'),
        usage_projection().label('usage')).where(
            Task.project_id == project_id, Task.target_type == 'shooting_direction',
            Task.target_id == proposed.id, Task.target_removed.is_(False),
            Task.input_snapshot['task_public_metadata']['chapter_id'].as_string() == proposed.chapter_id
        ).order_by(Task.created_at.desc()))).all()
    reads = await task_reads(db, rows) if rows else {}
    shots = {row["id"]: f"第 {index} 镜" for index, row in enumerate(proposed.shots, 1)}
    for task in rows:
        active = task.status in ('queued', 'running')
        if active:
            report.active_tasks += 1
        if reads.get(task.id) != TaskRead.PRIVATE:
            continue
        scope = DirectionScope.model_validate(task.scope)
        result = task.result or {}
        matched = await matching_inputs(db, project_id, proposed, scope, result)
        statuses = {part['status'] for part in (result.get('parts') or {}).values()}
        state = {'queued': '已受理待执行', 'running': '执行中', 'failed': '失败，先核实回执',
                 'cancelled': '已取消'}.get(task.status, '已出结果')
        if statuses & {'failed', 'blocked'} and 'candidate' in statuses:
            state = '部分完成，缺项续办待授权'
        elif result.get('status') == 'blocked':
            state = '等待决定或追加授权'
        if task.status == 'queued' and task.stage == WAITING_PLAN_STORYBOARD:
            source = task.meta['wait_for_scene']
            state = f"等待{mapping.old_labels.get(source, source)}分镜，确认同步后授权失效"
        impacts = []
        for key, part in (scope.parts or {'single': scope}).items():
            outcome = '仍可核对' if key in matched else '输入变化或已有决定，仅可比较'
            position = mapping.labels.get(part.target, '位置已移除') if part.target else '整套'
            if task.meta.get('writing'):
                position = shots.get(part.target, '原镜已移除') + ' · 制作位置 ' + str(task.meta['writing'])
            if task.status == 'queued':
                outcome = '换稿后须重新授权' if key in matched else '输入变化，须重新选择'
            impacts.append(f"{LABELS.get(key, task.title)} · {position} · {outcome}")
        stages = (task.usage or {}).get('stages', {})
        count = sum(stage.get('requests', 0) for stage in stages.values())
        usage = f'已记文本请求 {count} 次' if stages else '用量待核实'
        basis = task.meta.get('basis_version', '')[:8] or '版本未记录'
        report.task_impacts.append(f"{task.title} · {task.id[:8]} · 原稿 {basis} · {state} · {usage}，费用未知。"
                                   + '；'.join(impacts))


def _production(plan, mapping, data):
    """沿用完整镜头上的制作安排，历史行只供原有拆合记录回看。"""
    saved = plan.design_data or {}
    shots = {row["id"]: row for row in plan.shots}
    kept = {row["id"] for row in data.get("_shots", [])}
    for name in ("_shot_splits", "_shot_merges"):
        if name in saved:
            data[name] = saved[name]
    for name, label in (("_still_positions", "图片与外部制作位置"), ("_video_positions", "视频制作位置"),
                        ("_alternatives", "备选拍法"), ("_position_prompts", "提示词正文与引用")):
        for row in saved.get(name, []):
            key = row["positions"][0]["shot_id"] if name == "_alternatives" else row["shot_id"]
            if key in shots:
                items = shots[key]["item_ids"]
                target = next((item for item in items if item not in mapping.safe), items[0])
                content = {k: v for k, v in row.items() if k != "basis"}
                if not mapping.keep(target, label, content, key in kept):
                    continue
            data.setdefault(name, []).append(row)


def map_script(plan, current: ChapterRead, report: PlanSyncResult):
    """同步与换稿另建共用稳定位置核对。仅返回正式内容，不改来源或转移任务。"""
    after = current.structured_script
    if not after or not after.identity_basis or after.identity_basis.status != "confirmed":
        raise HTTPException(409, "请先采用正式剧本并确认身份")
    before = AdoptedScript.model_validate(plan.structured_script)
    if before == after:
        raise HTTPException(409, "方案已使用当前正式剧本")
    mapping = _Mapping(before, after, report)
    order = [key for key in plan.shooting_order if mapping.keep(key, "拍摄范围", "", key in mapping.scenes)]
    objects = _objects(plan, before, after, mapping)
    data = _direction(plan, mapping, {look["id"] for look in objects["shared_looks"]})
    if photos := (plan.design_data or {}).get("_actor_photos"):
        data["_actor_photos"] = [row for row in photos if mapping.keep(
            row["item_id"], "本次档案照", row["purpose"],
            row["participant_id"] in mapping.safe and row["item_id"] in mapping.safe)]
    if photos := (plan.design_data or {}).get("_look_photos"):
        data["_look_photos"] = [row for row in photos if mapping.keep(
            row["item_id"], "本次定妆照", row["purpose"],
            row["participant_id"] in mapping.safe and row["item_id"] in mapping.safe)]
    retired = list((plan.design_data or {}).get("_retired_shots", []))
    if local := (plan.design_data or {}).get("_local_cast"):
        data["_local_cast"] = [row for row in local if mapping.keep(
            row["item_id"] or row["participant_id"], "局部选角", row,
            row["participant_id"] in mapping.safe and (not row["item_id"] or row["item_id"] in mapping.safe))]
    if cast := (plan.design_data or {}).get("_plan_cast"):
        data["_plan_cast"] = cast
    if models := (plan.design_data or {}).get("_video_models"):
        data["_video_models"] = {key: value for key, value in models.items()
                                 if mapping.keep(key, "目标模型", value or "仅做设计", key in mapping.scenes)}
    for shot in plan.shots:
        # 一镜可关联多处，任一处失去依据就留整镜供核对，避免冒充完整成果。
        keys = shot["item_ids"]
        missing = next((key for key in keys if key not in mapping.safe), None)
        choices = (plan.design_data or {}).get("_shot_designs", {}).get(shot["id"])
        review = dict(shot, choices=choices) if choices else shot
        if mapping.keep(missing or keys[0], "文字分镜", review, missing is None):
            if choices:
                data.setdefault("_shot_designs", {})[shot["id"]] = choices
            data.setdefault("_shots", []).append(shot)
        else:
            retired.append(shot["id"])
    _production(plan, mapping, data)
    if retired:
        data["_retired_shots"] = retired
    if plan.object_reviews:
        data["_object_reviews"] = [row for row in plan.object_reviews if row["item_id"] in mapping.safe]
    requirements = dict(plan.requirements or {})
    if "timings" in requirements:
        requirements["timings"] = {key: row for key, row in requirements["timings"].items()
                                   if not key or mapping.keep(key, "时长", row, key in mapping.safe)}
    return mapping, dict(selected_scenes=order, requirements=requirements if plan.requirements is not None else None,
                         design_data=data, structured_script=after.model_dump(mode="json"),
                         basis_version=current.basis_version, **objects)


async def sync(db, chapter, plan_id: str, body: PlanSync) -> PlanSyncResult:
    """调用方已锁章并验证读写权限。仅确认时一次写入整套正式内容。"""
    plan = await db.get(ShootingPlan, (chapter.id, plan_id), with_for_update=True)
    if not plan:
        raise HTTPException(404, "找不到该拍摄方案")
    require_editor(db, plan, body.edit_token)
    current = ChapterRead.model_validate(chapter)
    if current.basis_version != body.chapter_version:
        raise HTTPException(409, "正式章节已更新，请重新打开核对")
    if plan.revision != body.revision or plan.basis_version != body.basis_version:
        raise HTTPException(409, "方案已更新，请重新打开核对")
    report = PlanSyncResult()
    mapping, changes = map_script(plan, current, report)
    proposed = ShootingPlan(id=plan.id, chapter_id=chapter.id, name=plan.name, revision=plan.revision + 1, **changes)
    await _task_impacts(db, chapter.project_id, proposed, mapping)
    if body.confirm:
        reviews = (plan.design_data or {}).get("_sync_reviews", [])
        changes["design_data"]["_sync_reviews"] = [*reviews, *report.review, *report.unavailable]
        for field, value in changes.items():
            setattr(plan, field, value)
        plan.revision += 1
        await db.flush()
        from app.services.chapters.plan_wait import refresh_waits
        await refresh_waits(db, chapter.project_id, plan)
    return report
