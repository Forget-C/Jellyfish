"""在同一章锁和事务内建立首交画布、整稿依据与正式对应。"""
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException

from app.models.studio_projects import ShootingPlan
from app.schemas.generation_canvas import CanvasDocument, CanvasFixedSource, CanvasSave, CreativeBasisCard, DeliveredShotBasis, ShotDesignCard
from app.schemas.structured_script import ScriptHeader
from app.schemas.studio.shooting_plans import FirstDeliveryReceipt, FirstDeliveryRequest
from app.services.chapters.canvases import DELIVERY_RECEIPT
from app.services.chapters.plan_editor import require_editor
from app.services.chapters.shooting_plans import detail
from app.services.generation_canvas.store import CanvasStore, SceneCanvasSeed


def _shot_card(plan, body):
    """只承接已核对的单镜纯文字范围，不能把未接通的制作位置静默丢弃。"""
    script = plan.structured_script
    proof = script.conversion
    pending = (proof and (proof.pending_participants or proof.fact_waits)) or any(
        edit.pending for edit in script.recipient_edits)
    confirmed = script.identity_basis and script.identity_basis.status == "confirmed"
    one_scene = (len(script.scenes) == 1 and script.scenes[0].id == body.scene_id
                 and plan.shooting_order == [body.scene_id])
    one_shot = len(plan.shots) == 1 and plan.shots[0].id == body.shot_id and not plan.shots[0].staging
    planned = plan.video_positions or plan.still_positions or plan.alternatives
    if not all((confirmed, one_scene, one_shot)) or pending or plan.shot_issues or planned:
        raise HTTPException(409, "请重新核对本次交付的文字镜头和场次")
    shot = plan.shots[0]
    camera = plan.direction and plan.direction.camera.get(body.scene_id)
    decision = next((d for d in plan.shot_designs.get(str(shot.id), []) if d.part == "camera"), None)
    if decision and decision.status not in (None, "here"):
        camera = None
    technique = f"{camera.text}\n{shot.technique}" if camera else shot.technique

    def field(text):
        return {"text": text, "authorship": "user"} if text else {}

    return ShotDesignCard(
        id=uuid4().hex, name="镜头 1", shot_id=str(shot.id), source_locator=plan.name,
        narrative_role=field(shot.intent), visible_result=field(shot.picture),
        sound=field(shot.sound), estimated_duration=field(f"{shot.duration:g} 秒"),
        design_requirements={"cinematography": technique},
    )


def _shot_basis(plan, shot, scene):
    """保留原决定供对照，只收录实际关联的位置。"""
    targets = {scene.id, *shot.item_ids}
    direction = plan.direction
    requirements = plan.requirements
    if requirements:
        timings = {k: v for k, v in requirements.timings.items() if not k or k in targets}
        requirements = requirements.model_copy(update={"timings": timings})
    return DeliveredShotBasis(
        scene=ScriptHeader(**scene.model_dump(include=set(ScriptHeader.model_fields))),
        scene_number=plan.structured_script.scenes.index(scene) + 1,
        items={item.id: item.text for item in scene.items if item.id in targets},
        shot=shot, requirements=requirements, designs=plan.shot_designs.get(str(shot.id), []),
        continuity=[n for n in direction.continuity if n.edge.target in targets] if direction else [],
        carry=[n for n in direction.carry if n.target in targets] if direction else [],
    )


async def deliver(db, chapter, plan_id: str, body: FirstDeliveryRequest) -> FirstDeliveryReceipt:
    """调用方已锁章。先核对方案版本，再从原方案取整稿，不能读取后来替换的章节正文。"""
    row = await db.get(ShootingPlan, (chapter.id, plan_id), with_for_update=True)
    if not row:
        raise HTTPException(404, "找不到该拍摄方案")
    require_editor(db, row, body.edit_token)
    if row.first_delivery or row.revision != body.revision or row.basis_version != body.basis_version:
        raise HTTPException(409, "方案或交付状态已变化，请重新核对")
    plan = detail(row)
    card = _shot_card(plan, body)
    text = plan.structured_script.source_text
    basis = CreativeBasisCard(id=uuid4().hex, text=text, selection_start=0, selection_end=len(text),
                              source_locator=plan.name)
    fixed = CanvasFixedSource(card_id=basis.id, chapter_id=chapter.id, whole_chapter=True,
                               shot_basis={card.id: _shot_basis(plan, plan.shots[0], plan.structured_script.scenes[0])},
                               chapter_version=sha256(text.encode()).hexdigest(), shooting_plan_id=plan_id)
    store = CanvasStore(db, chapter.project_id)
    canvas = await store.create(chapter.allocate_canvas_name(), scene=SceneCanvasSeed(
        sequence_id=None, basis=basis, fixed_source=fixed))
    document = CanvasDocument.model_validate(canvas.document)
    document.cards.append(card)
    result = await store.save(canvas.id, CanvasSave(request_id="plan-first-shot", expected_revision=0,
                                                   document=document.model_dump(mode="json")))
    receipt = FirstDeliveryReceipt(
        chapter_id=chapter.id, plan_id=plan_id, revision=plan.revision, basis_version=plan.basis_version,
        scene_id=body.scene_id, shot_id=body.shot_id, canvas_id=canvas.id, canvas_revision=result["revision"],
        card_id=card.id,
    )
    saved = receipt.model_dump(mode="json")
    await store.record_save_receipt(canvas.id, DELIVERY_RECEIPT, store.command_digest(saved), saved)
    row.delivery_snapshot = {"receipt": saved, "plan": plan.model_dump(mode="json"), "card": card.model_dump(mode="json")}
    await db.flush()
    return receipt
