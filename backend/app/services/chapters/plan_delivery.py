"""在同一章锁和事务内建立首交画布、整稿依据与正式对应。"""
from dataclasses import dataclass
from functools import wraps
from hashlib import sha256
import re
from typing import Callable
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from app.core.tenant_access import flush_request, request_initiator

from app.core.contracts.generation_canvas import InputBinding, OutputIdentity, ReferenceDesignField
from app.schemas.studio.shooting_plans import PlanRead, PlanShot
from app.schemas.studio.shooting_plans import DeliveryUndoReceipt, PromptFillReview, PromptFillTarget, PromptFillReceipt, PromptReplaceReceipt
from app.schemas.studio.shooting_plans import DynamicExpansion, DynamicUpdateReceipt, DesignUpdateReceipt, VideoConfigReview, VideoConfigReceipt
from app.models.studio_projects import PlanDeliveryReceipt, ShootingPlan
from app.schemas.studio.shooting_plans import AddedPlanShot, FirstDeliveryReceipt, FirstDeliveryRequest, OmittedShot
from app.schemas.generation_canvas import CanvasDocument, CanvasFixedSource, CanvasSave, CreativeBasisCard, DeliveredSharedDesign, DeliveredShotBasis, ShotDesignCard
from app.schemas.generation_canvas import ShotAlternative, validate_alternatives
from app.schemas.generation_canvas import CanvasProductionPosition, ImageModelCard, ShotProduction, VideoModelCard, VideoModelConfig
from app.schemas.generation_canvas import InitialContinuity, DeliveredSceneRange, GenerationCanvasEdge, ImageContentCard, ShotExternalSource
from app.schemas.generation_canvas import LastFrameCard, ModelCard, PromptInstruction, PromptReference, PromptText
from app.services.studio.plan_references import player_images
from app.schemas.structured_script import ScriptHeader
from app.services.chapters.canvases import DELIVERY_RECEIPT
from app.services.chapters.plan_appearances import appearance_cards, updated_appearances
from app.services.chapters.local_cast import show_cast
from app.services.chapters.plan_look_photos import show_photos
from app.services.chapters.plan_video import check_video, check_video_images, same_segment
from app.services.generation_canvas.model_options import get_video_planning_option
from app.services.chapters.plan_editor import require_editor
from app.services.chapters.plan_still import IMAGE_PURPOSES, NOTE_PURPOSES
from app.services.chapters.shooting_plans import detail, read
from app.services.chapters import plan_video_config
from app.services.directing.storyboard_save import StoryboardSaveEvidence
from app.services.generation_canvas.document_save import fixed_source_state
from app.services.generation_canvas.store import CanvasStore, SceneCanvasSeed


trace_delivery: Callable[..., None] | None = None


def _board_ready(plan, source):
    scene = next((s for s in plan.structured_script.scenes if any(i.id == source for i in s.items)), None)
    if not scene or scene.id not in plan.shooting_order:
        return False
    keys = {item.id for item in scene.items}
    shots = [shot for shot in plan.shots if keys.intersection(shot.item_ids)]
    return bool(shots) and all(keys.issuperset(shot.item_ids) for shot in shots) and not any(
        issue.target in keys | {scene.id} for issue in plan.shot_issues)


def _blocked(plan, shot):
    """只阻挡所选镜头自身的冲突、待核对和未完成承接。"""
    if any(issue.reason != "缺少承担镜头" and (not issue.target or shot.id in issue.shot_ids)
           for issue in plan.shot_issues):
        return "镜头存在冲突"
    script = plan.structured_script
    pending = {key for edit in script.recipient_edits for key in edit.pending}
    if script.conversion:
        pending.update(row.target for row in script.conversion.pending_participants)
        pending.update(key for row in script.conversion.fact_waits for key in row.targets)
    if pending.intersection(shot.item_ids):
        return "待核对"
    if plan.direction:
        links = [row for row in plan.direction.carry if row.need == "board"]
        links.extend(row.edge for row in plan.direction.continuity if row.need == "board")
        if any(link.target in shot.item_ids and not _board_ready(plan, link.source)
               for link in links):
            return "等待前场分镜"
    return None


def _shot_scenes(plan, shot):
    """用剧本场序核定授权范围，独立于呈现顺序与拍摄顺序。"""
    return [scene for scene in plan.structured_script.scenes
            if any(item.id in shot.item_ids for item in scene.items)]


def _position_ids(plan, shot_id):
    return [row.position.position_id for row in [*plan.still_positions, *plan.video_positions]
            if row.shot_id == shot_id]


def _scope(plan, body, *, paired=False):
    """仅取明确选择的位置。旧首交默认全选，旧补镜请求不得隐式添加位置。"""
    plan = plan.model_copy(update={"video_positions": plan_video_config.video_positions(plan)})
    selected = set()
    for item in [body, *body.additional]:
        available = _position_ids(plan, item.shot_id)
        ids = item.position_ids
        if ids is None:
            ids = [] if paired else available
        if len(ids) != len(set(ids)) or any(available.count(key) != 1 for key in ids):
            raise HTTPException(409, "请核对拍法和制作位置")
        selected.update((item.shot_id, key) for key in ids)
    return _filter_positions(plan, selected)


def _filter_positions(plan, selected):
    return plan.model_copy(update={
        field: [row for row in getattr(plan, field) if (row.shot_id, row.position.position_id) in selected]
        for field in ("still_positions", "video_positions")
    })


def _added(plan, scene, shot, card, body):
    request = next(row for row in (body, *body.additional) if row.shot_id == shot.id)
    return AddedPlanShot(position_ids=_position_ids(plan, shot.id) or None, image_choices=request.image_choices, scene_id=scene.id, shot_id=shot.id, card_id=card.id,
                         other_scene_ids=[s.id for s in _shot_scenes(plan, shot)[1:]])


def _with_choices(plan, shot, choices):
    """按参与者与片段共同定位，只在交付副本中覆盖。拒绝越位或重复的选择。"""
    if not choices:
        return shot
    copy = shot.model_copy(deep=True)
    slots = {}
    for player in copy.staging.players if copy.staging else []:
        slots[player.participant_id, None] = player
        for span in player.spans:
            slots[player.participant_id, span.id] = span
    excluded = {(d.scene_id, d.object_id) for d in plan.object_designs or []
                if d.choice and d.choice.method in {"exclude", "defer"}}
    for choice in choices:
        slot = slots.pop((choice.participant_id, choice.span_id), None)
        if not slot:
            raise HTTPException(409, "请核对本次用图的参与位置和片段")
        image = choice.reference
        if not isinstance(image, str):
            matches = [(use.scene_id, obj.id) for obj in plan.production_objects or [] for use in obj.uses
                       if use.participant_id == choice.participant_id and use.item_id in shot.item_ids]
            if (image.source != "shot" or not matches or any(
                    key in excluded or key[1] != image.object_id for key in matches)):
                raise HTTPException(409, "请核对本次用图的制作对象")
        slot.reference = image
    return copy


def _selected(plan, body):
    """跨场镜须明确选全实际承担场次，不允许截断、重复或夹带。"""
    script = plan.structured_script
    requested = [body, *body.additional]
    scenes = {s.id: s for s in script.scenes if s.id in plan.shooting_order}
    shots = {s.id: (i, s) for i, s in enumerate(plan.shots, 1)}
    if not script.identity_basis or script.identity_basis.status != "confirmed" or len({
            row.shot_id for row in requested}) != len(requested):
        raise HTTPException(409, "请重新核对本次交付的镜头和场次")
    for row in requested:
        scene = scenes.get(row.scene_id)
        index, shot = shots.get(row.shot_id, (None, None))
        if not scene or not shot:
            raise HTTPException(409, "请重新核对本次交付的镜头和场次")
        involved = _shot_scenes(plan, shot)
        ids = [s.id for s in involved]
        allowed = (ids == [row.scene_id, *row.other_scene_ids] and set(ids).issubset(scenes)
                   and set(shot.item_ids).issubset({item.id for s in involved for item in s.items}))
        if _blocked(plan, shot) or not allowed:
            raise HTTPException(409, "请重新核对本次交付的镜头和场次")
        shot = _with_choices(plan, shot, row.image_choices)
        yield scene, shot, _shot_card(plan, shot, scene, index)


def _images(plan, shot, card, originals, document):
    """主拍法沿用镜头身份。归属通过位置记录，不建立素材输入或生成任务。"""
    for row in plan.still_positions:
        if row.shot_id != shot.id:
            continue
        position = row.position
        if (row.approach_id != shot.id
                or position.purpose not in IMAGE_PURPOSES | NOTE_PURPOSES
                or (position.purpose in NOTE_PURPOSES and row.file_id)):
            raise HTTPException(409, "请重新核对图片位置的来源与正文")
        target = CanvasProductionPosition(**position.model_dump())
        card.production_positions.append(target)
        if row.file_id:
            if row.file_id not in originals:
                originals[row.file_id] = ImageContentCard(id=uuid4().hex, file_id=row.file_id)
                yield originals[row.file_id]
            target.external_sources = [ShotExternalSource(card_id=originals[row.file_id].id, file_id=row.file_id)]
            continue
        if position.purpose in NOTE_PURPOSES or row.source:
            continue
        image = ImageModelCard(id=uuid4().hex)
        card.productions.append(ShotProduction(
            model_card_id=image.id, position_id=position.position_id,
            role="image" if position.purpose == "key_frame" else position.purpose))
        _prompt(document, plan, shot, row, image)
        yield image


async def _check_video_sources(db, selected, plan):
    """核定后模型能力或本次用图可能改变。保存前重新核对每个已指定输入。"""
    for _, shot, _ in selected:
        for row in plan.video_positions:
            if row.shot_id != shot.id or row.mode == "text_to_video" and not row.references and not row.image_inputs:
                continue
            location = row.position.position_id
            if (not row.image_inputs or row.references != ["image"] * len(row.image_inputs)
                    or any(image.treatment != "原图" for image in row.image_inputs)):
                raise HTTPException(409, f"{location} · 请核对参考数量与图片处理，仅可直接采用原图")
            capability = (await get_video_planning_option(db, row.model_id)).capability
            if not capability:
                raise HTTPException(409, f"{location} · 视频模型不可用，请重新核对")
            try:
                check_video(capability, row)
                check_video_images(shot.model_dump(mode="json"), capability, row)
            except HTTPException as error:
                raise HTTPException(409, f"{error.detail} · 请重新核对视频位置") from error
            for image in row.image_inputs:
                for source in image.sources:
                    player = next(p for p in shot.staging.players if p.participant_id == source.participant_id)
                    for span in player.spans:
                        if span.end_seconds <= row.start_seconds or span.start_seconds >= row.end_seconds:
                            continue
                        if source.span_id == span.id:
                            if span.start_seconds > row.start_seconds or span.end_seconds < row.end_seconds:
                                raise HTTPException(409, f"{location} · 片段范围或用图不一致，请重新分段")
                        elif source.span_id is None and (span.reference is not None or span.performer):
                            raise HTTPException(409, f"{location} · 片段有独立决定，请重新分段或指定片段原图")


def _video_source(document, image, video):
    """一项已核定处理对应一次绑定，参与者指向按相同顺序保存在交付依据。"""
    port, subject = plan_video_config.image_port(image)
    _bind_image(document, video, image.file_id, port, subject)


def _bind_image(document, model, file_id, port, subject=None, *, reuse=False):
    content = None
    if reuse:
        # 更新只复用本画布同一原图，不删除未采用的候选连接，也不折叠同一端口的多次输入。
        used = {binding.source.card_id for binding in model.input_bindings if binding.input_port == port}
        content = next((card for card in document.cards if isinstance(card, ImageContentCard)
                        and card.file_id == file_id and not card.uploading and card.id not in used), None)
    if content is None:
        content = ImageContentCard(id=uuid4().hex, file_id=file_id)
        document.cards.append(content)
    if not any(edge.source_card == content.id and edge.target_card == model.id and edge.target_port == port
               for edge in document.edges):
        edge = GenerationCanvasEdge(id=uuid4().hex, source_card=content.id, source_port="image",
                                    target_card=model.id, target_port=port)
        document.edges.append(edge)
        document.input_order.setdefault(model.id, {}).setdefault(port, []).append(edge.id)
    model.input_bindings.append(InputBinding(
        id=uuid4().hex, input_port=port, subject_name=subject,
        source=OutputIdentity(canvas_id=document.id, card_id=content.id, port_id="image", position=0)))


def _alternative_targets(plan, shot, card):
    """一次加入整套备选。只在原片段存在且仍连续时建立替代关系。"""
    rows = [v for v in plan.video_positions if v.shot_id == shot.id]
    targets = {shot.id: card.production_positions}
    main = [*card.production_positions, *(v.position for v in rows if v.approach_id == shot.id)]
    videos = [p.position_id for p in main if p.purpose in ("video", "segment")]
    for alt in plan.alternatives:
        approach = alt.positions[0].approach_id
        chosen = [v for v in rows if v.approach_id == approach]
        if not chosen:
            continue
        if chosen != alt.positions or not set(alt.source_ids).issubset(videos):
            raise HTTPException(409, "请同时纳入完整备选和对应主拍法位置")
        target = ShotAlternative(alternative_id=str(approach), is_official=alt.selected,
                                 replaces="whole" if alt.source_ids == videos and
                                 chosen[0].start_seconds == 0 and chosen[-1].end_seconds == shot.duration
                                 else alt.source_ids)
        card.alternatives.append(target)
        targets[approach] = target.production_positions
    return targets


async def _check_inputs(store, canvas, document, card_ids):
    """仅复核本次改变有效输入的生成卡。未选模型的草稿仍可交付，强调等提示不阻断。"""
    errors = []
    for key in dict.fromkeys(card_ids):
        compiled = await store.compile_document(document, key, expected_revision=canvas.revision)
        for issue in compiled.diagnostics:
            if issue.severity == "error" and issue.code != "MODEL_REQUIRED":
                location = issue.target.get("segment_id") or "生成卡"
                errors.append(f"{key} · {location} · {issue.message}")
    if errors:
        raise HTTPException(409, "；".join(errors))


def _new_prompts(document, start=0):
    return [c.id for c in document.cards[start:] if isinstance(c, ModelCard) and c.prompt.segments]


def _prompt(document, plan, shot, row, model, *, preview=False):
    """只还原正式采用的有序引用。视频复用已核定输入，不能借正文改变模式或添加素材。"""
    location = row.position.position_id
    matches = [p for p in plan.position_prompts if p.shot_id == shot.id and p.approach_id == row.approach_id
               and p.position_id == location and p.purpose == row.position.purpose]
    if not matches:
        return
    prompt = matches[0]
    basis = prompt.basis
    if len(matches) != 1 or basis.get("relocated_position", basis.get("position")) != row.model_dump(mode="json"):
        raise HTTPException(409, f"{location} · 正文不唯一或制作位置已变，请重新核对")
    if re.search(r"R[0-9a-fA-F]{32}|\{\{设计:", prompt.text):
        raise HTTPException(409, f"{location} · 正文含未解析的素材代号或设计引用")
    if not preview:
        model.prompt.segments.append(PromptText(id=uuid4().hex, kind="text", text=prompt.text))
    video = isinstance(model, VideoModelCard)
    interval = (row.start_seconds, row.end_seconds) if video else None
    choices = list(player_images([shot.model_dump(mode="json")], interval=interval))
    for index, ref in enumerate(prompt.references, 1):
        identity = ref.model_dump(mode="json", exclude={"participant_id", "span_id"})
        originals = [image for _, player, span, image in choices
                     if player == ref.participant_id and span == (str(ref.span_id) if ref.span_id else None)]
        error = f"{location} · 正文素材第{index}项原件、用途或参与位置已变化或不唯一"
        if len(originals) != 1 or identity != {k: v for k, v in originals[0].items() if k != "input_order"}:
            raise HTTPException(409, error)
        if video:
            bindings = [binding for image, binding in zip(row.image_inputs, model.input_bindings)
                        if image.file_id == ref.file_id and any(
                            source.participant_id == ref.participant_id and source.span_id == ref.span_id
                            for source in image.sources)]
            if len(bindings) != 1:
                raise HTTPException(409, error)
            binding = bindings[0]
        elif preview:
            continue
        else:
            _bind_image(document, model, ref.file_id, "image")
            binding = model.input_bindings[-1]
        if not preview:
            model.prompt.segments.append(PromptReference(id=uuid4().hex, kind="reference", binding_id=binding.id, source=binding.source))


def _incoming(plan):
    """在裁剪范围之前找同一拍法内相邻的后段，不能跨越未选片段套用交接。"""
    previous = {}
    result = {}
    for row in [*plan.video_positions, *(r for alt in plan.alternatives for r in alt.positions)]:
        key = row.shot_id, row.approach_id
        left = previous.get(key)
        if left and left.end_seconds == row.start_seconds and left.segment and left.segment.bridge:
            result[row.shot_id, row.position.position_id] = left.segment.bridge
        previous[key] = row
    return result


def _connect_candidate(document, source, target, port, target_port):
    edge = GenerationCanvasEdge(id=uuid4().hex, source_card=source, source_port=port,
                                target_card=target, target_port=target_port)
    document.edges.append(edge)
    document.input_order.setdefault(target, {}).setdefault(target_port, []).append(edge.id)


def _record_bridges(basis, incoming, rows):
    for row in rows:
        if bridge := incoming.get((row.shot_id, row.position.position_id)):
            basis.incoming_bridges[row.position.position_id] = bridge


async def _bridge(db, document, card, video, bridge):
    """承接图只是候选。未批准输入时不写绑定，也不猜测尚未交付的来源。"""
    if bridge.kind == "last_frame":
        owners = [p.model_card_id for p in card.productions if p.position_id == bridge.position_id]
        if len(owners) != 1:
            return
        source = LastFrameCard(id=uuid4().hex)
        document.cards.append(source)
        _connect_candidate(document, owners[0], source.id, "video", "video")
    elif bridge.kind == "alternative":
        source = next((c for c in document.cards if isinstance(c, ImageContentCard)
                       and c.file_id == bridge.file_id and not c.uploading), None)
        if source is None:
            source = ImageContentCard(id=uuid4().hex, file_id=bridge.file_id)
            document.cards.append(source)
    else:
        return
    capability = (await get_video_planning_option(db, video.model_id)).capability
    if capability and any(rule.supported for mode, rule in capability.video_modes.items()
                          if mode in ("first_frame", "first_last_frames")):
        _connect_candidate(document, source.id, video.id, "image", "first_frame")


async def _videos(db, document, plan, shot, card, scene):
    """每段独立配置，使用范围只记录计划时长，不将生成余量计入剧情。"""
    videos = []
    targets = _alternative_targets(plan, shot, card)
    for row in plan.video_positions:
        if row.shot_id != shot.id:
            continue
        position = row.position
        if not plan.video_models.get(scene.id) or row.approach_id not in targets:
            raise HTTPException(409, "请重新核对视频位置的模型、来源与正文")
        config = VideoModelConfig(seconds=row.seconds, ratio=row.ratio, resolution=row.resolution, audio=row.audio)
        video = VideoModelCard(id=uuid4().hex, model_id=row.model_id, config=config)
        targets[row.approach_id].append(CanvasProductionPosition(
            **position.model_dump(), use_seconds=row.end_seconds - row.start_seconds))
        card.productions.append(ShotProduction(
            model_card_id=video.id, position_id=position.position_id, role="segment"))
        for image in row.image_inputs:
            _video_source(document, image, video)
        if bridge := document.fixed_source.shot_basis[card.id].incoming_bridges.get(position.position_id):
            await _bridge(db, document, card, video, bridge)
        _prompt(document, plan, shot, row, video)
        videos.append(video)
    try:
        validate_alternatives(card.production_positions, card.alternatives)
    except ValueError as error:
        raise HTTPException(409, str(error)) from error
    return videos


def _shot_card(plan, shot, scene, index):
    camera = plan.direction and plan.direction.camera.get(scene.id)
    decision = next((d for d in plan.shot_designs.get(str(shot.id), []) if d.part == "camera"), None)
    if decision and decision.status not in (None, "here"):
        camera = None
    technique = f"{camera.text}\n{shot.technique}" if camera else shot.technique

    def field(text):
        return {"text": text, "authorship": "user"} if text else {}

    return ShotDesignCard(
        id=uuid4().hex, name=f"镜头 {index}", shot_id=str(shot.id), source_locator=plan.name,
        narrative_role=field(shot.intent), visible_result=field(shot.picture),
        sound=field(shot.sound), estimated_duration=field(f"{shot.duration:g} 秒"),
        design_requirements={"cinematography": technique},
    )


def _shared_designs(plan, shot, fixed):
    """仅复用方案明确共用且作用范围与内容一致的决定。各镜采用状态及例外单独固定。"""
    designs = plan.shot_designs.get(str(shot.id), [])
    refs = {}
    direction = plan.direction
    if direction:
        groups = {("spaces", key): group for group in direction.spaces for key in group.targets}
        groups.update({("decisions", key): group for group in direction.shared for key in group.targets
                       if key not in direction.decisions})
        for row in designs:
            group = groups.get((row.part, row.target))
            if group and row.content:
                shared = DeliveredSharedDesign(part=row.part, targets=sorted(group.targets), content=row.content)
                if shared not in fixed.shared_designs:
                    fixed.shared_designs.append(shared)
                refs[row.source] = fixed.shared_designs.index(shared)
    return refs, [row.model_copy(update={"content": {}}) if row.source in refs else row for row in designs]


def _shot_basis(plan, shot, scene, fixed):
    """保留原决定供对照，只收录实际关联的位置。"""
    involved = _shot_scenes(plan, shot)
    targets = {s.id for s in involved} | set(shot.item_ids)
    direction = plan.direction
    requirements = plan.requirements
    if requirements:
        timings = {k: v for k, v in requirements.timings.items() if not k or k in targets}
        requirements = requirements.model_copy(update={"timings": timings})
    refs, designs = _shared_designs(plan, shot, fixed)
    return DeliveredShotBasis(
        scene=ScriptHeader(**scene.model_dump(include=set(ScriptHeader.model_fields))),
        scene_number=plan.structured_script.scenes.index(scene) + 1,
        cross_scenes=[DeliveredSceneRange(
            **s.model_dump(include=set(ScriptHeader.model_fields)),
            scene_number=plan.structured_script.scenes.index(s) + 1,
            shooting_number=plan.shooting_order.index(s.id) + 1,
            item_ids=[i.id for i in s.items if i.id in shot.item_ids],
        ) for s in involved] if len(involved) > 1 else [],
        items={item.id: item.text for s in involved for item in s.items if item.id in shot.item_ids},
        shot=shot, timing=plan.shot_timing.get(str(shot.id)), requirements=requirements,
        delivery_batch=len(plan.additions) + 2 if plan.first_delivery else 1,
        designs=designs, shared_refs=refs,
        continuity=[n for n in direction.continuity if n.edge.target in targets] if direction else [],
        still_positions=[row for row in plan.still_positions if row.shot_id == shot.id],
        video_positions=[row for row in plan.video_positions if row.shot_id == shot.id],
        carry=[n for n in direction.carry if n.target in targets] if direction else [],
    )


async def _locked_plan(db, chapter, plan_id, body, *, paired):
    row = await db.get(ShootingPlan, (chapter.id, plan_id), with_for_update=True)
    if not row:
        raise HTTPException(404, "找不到该拍摄方案")
    require_editor(db, row, body.edit_token)
    if bool(row.first_delivery) != paired or row.revision != body.revision or row.basis_version != body.basis_version:
        raise HTTPException(409, "方案或交付状态已变化，请重新核对")
    return row


async def _check_images(db, chapter, fixed, selected):
    """只核实本次新增镜头的实际引用，既有画布与未选镜头不参与。"""
    from app.services.generation_canvas.saved_media import shot_reference_ids
    from app.services.studio.plan_references import require_plan_image

    images = {}
    for _, shot, card in selected:
        basis = fixed.shot_basis[card.id]
        for file_id in set(shot_reference_ids(basis)) | {row.file_id for row in basis.still_positions if row.file_id}:
            images.setdefault(file_id, []).append(shot.intent)
    for file_id in sorted(images):
        try:
            await require_plan_image(db, chapter, file_id)
        except HTTPException as error:
            raise HTTPException(409, "、".join(images[file_id]) + " · " + error.detail) from error


async def _receipt(db, chapter_id, plan_id, request_id):
    """只读当前主体在指定方案的原回执。无可见结果不能判定原请求未生效。"""
    result = await db.scalar(select(PlanDeliveryReceipt.result).where(
        PlanDeliveryReceipt.chapter_id == chapter_id,
        PlanDeliveryReceipt.initiator_user_id == request_initiator(db),
        PlanDeliveryReceipt.request_id == request_id,
    ))
    if not result or result.get("plan_id") != plan_id:
        return None
    return result


async def receipt_for(db, chapter_id, plan_id, request_id):
    result = await _receipt(db, chapter_id, plan_id, request_id)
    receipt = FirstDeliveryReceipt.model_validate(result) if result and "increment" not in result else None
    if trace_delivery:
        trace_delivery(request_id, found=receipt is not None)
    return receipt


async def increment_receipt(db, chapter_id, plan_id, request_id):
    """核实原增量结果，不以当前修订推断先前是否生效。"""
    result = await _receipt(db, chapter_id, plan_id, request_id)
    receipt = result.get("increment") if result else None
    if trace_delivery:
        trace_delivery(request_id, found=receipt is not None)
    return receipt


async def deliver(db, chapter, plan_id: str, body: FirstDeliveryRequest, *, paired=False) -> FirstDeliveryReceipt:
    """先持章锁核实原操作。重放只返回历史结果，新的写入仍需持有编辑权并核对正式版本。"""
    try:
        return await _deliver_once(db, chapter, plan_id, body, paired)
    except OperationalError as error:
        # 只处理提交前的锁超时和死锁，异常退出由请求事务整组回滚。断连仍需查原回执。
        if error.orig.args and error.orig.args[0] in (1205, 1213):
            raise HTTPException(409, "交付保存冲突，请重新核对交付范围") from error
        raise


async def _deliver_once(db, chapter, plan_id, body, paired):
    operation = add_shots if paired else _first_delivery
    return await _record_once(db, chapter, plan_id, body, operation, {"paired": paired}, FirstDeliveryReceipt)


def _increment(action, receipt_type):
    """将增量与原操作回执放在相同的请求事务内。兼容无操作号的既有调用。"""
    def decorate(operation):
        @wraps(operation)
        async def submit(db, chapter, plan_id, body):
            return await _record_once(db, chapter, plan_id, body, operation, {"action": action}, receipt_type)
        return submit
    return decorate


async def _record_once(db, chapter, plan_id, body, operation, scope, receipt_type):
    if not body.request_id:
        result = await operation(db, chapter, plan_id, body)
        if trace_delivery:
            trace_delivery(None, receipt=result)
        return result
    if trace_delivery:
        trace_delivery(body.request_id)
    user = request_initiator(db)
    digest = CanvasStore.command_digest({
        "chapter": chapter.id, "plan": plan_id, **scope,
        "selection": body.model_dump(mode="json", exclude={"edit_token", "request_id"}),
    })
    key = str(body.request_id)
    prior = await db.scalar(select(PlanDeliveryReceipt).where(
        PlanDeliveryReceipt.request_id == key).with_for_update())
    conflict = HTTPException(409, "交付操作与原提交不符，请重新核对")
    if prior:
        if prior.initiator_user_id != user or prior.fingerprint != digest:
            raise conflict
        replay = receipt_type.model_validate(prior.result.get("increment", prior.result))
        if trace_delivery:
            trace_delivery(body.request_id, True, receipt=replay)
        return replay
    result = await operation(db, chapter, plan_id, body)
    saved = result.model_dump(mode="json")
    if "action" in scope:
        saved = {"plan_id": plan_id, "increment": saved}
    await flush_request(db, PlanDeliveryReceipt(
        chapter_id=chapter.id, request_id=key, initiator_user_id=user,
        fingerprint=digest, result=saved), conflict)
    if trace_delivery:
        trace_delivery(body.request_id, False, receipt=result)
    return result


async def _with_cast(db, chapter, row, plan):
    await show_cast(db, chapter, row, plan)
    await show_photos(db, chapter, row, plan)


async def _first_delivery(db, chapter, plan_id: str, body: FirstDeliveryRequest) -> FirstDeliveryReceipt:
    """调用方已锁章。先核对方案版本，再从原方案取整稿，不能读取后来替换的章节正文。"""
    if body.resegment:
        raise HTTPException(409, "请先核对原画布")
    row = await _locked_plan(db, chapter, plan_id, body, paired=False)
    original = detail(row)
    incoming = _incoming(original)
    plan = _scope(original, body)
    await _with_cast(db, chapter, row, plan)
    selected = list(_selected(plan, body))
    added = [_added(plan, scene, shot, card, body)
             for scene, shot, card in selected]
    chosen = {row.shot_id for row in added}
    omitted = [OmittedShot(shot_id=shot.id, reason=_blocked(plan, shot) or "本批未选")
               for shot in plan.shots if shot.id not in chosen]
    text = plan.structured_script.source_text
    basis = CreativeBasisCard(id=uuid4().hex, text=text, selection_start=0, selection_end=len(text),
                              source_locator=plan.name)
    fixed = CanvasFixedSource(card_id=basis.id, chapter_id=chapter.id, whole_chapter=True,
                               chapter_version=sha256(text.encode()).hexdigest(), shooting_plan_id=plan_id)
    fixed.shot_basis = {card.id: _shot_basis(plan, shot, scene, fixed) for scene, shot, card in selected}
    for item in fixed.shot_basis.values():
        _record_bridges(item, incoming, item.video_positions)
    descriptions = appearance_cards(fixed, plan, selected)
    await _check_video_sources(db, selected, plan)
    await _check_images(db, chapter, fixed, selected)
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.create(plan.name, scene=SceneCanvasSeed(
        sequence_id=None, basis=basis, fixed_source=fixed))
    document = CanvasDocument.model_validate(canvas.document)
    originals = {}
    records = {}
    for scene, shot, card in selected:
        document.cards.append(card)
        document.cards.extend(_images(plan, shot, card, originals, document))
        videos = await _videos(db, document, plan, shot, card, scene)
        plan_video_config.record_cards(records, card, videos)
        document.cards.extend(videos)
    document.cards.extend(descriptions)
    await _check_inputs(store, canvas, document, _new_prompts(document))
    result = await store.save(canvas.id, CanvasSave(request_id="plan-first-shot", expected_revision=0,
                                                   document=document.model_dump(mode="json")))
    receipt = FirstDeliveryReceipt(
        chapter_id=chapter.id, plan_id=plan_id, revision=plan.revision, basis_version=plan.basis_version,
        scene_id=body.scene_id, shot_id=body.shot_id, canvas_id=canvas.id, canvas_revision=result["revision"],
        card_id=added[0].card_id, added=added, omitted=omitted,
    )
    saved = receipt.model_dump(mode="json")
    await store.record_save_receipt(canvas.id, DELIVERY_RECEIPT, store.command_digest(saved), saved)
    row.delivery_snapshot = {"video_cards": records, "receipt": saved, "plan": original.model_dump(mode="json"),
                             "cards": [card.model_dump(mode="json") for _, _, card in selected]}
    await db.flush()
    return receipt


def _supplements(document, plan, selected, history, body):
    """已交镜头只追加缺少的位置，不覆盖已有生成卡、外部来源或镜头决定。"""
    current = {card.id: card for card in document.cards if isinstance(card, ShotDesignCard)}
    requests = {row.shot_id: row for row in [body, *body.additional]}
    additions = []
    for scene, shot, _ in selected:
        if shot.id not in history:
            continue
        _, item = history[shot.id]
        card = current.get(item.card_id)
        basis = document.fixed_source.shot_basis.get(item.card_id)
        if (not card or not basis or item.scene_id != scene.id or card.shot_id != str(shot.id)
                or requests[shot.id].image_choices):
            raise HTTPException(409, "请核对原画布与方案差异")
        occupied = {pos.position_id for pos in card.production_positions}
        occupied.update(pos.position_id for alt in card.alternatives for pos in alt.production_positions)
        occupied.update(row.position.position_id for row in [*basis.still_positions, *basis.video_positions])
        missing = {(shot.id, key) for key in _position_ids(plan, shot.id) if key not in occupied}
        if missing:
            scope = _filter_positions(plan, missing)
            basis.still_positions.extend(scope.still_positions)
            basis.video_positions.extend(scope.video_positions)
            additions.append((scope, scene, basis.shot, card))
    return additions


def _archive_segments(card, basis, proposal, lost, decision):
    """旧卡、选片及位置身份一并保留。仅允许明确对应的连续区间成为备选。"""
    places = {p.position_id: p for p in card.production_positions}
    original = [r for r in basis.video_positions if r.position.position_id in lost]
    original.sort(key=lambda r: r.start_seconds)
    start, end = original[0].start_seconds, original[-1].end_seconds
    replacement = [r for r in proposal if r.start_seconds >= start and r.end_seconds <= end]
    if (not replacement or replacement[0].start_seconds != start or replacement[-1].end_seconds != end
            or any(a.end_seconds != b.start_seconds for a, b in zip(original, original[1:]))):
        raise HTTPException(409, "请核对原片段和新片段的连续范围")
    for row in original:
        place = places.get(row.position.position_id)
        if not place or any(getattr(place, k) != v for k, v in row.position.model_dump().items()):
            raise HTTPException(409, "画布原片段已变化，请核对制作位置")
    key = uuid4()
    replaces = "whole" if replacement == proposal else [r.position.position_id for r in replacement]
    for alternate in card.alternatives:
        if alternate.replaces != "whole" and set(alternate.replaces) == lost:
            alternate.replaces = replaces
    card.alternatives.append(ShotAlternative(
        alternative_id=str(key), replaces=replaces,
        production_positions=[places[r.position.position_id] for r in original]))
    for row in original:
        row.approach_id = key
    card.production_positions = [p for p in card.production_positions if p.position_id not in lost]
    if decision == "detach":
        card.productions = [p for p in card.productions if p.position_id not in lost]


def _check_segments(plan, canvas, document, history, body):
    """以未裁剪的正式主拍法核对整镜，阻止普通补交只写入重分段的一部分。"""
    order = {}
    for item in [body, *body.additional]:
        if item.shot_id not in history:
            continue
        _, receipt = history[item.shot_id]
        basis = document.fixed_source.shot_basis.get(receipt.card_id)
        proposal = [r for r in plan.video_positions if r.shot_id == item.shot_id]
        current = {r.position.position_id: r for r in proposal}
        if not basis or not set(current).intersection(item.position_ids or []):
            continue
        old = {r.position.position_id: r for r in basis.video_positions if r.approach_id == item.shot_id}
        for key in old.keys() & current.keys():
            if not same_segment(old[key], current[key]):
                raise HTTPException(409, "片段范围已变，请重新核对视频安排")
        lost = old.keys() - current.keys()
        if not lost:
            continue
        if (not body.resegment or body.additional or body.reviewed_canvas_revision != canvas.revision
                or list(current) != body.position_ids):
            raise HTTPException(409, "请在设计差异中核对重新分段、选片及制作关系")
        card = next((c for c in document.cards if isinstance(c, ShotDesignCard) and c.id == receipt.card_id), None)
        if not card or card.shot_id != str(item.shot_id):
            raise HTTPException(409, "请核对原镜头")
        occupied = {p.position_id for group in [card, *card.alternatives] for p in group.production_positions}
        if (current.keys() - old.keys()) & occupied or not (old.keys() & current.keys()).issubset(
                p.position_id for p in card.production_positions):
            raise HTTPException(409, "制作位置对应不明，请核对")
        _archive_segments(card, basis, proposal, lost, body.resegment)
        order = {key: i for i, key in enumerate(current)}
    if body.resegment and not order:
        raise HTTPException(409, "重新分段依据已变化，请重新核对")
    return order


def _check_structure(plan, canvas, document, history, body):
    """按正式拆合链和剧本条目复验整组。只允许保留原卡、另加设计，不复制制作或选片。"""
    parents = {child: {row.original.id} for row in plan.shot_splits for child in row.children}
    parents.update({row.child: {s.id for s in row.originals} for row in plan.shot_merges})

    def sources(key):
        pending = {key}
        seen = set()
        roots = set()
        while pending:
            current = pending.pop()
            seen.add(current)
            if current in history or current not in parents:
                roots.add(current)
            else:
                pending.update(parents[current] - seen)
        return roots

    roots = {s.id: sources(s.id) for s in plan.shots if s.id in parents and s.id not in history}
    changed = {key for key, ids in roots.items() if ids.intersection(history)}
    requested = [body, *body.additional]
    selected = {item.shot_id for item in requested}
    if not selected.intersection(changed):
        return
    if (body.reviewed_canvas_revision != canvas.revision or not selected.issubset(changed)
            or any(item.position_ids or item.image_choices for item in requested)):
        raise HTTPException(409, "拆合后的镜头不能直接补交，请在设计差异中核对原卡和制作关系")
    shots = [s for s in plan.shots if s.id in selected]
    previous = set().union(*(roots[s.id] for s in shots))
    items = {item for s in shots for item in s.item_ids}
    if any(s.id in changed - selected and (
            roots[s.id].intersection(previous) or items.intersection(s.item_ids)) for s in plan.shots):
        raise HTTPException(409, "拆合镜头需整组加入")
    cards = {card.id: card.shot_id for card in document.cards if isinstance(card, ShotDesignCard)}
    old = []
    for key in previous:
        card_id = history[key][1].card_id if key in history else None
        basis = document.fixed_source.shot_basis.get(card_id)
        if not basis or basis.shot.id != key or cards.get(card_id) != str(key):
            raise HTTPException(409, "拆合原镜对应不明，请先核对原卡")
        old.append(basis)

    def cues(rows):
        return sorted(d.source for designs in rows for d in designs if d.part == "cues" and d.status == "here")

    def transfers(rows):
        return sorted((s.staging.transfer.prop, s.staging.transfer.giver, s.staging.transfer.receiver)
                      for s in rows if s.staging and s.staging.transfer)

    if (cues(b.designs for b in old) != cues(plan.shot_designs.get(str(s.id), []) for s in shots)
            or transfers(b.shot for b in old) != transfers(shots)
            or any(t.issues for s in shots if (t := plan.shot_timing.get(str(s.id))))):
        raise HTTPException(409, "拆合前后的声画、时长或交接需要核对")


async def add_shots(db, chapter, plan_id: str, body: FirstDeliveryRequest) -> FirstDeliveryReceipt:
    """以首交为唯一目标。章、方案和画布依次加锁，重试命中已有的批次时不产生修订。"""
    row = await _locked_plan(db, chapter, plan_id, body, paired=True)
    plan = detail(row)
    first = plan.first_delivery
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(first.canvas_id, lock=True)
    document = CanvasDocument.model_validate(canvas.document)
    fixed = document.fixed_source
    if not fixed or fixed.shooting_plan_id != plan_id or fixed.chapter_id != chapter.id:
        raise HTTPException(409, "请核对原画布与方案差异")
    history = {item.shot_id: (batch, item) for batch in [first, *plan.additions]
               for item in batch.added or [batch]}
    _check_structure(plan, canvas, document, history, body)
    order = _check_segments(plan, canvas, document, history, body)
    incoming = _incoming(plan)
    plan = _scope(plan, body, paired=True)
    await _with_cast(db, chapter, row, plan)
    selected = list(_selected(plan, body))
    new = [(scene, shot, card) for scene, shot, card in selected if shot.id not in history]
    additions = _supplements(document, plan, selected, history, body)
    if not new and not additions:
        return history[body.shot_id][0]
    added = []
    originals = {card.file_id: card for card in document.cards if isinstance(card, ImageContentCard)}
    for scene, shot, card in new:
        document.cards.append(card)
        fixed.shot_basis[card.id] = _shot_basis(plan, shot, scene, fixed)
        additions.append((plan, scene, shot, card))
    records = dict(row.delivery_snapshot.get("video_cards", {}))
    start = len(document.cards)
    for scope, scene, shot, card in additions:
        await _check_video_sources(db, [(scene, shot, card)], scope)
        document.cards.extend(_images(scope, shot, card, originals, document))
        _record_bridges(fixed.shot_basis[card.id], incoming, [v for v in scope.video_positions if v.shot_id == shot.id])
        videos = await _videos(db, document, scope, shot, card, scene)
        if order:
            card.production_positions.sort(key=lambda p: order.get(p.position_id, -1))
            fixed.shot_basis[card.id].video_positions.sort(key=lambda r: order.get(r.position.position_id, len(order)))
        plan_video_config.record_cards(records, card, videos)
        document.cards.extend(videos)
        added.append(_added(scope, scene, shot, card, body))
    document.cards.extend(appearance_cards(fixed, plan, new, document.cards))
    await _check_inputs(store, canvas, document, _new_prompts(document, start))
    await _check_images(db, chapter, fixed, [(scene, shot, card) for _, scene, shot, card in additions])
    command = CanvasSave(request_id=uuid4().hex, expected_revision=canvas.revision,
                         document=document.model_dump(mode="json"))
    result = await store.save_scene_application(
        canvas, command, store.command_digest(command.document), chapter_version=fixed.chapter_version,
        evidence=StoryboardSaveEvidence(scene_sources=fixed_source_state(document)))
    receipt = FirstDeliveryReceipt(
        chapter_id=chapter.id, plan_id=plan_id, revision=plan.revision, basis_version=plan.basis_version,
        canvas_id=canvas.id, canvas_revision=result.revision, **added[0].model_dump(), added=added)
    row.delivery_snapshot = {**row.delivery_snapshot, "video_cards": records, "additions": [
        batch.model_dump(mode="json") for batch in [*plan.additions, receipt]]}
    await db.flush()
    return receipt


_DESIGN_FIELDS = {"intent": "narrative_role", "picture": "visible_result", "sound": "sound", "duration": "estimated_duration"}


def _camera_value(shot, designs, scene_id):
    decision = next((d for d in designs if d.part == "camera" and d.target == scene_id), None)
    if decision and decision.status in (None, "here") and decision.content.get("text"):
        return f"{decision.content['text']}\n{shot.technique}"
    return shot.technique


@dataclass
class _DesignContext:
    document: CanvasDocument
    card: ShotDesignCard
    basis: DeliveredShotBasis
    shot: PlanShot
    plan: PlanRead
    applied: dict[str, str]
    kept: dict


def _field_values(context, key):
    """只允许独立纯文本字段参与取舍，不丢弃引用、来源、共同要求或局部例外。"""
    card, document, basis = context.card, context.document, context.basis
    shot, plan, applied = context.shot, context.plan, context.applied
    conflict = HTTPException(409, "设计有局部变化，请重新核对")
    if key == "camera":
        role = "cinematography"
        board = document.storyboard
        if role in card.design_exceptions or role in document.design_requirements:
            raise conflict
        if board:
            mapped = next((s.shot_id for s in board.shots if s.card_id == card.id), card.shot_id)
            if any(mapped in scene.shot_ids and role in scene.design_requirements for scene in board.scenes):
                raise conflict
        base = applied.get(key, _camera_value(basis.shot, basis.designs, basis.scene.id))
        value = _camera_value(shot, plan.shot_designs.get(str(shot.id), []), basis.scene.id)
        source = next((d.source for d in plan.shot_designs.get(str(shot.id), [])
                       if d.part == "camera" and d.target == basis.scene.id), None)
        return base, value, card.design_requirements.get(role, ""), source
    base = applied.get(key, f"{basis.shot.duration:g} 秒" if key == "duration" else getattr(basis.shot, key) or "")
    value = f"{shot.duration:g} 秒" if key == "duration" else getattr(shot, key) or ""
    field = getattr(card, _DESIGN_FIELDS[key])
    if field != ReferenceDesignField(text=field.text, authorship="user" if field.text else "unknown"):
        raise conflict
    return base, value, field.text, None


def _apply_field(context, key, choice):
    """只在采用方案时推进依据。保留与自定义按三方内容单独记忆。"""
    card, applied, kept = context.card, context.applied, context.kept
    base, value, actual, source = _field_values(context, key)
    if actual == value or base == value:
        return False
    if (actual != base) != bool(choice):
        raise HTTPException(409, "请重新核对冲突取舍")
    target = value
    if choice and choice.action != "adopt":
        target = choice.text if choice.action == "custom" else actual
        kept[key] = dict(base=base, proposed=value, actual=target, source=source)
    else:
        applied[key] = value
        kept.pop(key, None)
    if target == actual:
        return False
    if key == "camera":
        card.design_requirements["cinematography"] = target
    else:
        setattr(card, _DESIGN_FIELDS[key], ReferenceDesignField(text=target, authorship="user" if target else "unknown"))
    return True


def _check_continuity(plan, fixed, history, shots, selected):
    """共享同一选角、剧本条目或转交物的变更不能拆选。重算关联，不能信任客户端筛选结果。"""
    if not selected:
        return
    # 新增或撤销本场决定都按本场参与者关联。换图、同名或已被局部选角覆盖都不扩大范围。
    uses = {(obj.id, use.item_id, use.participant_id): use
            for obj in plan.production_objects for use in obj.uses}
    links = {}
    for key, item in history.items():
        basis = fixed.shot_basis.get(key)
        shot = shots.get(item.shot_id)
        if not basis or not shot:
            continue
        old = basis.shot
        links[key] = set(old.item_ids + shot.item_ids)
        for row in basis.appearances:
            cast = row.casting
            use = uses.get((row.object_id, row.item_id, row.participant_id))
            if not cast or not use or use.action_cast or use.character_id != cast.character_id:
                continue
            if cast.scope == "action":
                continue
            actor = plan.plan_cast.get(cast.character_id)
            actor_id = use.scene_cast.actor_id if use.scene_cast else actor.id if actor else None
            if cast.actor_id == actor_id:
                continue
            if use.scene_cast or cast.scope == "scene":
                links[key].add(("scene", use.scene_id, use.participant_id, cast.character_id))
            else:
                links[key].add(("plan", cast.character_id))
        for stage in (old.staging, shot.staging):
            if stage and stage.transfer:
                links[key].add(("prop", stage.transfer.prop))
    covered = set().union(*(links.get(key, set()) for key in selected))
    changed = set()
    for key, values in links.items():
        if key not in selected and not covered.intersection(values):
            continue
        basis = fixed.shot_basis[key]
        old = basis.shot
        item = history[key]
        shot = shots[item.shot_id]
        if key not in selected:
            shot = _with_choices(plan, shot, getattr(item, "image_choices", None))
        timing = plan.shot_timing.get(str(shot.id))
        if (old.source_ranges, old.beats, old.staging, basis.timing) == (
                shot.source_ranges, shot.beats, shot.staging, timing) and (
                    updated_appearances(plan, basis, shot) == basis.appearances):
            continue
        changed.add(key)
        if key in selected and (_blocked(plan, shot) or (timing and timing.issues) or old.duration != shot.duration):
            raise HTTPException(409, "请先核对配套镜头的时长与冲突")
    if not selected.issubset(changed):
        raise HTTPException(409, "请重新核对声画安排")
    if changed - selected:
        raise HTTPException(409, "请一起采用关联镜头的对白、说话人与动作交接")


@_increment("apply_design", DesignUpdateReceipt)
async def apply_design(db, chapter, plan_id, body):
    """按卡号和正式对应复验选择，在同一事务内写画布与逐项依据，保留原始交付快照。"""
    row = await _locked_plan(db, chapter, plan_id, body, paired=True)
    plan = detail(row)
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(plan.first_delivery.canvas_id, lock=True)
    document = CanvasDocument.model_validate(canvas.document)
    fixed = document.fixed_source
    if (canvas.revision != body.canvas_revision or not fixed or fixed.shooting_plan_id != plan_id
            or fixed.chapter_id != chapter.id):
        raise HTTPException(409, "画布已变化，请重新核对")
    cards = {c.id: c for c in document.cards if isinstance(c, ShotDesignCard)}
    shots = {s.id: s for s in plan.shots}
    history = {item.card_id: item for batch in [plan.first_delivery, *plan.additions] for item in batch.added or [batch]}
    linked = {key for key, fields in body.selected.items() if "continuity" in fields}
    if linked:
        await _with_cast(db, chapter, row, plan)
        for key in linked:
            item = history.get(key)
            if item and item.shot_id in shots:
                shots[item.shot_id] = _with_choices(plan, shots[item.shot_id], getattr(item, "image_choices", None))
    _check_continuity(plan, fixed, history, shots, linked)
    # detail 读出的字段可能仍引用 ORM 的 JSON。复制后替换，避免后续更新被脏检查漏掉。
    baselines = dict(plan.applied_designs)
    retained = dict(plan.kept_designs)
    confirmations = {}
    changes = {}
    for card_id, fields in body.selected.items():
        card = cards.get(card_id)
        basis = fixed.shot_basis.get(card_id)
        item = history.get(card_id)
        shot = shots.get(item.shot_id) if item else None
        if (not card or not basis or not shot or card.shot_id != str(shot.id) or basis.shot.id != shot.id):
            raise HTTPException(409, "请核对原画布与方案差异")
        if (basis.scene.id != item.scene_id or basis.shot.item_ids != shot.item_ids
                or (card_id not in linked and basis.shot.source_ranges != shot.source_ranges)):
            raise HTTPException(409, "请重新核对镜头与剧本范围")
        applied = dict(plan.applied_designs.get(card_id, {}))
        kept = dict(retained.get(card_id, {}))
        choices = body.choices.get(card_id, {})
        context = _DesignContext(document, card, basis, shot, plan, applied, kept)
        changed = [key for key in fields if key != "continuity" and _apply_field(context, key, choices.get(key))]
        if card_id in linked:
            if not basis.initial_continuity:
                basis.initial_continuity = InitialContinuity(shot=basis.shot, timing=basis.timing)
            basis.shot = basis.shot.model_copy(update=dict(
                source_ranges=shot.source_ranges, beats=shot.beats, staging=shot.staging))
            basis.appearances = updated_appearances(plan, basis, shot)
            basis.timing = plan.shot_timing.get(str(shot.id))
            changed.append("continuity")
        if kept:
            retained[card_id] = kept
        else:
            retained.pop(card_id, None)
        if confirmed := [key for key in choices if key in kept]:
            confirmations[card_id] = confirmed
        if changed:
            changes[card_id] = changed
            if applied:
                baselines[card_id] = applied
    if linked:
        await _check_images(db, chapter, fixed, [(None, shots[history[k].shot_id], cards[k]) for k in linked])
    if changes:
        before = CanvasDocument.model_validate(canvas.document)
        canvas = await _save_prompts(store, canvas, document)
        designs = {key: {field: {"before": _design_value(before, key, field),
                                 "after": _design_value(canvas.document, key, field)}
                         for field in fields} for key, fields in changes.items()}
        row.delivery_snapshot = dict(row.delivery_snapshot, undo={
            "revision": canvas.revision, "designs": designs, "changes": {}})
    if changes or confirmations:
        row.delivery_snapshot = dict(row.delivery_snapshot, applied_designs=baselines, kept_designs=retained)
        await db.flush()
    return DesignUpdateReceipt(canvas_id=canvas.id, canvas_revision=canvas.revision, applied=changes, kept=confirmations)


def _paired_document(canvas, chapter, plan_id):
    document = CanvasDocument.model_validate(canvas.document)
    fixed = document.fixed_source
    if not fixed or fixed.shooting_plan_id != plan_id or fixed.chapter_id != chapter.id:
        raise HTTPException(409, "请重新核对画布交付依据")
    return document


async def review_dynamic(db, chapter, plan_id, revision, canvas_revision, role, shared_index):
    """按同一画布版本编译前后完整输入，不以字符串替换推断引用位置。"""
    plan = detail(await read(db, chapter.id, plan_id))
    if (not plan.first_delivery or plan.revision != revision or not plan.direction
            or shared_index >= len(plan.direction.shared)):
        raise HTTPException(409, "请重新核对动态文字来源")
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(plan.first_delivery.canvas_id)
    document = _paired_document(canvas, chapter, plan_id)
    if canvas.revision != canvas_revision or role not in document.design_requirements:
        raise HTTPException(409, "画布已变化，请重新核对")
    group = plan.direction.shared[shared_index]
    targets = set(group.targets).difference(plan.direction.decisions)
    applicable = {str(shot.id) for shot in plan.shots
                  if targets.intersection(shot.item_ids + [scene.id for scene in _shot_scenes(plan, shot)])}
    proposed = document.model_copy(deep=True)
    cards = {card.id: card for card in document.cards}
    result = {}
    for key, basis in document.fixed_source.shot_basis.items():
        owner = cards.get(key)
        if (not isinstance(owner, ShotDesignCard) or owner.shot_id != str(basis.shot.id)
                or owner.shot_id not in applicable):
            continue
        proposed.dynamic_requirements.setdefault(owner.shot_id, {})[role] = group.text
        for link in owner.productions:
            prompt = getattr(cards.get(link.model_card_id), "prompt", None)
            if not prompt or not any(isinstance(part, PromptInstruction) and part.command == "画布共同要求"
                                     and not part.references and part.parameters.get("canvas_id") == document.id
                                     and part.parameters.get("role") == role for part in prompt.segments):
                continue
            before = await store.compile_document(document, link.model_card_id, expected_revision=canvas_revision)
            after = await store.compile_document(proposed, link.model_card_id, expected_revision=canvas_revision)
            result[link.model_card_id] = DynamicExpansion(before=before.text, after=after.text)
    return result


def _dynamic_inputs(document, shot_id, role):
    """按实际制作归属找到会展开本项共同文字的生成卡，供写入和撤销复核。"""
    ids = {link.model_card_id for owner in document.cards
           if isinstance(owner, ShotDesignCard) and owner.shot_id == shot_id for link in owner.productions}
    return {card.id: CanvasStore.command_digest(card.prompt.model_dump(mode="json"))
            for card in document.cards if isinstance(card, ModelCard) and card.id in ids and any(
                isinstance(part, PromptInstruction) and part.command == "画布共同要求"
                and part.parameters.get("role") == role for part in card.prompt.segments)}


@_increment("apply_dynamic", DynamicUpdateReceipt)
async def apply_dynamic(db, chapter, plan_id, body):
    """局部动态值按获准的方案镜头固定，跨场镜头必须确认涉及的每一场。"""
    row = await _locked_plan(db, chapter, plan_id, body, paired=True)
    plan = detail(row)
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(plan.first_delivery.canvas_id, lock=True)
    document = _paired_document(canvas, chapter, plan_id)
    if (canvas.revision != body.canvas_revision or body.role not in document.design_requirements
            or not plan.direction or body.shared_index >= len(plan.direction.shared)):
        raise HTTPException(409, "请重新核对动态文字来源")
    group = plan.direction.shared[body.shared_index]
    targets = set(group.targets).difference(plan.direction.decisions)
    history = {item.shot_id: item.card_id for batch in [plan.first_delivery, *plan.additions]
               for item in batch.added or [batch]}
    cards = {c.id: c for c in document.cards if isinstance(c, ShotDesignCard)}
    fixed = document.fixed_source
    shots = {s.id: s for s in plan.shots}
    affected = set()
    applied = []
    changes = {}
    for key in body.shot_ids:
        shot = shots.get(key)
        scenes = {s.id for s in _shot_scenes(plan, shot)} if shot else set()
        if not shot or not targets.intersection(scenes.union(shot.item_ids)):
            raise HTTPException(409, "所选镜头不在共同决定范围内")
        if key in history:
            card = cards.get(history[key])
            basis = fixed.shot_basis.get(history[key])
            if (not card or card.shot_id != str(key) or not basis or basis.shot.id != key
                    or basis.shot.item_ids != shot.item_ids):
                raise HTTPException(409, "请重新核对镜头与剧本范围")
        affected.update(scenes)
        local = document.dynamic_requirements.setdefault(str(key), {})
        if local.get(body.role, document.design_requirements[body.role]) != group.text:
            changes[str(key)] = {"before": local.get(body.role),
                                 "inputs": _dynamic_inputs(document, str(key), body.role)}
            local[body.role] = group.text
            applied.append(key)
        if not local:
            del document.dynamic_requirements[str(key)]
    if affected != set(body.scene_ids):
        raise HTTPException(409, "请确认所有受影响的场次")
    if applied:
        await _check_inputs(store, canvas, document, [key for change in changes.values() for key in change["inputs"]])
        canvas = await _save_prompts(store, canvas, document)
        dynamic = {"role": body.role, "common": document.design_requirements[body.role],
                   "after": group.text, "shots": changes}
        row.delivery_snapshot = dict(row.delivery_snapshot, undo={
            "revision": canvas.revision, "dynamic": dynamic, "changes": {}})
        await db.flush()
    return DynamicUpdateReceipt(canvas_id=canvas.id, canvas_revision=canvas.revision,
                                shot_ids=applied, role=body.role, text=group.text)


async def review_video_config(db, chapter, plan_id):
    """预览按已保存的双方版本生成，不能替代写入时的复核。"""
    row = await read(db, chapter.id, plan_id)
    plan = detail(row)
    if not plan.first_delivery:
        raise HTTPException(409, "请先交付画布")
    canvas = await CanvasStore(db, chapter.project_id).get(plan.first_delivery.canvas_id)
    document = _paired_document(canvas, chapter, plan_id)
    records = row.delivery_snapshot.get("video_cards", {})
    return VideoConfigReview(revision=row.revision, canvas_id=canvas.id, canvas_revision=canvas.revision,
                             changes=[item for item, *_ in plan_video_config.changes(document, plan, records)])


async def _replace_video_inputs(db, chapter, document, plan, proposal, card_id, preserved):
    """只替换本次明确采用的规划参考。正文已有的指向、历史及原件不可静默改写。"""
    from app.services.studio.plan_references import require_plan_image

    shot = next(shot for shot in plan.shots if shot.id == proposal.shot_id)
    await _check_video_sources(db, [(None, shot, None)], plan.model_copy(update={"video_positions": [proposal]}))
    card = next(card for card in document.cards if card.id == card_id)
    inputs = [binding for binding in card.input_bindings if binding.input_port != "text"]
    # 同一原件可在不同位置分别固定。保留未变位置的来源卡和绑定，防止复用时串到另一人。
    cards = {source.id: source for source in document.cards if isinstance(source, ImageContentCard)}
    retained = {i: binding for i, (binding, image) in enumerate(zip(inputs, proposal.image_inputs))
                if i in preserved or ((binding.input_port, binding.subject_name) == plan_video_config.image_port(image)
                and binding.source.card_id in cards and cards[binding.source.card_id].file_id == image.file_id)}
    ids = {binding.id for i, binding in enumerate(inputs) if i not in retained}
    if (card.design_media_uses or card.video_intent == "edit" or
            any(isinstance(segment, PromptReference) and segment.binding_id in ids for segment in card.prompt.segments)):
        raise HTTPException(409, "参考涉及正文、设计素材或编辑原片，请先在画布核对")
    for image in proposal.image_inputs:
        await require_plan_image(db, chapter, image.file_id)
    card.input_bindings = [binding for binding in card.input_bindings if binding.id not in ids]
    ordered = []
    for i, image in enumerate(proposal.image_inputs):
        if i in retained:
            ordered.append(retained[i])
        else:
            _bind_image(document, card, image.file_id, *plan_video_config.image_port(image), reuse=True)
            ordered.append(card.input_bindings[-1])
    card.input_bindings = [b for b in card.input_bindings if b.input_port == "text"] + ordered


async def _replace_text(db, chapter, row, document, plan, choices):
    """在最终配置上核对整份候选和原件；所有选择共用一次画布保存。"""
    from app.services.studio.plan_references import require_plan_image

    targets = [t for t, _, _ in _prompt_targets(document, plan, row.delivery_snapshot)]
    records = dict(row.delivery_snapshot.get("kept_prompts", {}))
    kept, applied = [], []
    for choice in choices:
        key = choice.card_id
        matches = [t for t in targets if t.card_id == key]
        if len(matches) != 1 or key in applied or key in kept:
            raise HTTPException(409, "请核对生成卡归属和选择范围")
        target = matches[0]
        if target.position_id != choice.position_id or target.current is None:
            raise HTTPException(409, "请核对正文和制作位置")
        if choice.action == "keep":
            records[key] = target.model_copy(update={"retained": False}).model_dump(mode="json")
            kept.append(key)
            continue
        text = choice.text or target.text
        if target.blocked or re.search(r"R[0-9a-fA-F]{32}|\{\{设计:", text):
            raise HTTPException(409, "请核对正文、素材代号和设计引用")
        for ref in target.references:
            await require_plan_image(db, chapter, ref.file_id)
        card = next(c for c in document.cards if c.id == key)
        parts = card.prompt.segments
        identity = next((p.id for p in parts if isinstance(p, PromptText)), uuid4().hex)
        card.prompt.segments = [PromptText(id=identity, kind="text", text=text),
                                *(p for p in parts if isinstance(p, PromptReference))]
        card.prompt_basis = []
        records.pop(key, None)
        applied.append(key)
    row.delivery_snapshot = dict(row.delivery_snapshot, kept_prompts=records)
    return applied, kept


@_increment("apply_video_config", VideoConfigReceipt)
async def apply_video_config(db, chapter, plan_id, body):
    """生成卡与逐项依据同事务落盘，原交付快照不动。"""
    row = await _locked_plan(db, chapter, plan_id, body, paired=True)
    plan = detail(row)
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(plan.first_delivery.canvas_id, lock=True)
    if canvas.revision != body.canvas_revision:
        raise HTTPException(409, "画布已变化，请重新核对")
    document = _paired_document(canvas, chapter, plan_id)
    records = dict(row.delivery_snapshot.get("video_cards", {}))
    applied, proposal, preserved = await plan_video_config.apply_change(db, document, plan, records, body)
    if body.action == "keep":
        if body.prompts:
            raise HTTPException(409, "请分别确认保留配置和正文")
        row.delivery_snapshot = dict(row.delivery_snapshot, video_cards=records)
        await db.flush()
        return VideoConfigReceipt(canvas_id=canvas.id, canvas_revision=canvas.revision, kept=applied)
    if applied.actual.get("references") != applied.proposed.get("references"):
        await _replace_video_inputs(db, chapter, document, plan, proposal, body.card_id, preserved)
    prompts, _ = await _replace_text(db, chapter, row, document, plan, body.prompts) if body.prompts else ([], [])
    await _check_inputs(store, canvas, document, [body.card_id, *prompts])
    result = await _save_batch(row, store, canvas, document, [body.card_id, *prompts], applied)
    row.delivery_snapshot = dict(row.delivery_snapshot, video_cards=records)
    await db.flush()
    return VideoConfigReceipt(canvas_id=canvas.id, canvas_revision=result.revision, applied=applied, prompts=prompts)


def _existing_prompt(card, cards, prompt):
    """对照完整正文。仅复用相同原件和顺序的已绑定引用，不在正文确认中重配素材。"""
    parts = card.prompt.segments
    bindings = {b.id: getattr(cards.get(b.source.card_id), "file_id", None) for b in card.input_bindings}
    current = "".join(p.text if isinstance(p, PromptText) else
                      f"[{bindings.get(p.binding_id) or p.binding_id}]" if isinstance(p, PromptReference)
                      else f"[{p.command if p.kind == 'instruction' else p.requirement_id}]" for p in parts)
    files = [bindings.get(p.binding_id) for p in parts if isinstance(p, PromptReference)]
    if (files != [r.file_id for r in prompt.references] or
            any(not isinstance(p, (PromptText, PromptReference)) for p in parts) or
            any(b.input_port == "text" for b in card.input_bindings)):
        return current, "正文引用或指令已变化，请核对"
    return current, None


def _prompt_targets(document, plan, snapshot):
    """只列已交付位置的实际制作卡。同位置多卡须逐卡指定，正文不唯一时拒绝写入。"""
    cards = {card.id: card for card in document.cards}
    for key, basis in document.fixed_source.shot_basis.items():
        shot_id = basis.shot.id
        owner = cards.get(key)
        shot = next((s for s in plan.shots if s.id == shot_id), None)
        if not isinstance(owner, ShotDesignCard) or owner.shot_id != str(shot_id) or not shot:
            continue
        for link in owner.productions:
            card = cards.get(link.model_card_id)
            if not isinstance(card, (ImageModelCard, VideoModelCard)):
                continue
            rows = plan_video_config.video_positions(plan) if isinstance(card, VideoModelCard) else plan.still_positions
            matches = [r for r in rows if r.shot_id == shot_id and r.position.position_id == link.position_id]
            if len(matches) != 1:
                continue
            row = matches[0]
            if isinstance(card, VideoModelCard) and not plan_video_config.owns_position(owner, row):
                continue
            original = basis.video_positions if isinstance(card, VideoModelCard) else basis.still_positions
            if not any(r.approach_id == row.approach_id and r.position.position_id == link.position_id
                       and r.position.purpose == row.position.purpose
                       and (not isinstance(card, VideoModelCard) or same_segment(r, row)) for r in original):
                continue
            prompts = [p for p in plan.position_prompts if p.shot_id == shot_id and p.approach_id == row.approach_id
                       and p.position_id == link.position_id and p.purpose == row.position.purpose]
            if len(prompts) != 1:
                continue
            prompt = prompts[0]
            current = None
            blocked = snapshot.get("prompt_decisions", {}).get(card.id)
            if card.prompt.segments:
                current, blocked = _existing_prompt(card, cards, prompt)
                if not blocked and current == prompt.text + "".join(f"[{r.file_id}]" for r in prompt.references):
                    continue
            if not blocked:
                try:
                    if current is None or isinstance(card, VideoModelCard):
                        _check_prompt_inputs(card, cards, row)
                    _prompt(document, plan, shot, row, card, preview=True)
                    _prompt(document, plan, basis.shot, row, card, preview=True)
                except HTTPException as error:
                    blocked = error.detail
            target = PromptFillTarget(current=current, shot_card_id=key, card_id=card.id, position_id=link.position_id,
                                   text=prompt.text, references=prompt.references, blocked=blocked)
            target.retained = snapshot.get("kept_prompts", {}).get(card.id) == target.model_dump(mode="json")
            yield target, shot, row


def _check_prompt_inputs(card, cards, row):
    """视频按实际端口、主体、原件和顺序复用绑定。图片不覆盖已手调输入。"""
    if (not card.prompt.segments and card.prompt_basis) or any(b.input_port == "text" for b in card.input_bindings):
        raise HTTPException(409, "已有正文依据或文本输入，请核对")
    if isinstance(card, ImageModelCard):
        if card.input_bindings or row.source or row.file_id:
            raise HTTPException(409, "图片来源已变化，请核对")
        return
    expected = [(plan_video_config.image_port(image), image.file_id) for image in row.image_inputs]
    actual = [((b.input_port, b.subject_name), getattr(cards.get(b.source.card_id), "file_id", None))
              for b in card.input_bindings]
    if actual != expected or card.model_id != row.model_id:
        raise HTTPException(409, "视频模型、素材用途或输入顺序已变化，请核对")


async def review_prompt(db, chapter, plan_id):
    """返回可补入的空白位置和已有正文的整份差异。"""
    row = await read(db, chapter.id, plan_id)
    plan = detail(row)
    if not plan.first_delivery:
        raise HTTPException(409, "请先交付画布")
    canvas = await CanvasStore(db, chapter.project_id).get(plan.first_delivery.canvas_id)
    document = _paired_document(canvas, chapter, plan_id)
    targets = _prompt_targets(document, plan, row.delivery_snapshot)
    return PromptFillReview(revision=row.revision, canvas_id=canvas.id, canvas_revision=canvas.revision,
                            targets=[target for target, _, _ in targets])


@_increment("apply_prompt", PromptFillReceipt)
async def apply_prompt(db, chapter, plan_id, body):
    """按双修订复核空白及正式采用内容，只填入选定的生成卡。"""
    from app.services.studio.plan_references import require_plan_image

    row = await _locked_plan(db, chapter, plan_id, body, paired=True)
    plan = detail(row)
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(plan.first_delivery.canvas_id, lock=True)
    if canvas.revision != body.canvas_revision:
        raise HTTPException(409, "画布已变化，请重新核对")
    document = _paired_document(canvas, chapter, plan_id)
    targets = _prompt_targets(document, plan, row.delivery_snapshot)
    matches = [(t, shot, pos) for t, shot, pos in targets if t.card_id == body.card_id and t.position_id == body.position_id]
    if len(matches) != 1 or matches[0][0].blocked or matches[0][0].current is not None:
        raise HTTPException(409, "请核对正文、输入及生成卡归属")
    target, shot, position = matches[0]
    for ref in target.references:
        await require_plan_image(db, chapter, ref.file_id)
    card = next(c for c in document.cards if c.id == body.card_id)
    _prompt(document, plan, shot, position, card)
    await _check_inputs(store, canvas, document, [card.id])
    result = await _save_batch(row, store, canvas, document, [card.id])
    return PromptFillReceipt(canvas_id=canvas.id, canvas_revision=result.revision,
                             card_id=card.id, position_id=body.position_id)


async def _save_prompts(store, canvas, document):
    command = CanvasSave(request_id=uuid4().hex, expected_revision=canvas.revision,
                         document=document.model_dump(mode="json"))
    return await store.save_scene_application(
        canvas, command, store.command_digest(command.document), chapter_version=document.fixed_source.chapter_version,
        evidence=StoryboardSaveEvidence(scene_sources=fixed_source_state(document)))


@_increment("replace_prompts", PromptReplaceReceipt)
async def replace_prompts(db, chapter, plan_id, body):
    """同一画布修订原子确认。保留只记双方原文，采用整份替换且不沿用旧创作依据。"""
    row = await _locked_plan(db, chapter, plan_id, body, paired=True)
    plan = detail(row)
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(plan.first_delivery.canvas_id, lock=True)
    if canvas.revision != body.canvas_revision:
        raise HTTPException(409, "画布已变化，请重新核对")
    document = _paired_document(canvas, chapter, plan_id)
    applied, kept = await _replace_text(db, chapter, row, document, plan, body.choices)
    await _check_inputs(store, canvas, document, applied)
    revision = (await _save_batch(row, store, canvas, document, applied)).revision if applied else canvas.revision
    await db.flush()
    return PromptReplaceReceipt(canvas_id=canvas.id, canvas_revision=revision, applied=applied, kept=kept)


async def withdraw_shot(db, chapter, plan_id, body):
    """在正式方案和画布锁内复核失配、预览及运行，不级联删除生成卡。"""
    from app.models.generation_canvas import CanvasRun
    from app.schemas.studio.shooting_plans import ShotWithdrawal
    from app.services.generation_canvas.graph_edit import remove_card
    row = await _locked_plan(db, chapter, plan_id, body, paired=True)
    plan = detail(row)
    first = plan.first_delivery
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(first.canvas_id, lock=True)
    document = CanvasDocument.model_validate(canvas.document)
    fixed = document.fixed_source
    record = next((item for batch in [first, *plan.additions] for item in batch.added or [batch]
                   if item.card_id == body.card_id), None)
    conflict = HTTPException(409, "交付范围、画布或任务已变化，请重新核对撤下影响")
    if not record or not fixed or fixed.shooting_plan_id != plan_id or fixed.chapter_id != chapter.id:
        raise conflict
    previous = next((item for item in plan.withdrawals if item.card_id == body.card_id
                     and item.canvas_revision == body.canvas_revision + 1), None)
    if previous:
        return previous
    excluded = {item.id for scene in plan.structured_script.scenes if scene.id not in plan.shooting_order
                for item in scene.items}
    if any(shot.id == record.shot_id and not excluded.intersection(shot.item_ids) for shot in plan.shots):
        raise conflict
    card = next((c for c in document.cards if c.id == body.card_id), None)
    if (canvas.revision != body.canvas_revision or not isinstance(card, ShotDesignCard)
            or card.shot_id != str(record.shot_id) or any(edge.source_card == card.id for edge in document.edges)):
        raise conflict
    await store.require_idle(canvas)
    runs = (await db.execute(select(CanvasRun.id, CanvasRun.lifecycle).where(
        CanvasRun.canvas_id == canvas.id).with_for_update())).all()
    if any(state != "finished" for _, state in runs) or sorted(body.run_ids) != sorted(key for key, _ in runs):
        raise conflict
    positions = [*card.production_positions, *(p for alt in card.alternatives for p in alt.production_positions)]
    files = {source.file_id for position in positions for source in position.external_sources}
    files.update(p.selection.file_id for p in positions if p.selection)
    remove_card(document, card.id)
    document.display_titles.pop("card:" + card.id, None)
    saved = await store.save(canvas.id, CanvasSave(request_id=uuid4().hex, expected_revision=body.canvas_revision,
                                                  document=document.model_dump(mode="json")))
    decision = ShotWithdrawal(card_id=card.id, canvas_revision=saved["revision"],
                              model_ids=[item.model_card_id for item in card.productions], file_ids=sorted(files))
    row.delivery_snapshot = dict(row.delivery_snapshot, withdrawals=[
        *row.delivery_snapshot.get("withdrawals", []), decision.model_dump(mode="json")])
    return decision


def _delivery_target(document, key):
    """锁定本卡的输入与制作位置。后来的显示、选片与历史不属于本次修改。"""
    card = next((c for c in document.cards if c.id == key), None)
    if not isinstance(card, (ImageModelCard, VideoModelCard)):
        return None
    data = card.model_dump(mode="json")
    sources = {b.source.card_id for b in card.input_bindings}
    return {
        "fields": {field: data.get(field) for field in ("type", "model_id", "config", "prompt", "prompt_basis", "input_bindings")},
        "edges": [e.model_dump(mode="json") for e in document.edges if e.target_card == key],
        "order": document.input_order.get(key),
        "images": {c.id: c.file_id for c in document.cards if c.id in sources and isinstance(c, ImageContentCard)},
        "positions": [[owner.id, link.model_dump(mode="json")] for owner in document.cards
                      if isinstance(owner, ShotDesignCard) for link in owner.productions if link.model_card_id == key],
    }


async def _save_batch(row, store, canvas, document, keys, config=None):
    """仅为实际改变的制作目标留一批逆向记录，绝不回放旧整稿。"""
    before = CanvasDocument.model_validate(canvas.document)
    result = await _save_prompts(store, canvas, document)
    after = result.document
    changes = {}
    for key in dict.fromkeys(keys):
        prior, current = _delivery_target(before, key), _delivery_target(after, key)
        if prior != current:
            changes[key] = {"before": prior, "after": current}
    if changes:
        old = {c.id for c in before.cards}
        added = {c.id: c.model_dump(mode="json") for c in after.cards if c.id not in old}
        undo = {"revision": result.revision, "changes": changes, "added": added}
        if config:
            undo["config"] = config.card_id
            undo["fields"] = list(config.proposed)
        row.delivery_snapshot = dict(row.delivery_snapshot, undo=undo)
    return result


def _uses_card(value, card_id):
    """新增原图卡可能出现在连线、绑定、编组、标题或其他已保存决定里。"""
    if isinstance(value, dict):
        return card_id in value or any(_uses_card(child, card_id) for child in value.values())
    if isinstance(value, list):
        return any(_uses_card(child, card_id) for child in value)
    return value == card_id


async def _restore_target(store, chapter, canvas, document, key, change, added):
    """逐卡验证后续编辑、原件和输入能力。新增图卡已有其他使用时只解除本次连接。"""
    from app.services.studio.plan_references import require_plan_image
    from app.services.generation_canvas.document_save import prepare_document

    before, after = change["before"], change["after"]
    if _delivery_target(document, key) != after:
        raise HTTPException(409, "内容、制作位置或引用已变化")
    images = {c.id: c.file_id for c in document.cards if isinstance(c, ImageContentCard)}
    for source, file_id in before["images"].items():
        if not file_id or images.get(source) != file_id:
            raise HTTPException(409, "原图已变化或不可用")
        await require_plan_image(store.db, chapter, file_id)
    raw = document.model_dump(mode="json")
    card = next(c for c in raw["cards"] if c["id"] == key)
    for field, value in before["fields"].items():
        if value != after["fields"][field]:
            if value is None and field == "prompt_basis":
                card.pop(field, None)
            else:
                card[field] = value
    # 交付只追加候选边。原边、顺序和并行尝试始终保留。
    removed = {edge["id"] for edge in after["edges"] if edge not in before["edges"]}
    raw["edges"] = [edge for edge in raw["edges"] if edge["id"] not in removed]
    if before["order"] is None:
        raw["input_order"].pop(key, None)
    else:
        raw["input_order"][key] = before["order"]
    for source in added.keys() & after["images"].keys():
        if added[source] in raw["cards"]:
            rest = [c for c in raw["cards"] if c["id"] != source]
            if not _uses_card(dict(raw, cards=rest), source):
                raw["cards"] = rest
    checked = await prepare_document(store.db, chapter.project_id, canvas, raw, scene_sources=fixed_source_state(document))
    await _check_inputs(store, canvas, checked.document, [key])
    return checked.document


def _design_value(document, key, field):
    """按镜头身份记录本次改动字段，不复制整张卡或文档。"""
    card = next((c for c in document.cards if c.id == key and isinstance(c, ShotDesignCard)), None)
    basis = document.fixed_source.shot_basis.get(key)
    if not card or not basis or card.shot_id != str(basis.shot.id):
        return None
    if field == "continuity":
        value = basis.model_dump(mode="json", include={
            "shot": {"source_ranges", "beats", "staging"}, "timing": True, "initial_continuity": True,
            "appearances": True})
    elif field == "camera":
        value = card.design_requirements.get("cinematography")
    else:
        value = getattr(card, _DESIGN_FIELDS[field]).model_dump(mode="json")
    return {"shot": card.shot_id, "value": value}


def _previous_basis(basis, value):
    raw = basis.model_dump(mode="json", exclude={"timing", "initial_continuity"})
    for name in ("source_ranges", "beats", "staging"):
        raw["shot"].pop(name, None)
    raw["shot"].update(value["shot"])
    if "appearances" in value:
        raw.pop("appearances", None)
    return DeliveredShotBasis.model_validate(dict(value, **raw))


async def _restore_continuity(db, chapter, document, linked, cards):
    """先核对整组的当前值和原件。任何一处失效都不写半组。"""
    fixed = document.fixed_source
    previous = {}
    for key, change in linked.items():
        current = _design_value(document, key, "continuity")
        expected = change["after"]
        if current and "appearances" not in expected["value"]:
            # 旧批次未记录选角，不能用它覆盖现有选角。
            current["value"].pop("appearances", None)
        if current != expected:
            return "镜头设计或配套关系已变化"
        previous[key] = _previous_basis(fixed.shot_basis[key], change["before"]["value"])
    try:
        await _check_images(db, chapter, fixed.model_copy(update={"shot_basis": previous}),
                            [(None, basis.shot, cards[key]) for key, basis in previous.items()])
    except HTTPException as error:
        if error.status_code != 409:
            raise
        return error.detail
    fixed.shot_basis.update(previous)
    return None


async def _restore_designs(db, chapter, document, designs, restored, skipped):
    """配套声画整组恢复。独立字段只在仍为交付值时撤销，不回滚同卡的其他编辑。"""
    cards = {c.id: c for c in document.cards}
    linked = {key: fields["continuity"] for key, fields in designs.items() if "continuity" in fields}
    if linked:
        reason = await _restore_continuity(db, chapter, document, linked, cards)
        if reason:
            skipped.extend(f"{key} · {reason}" for key in linked)
        else:
            restored.extend(linked)
    for key, fields in designs.items():
        for field, change in fields.items():
            if field == "continuity":
                continue
            if _design_value(document, key, field) != change["after"]:
                skipped.append(f"{key} · 镜头设计或配套关系已变化")
                continue
            value = change["before"]["value"]
            card = cards[key]
            if field == "camera":
                if value is None:
                    card.design_requirements.pop("cinematography", None)
                else:
                    card.design_requirements["cinematography"] = value
            else:
                setattr(card, _DESIGN_FIELDS[field], ReferenceDesignField.model_validate(value))
            if key not in restored:
                restored.append(key)


async def _restore_dynamic(store, canvas, document, batch, restored, skipped):
    """逐镜撤销局部覆盖。原来继承共同值时只解除覆盖，不能把旧共同值写回画布。"""
    role = batch["role"]
    for key, change in batch["shots"].items():
        local = document.dynamic_requirements.get(key, {})
        before = change["before"]
        if (local.get(role) != batch["after"] or _dynamic_inputs(document, key, role) != change["inputs"]
                or (before is None and document.design_requirements.get(role) != batch["common"])):
            skipped.append(f"{key} · 动态文字或使用范围已变化")
            continue
        if before is None:
            del local[role]
        else:
            local[role] = before
        try:
            await _check_inputs(store, canvas, document, change["inputs"])
        except HTTPException as error:
            if error.status_code not in (404, 409, 422):
                raise
            local[role] = batch["after"]
            skipped.append(f"{key} · {error.detail}")
            continue
        if not local:
            del document.dynamic_requirements[key]
        restored.append(key)


async def undo_delivery(db, chapter, plan_id, canvas_id, canvas_revision, delivery_revision):
    """同事务消费对应批次。仅将可恢复卡写为新修订，不改变方案和历史。"""
    row = await db.get(ShootingPlan, (chapter.id, plan_id), with_for_update=True)
    if not row or not row.first_delivery or row.first_delivery["canvas_id"] != canvas_id:
        raise HTTPException(409, "请重新核对交付画布")
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.get(canvas_id, lock=True)
    document = _paired_document(canvas, chapter, plan_id)
    undo = row.delivery_snapshot.get("undo", {})
    if canvas.revision != canvas_revision or undo.get("revision") != delivery_revision:
        raise HTTPException(409, "画布或交付批次已变化，请重新核对")
    restored, skipped = [], []
    if dynamic := undo.get("dynamic"):
        await _restore_dynamic(store, canvas, document, dynamic, restored, skipped)
    await _restore_designs(db, chapter, document, undo.get("designs", {}), restored, skipped)
    for key, change in undo["changes"].items():
        try:
            document = await _restore_target(store, chapter, canvas, document, key, change, undo["added"])
        except HTTPException as exc:
            if exc.status_code not in (404, 409, 422):
                raise
            reason = exc.detail.get("message") if isinstance(exc.detail, dict) else exc.detail
            skipped.append(f"{key} · {reason}")
        else:
            restored.append(key)
    if not restored:
        raise HTTPException(409, "无法安全撤销：" + "；".join(skipped))
    result = await _save_prompts(store, canvas, document)
    snapshot = dict(row.delivery_snapshot)
    snapshot.pop("undo")
    if undo.get("config") in restored:
        # 上次实际采用值留作三方比较；只有明确撤销过的字段需要重新对照实值。
        records = dict(snapshot["video_cards"])
        owner = undo["config"]
        records[owner] = dict(records[owner], undone=undo["fields"])
        snapshot["video_cards"] = records
    row.delivery_snapshot = snapshot
    await db.flush()
    return DeliveryUndoReceipt(canvas_id=canvas_id, canvas_revision=result.revision, restored=restored, skipped=skipped)
