"""定妆照首图和追加。准备状态不创建可选图片，任务只发布到受理时绑定的套别。"""
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.asset_prompts import AssetPromptAudit, AssetPromptOptions
from app.core.contracts.generation import (
    GenerationCommand, GenerationSubmitRequest, GenerationTarget, ImageGenerationOperationInput,
)
from app.core.contracts.task import TASK_STATUS_EVENT
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.models.studio import FileUsage
from app.models.task import Task, TaskEvent, TaskOutput
from app.schemas.studio.character_looks import GenerateLook, LookRegenerationPreview, LookGenerationRead, LookTaskBasis, LookTaskRead
from app.schemas.task import TaskCreatedRead
from app.services.generation.gate import GenerationEntityGate
from app.services.generation.submission import GenerationSubmitter
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.character_looks import list_looks, look_actor_snapshot, read_look, require_character
from app.services.studio.entity_specs import entity_spec
from app.services.studio.files import require_available_file
from app.services.studio.generation.asset_image.draft_preview import render_draft_preview, validate_preview_model
from app.services.studio.person_receipts import claim_person_request
from app.services.studio.resource_references import validate_resource_references
from app.services.task_visibility import TARGET_COLUMNS, TaskRead, task_read, task_reads
from app.services.task_service import SUBMISSION_UNKNOWN, require_task_access, require_task_initiator


def _generation_inputs(snapshot, file_id=None):
    """从已获准查看的私有任务中投影图片依据，排除执行配置。"""
    audit = snapshot.get("asset_prompt_audit") or {}
    return LookGenerationRead(
        look_image_id=audit.get("look_image_id"), actual_actor=audit.get("actual_actor"), references=snapshot.get("asset_references") or [],
        supplement_sources=(snapshot.get("asset_image_request") or {}).get("supplement_sources", []),
        reference_names=(snapshot.get("asset_image_request") or {}).get("reference_names", {}),
        execution_prompt=snapshot["execution_prompt"], model_name=snapshot["model_name"],
        file_id=file_id,
    )


async def private_look_bases(db, task_ids):
    """仅接收已通过任务私有读取检查的定妆照任务，避免暴露执行配置。"""
    rows = await db.execute(select(Task.id, Task.target_id, Task.input_snapshot).where(Task.id.in_(task_ids)))
    for task_id, look_id, snapshot in rows:
        receipt = snapshot.get("asset_image_request") or {}
        audit = snapshot.get("asset_prompt_audit") or {}
        yield task_id, LookTaskBasis(
            **_generation_inputs(snapshot).model_dump(),
            character_id=snapshot["target_parent_id"], look_id=look_id, view_angle=snapshot["look_angle"],
            character_name=receipt.get("character_name"), look_name=receipt.get("look_name"),
            action=receipt.get("action"), instructions=receipt.get("instructions", {}),
            count=(snapshot.get("operation_input") or {}).get("count"),
            reference_file_ids=audit.get("reference_file_ids", []),
        )


def _archive_action(row, saving, successors):
    if row.status != "failed" or row.file_id or row.cancel_requested_at or row.id in successors:
        return None
    if row.error_code in {"archive_expired", "archive_missing"}:
        return "unavailable"
    if row.id in saving:
        return "check_storage"
    if row.input_snapshot.get("archive_source") or (row.remote_status == "succeeded" and row.provider_task_id):
        return "retrieve"
    return None


async def generation_looks(db, character_id):
    """管理列表额外返回准备中的套和任务回执。默认查询仍只返回可用图片。"""
    # READ COMMITTED 下，不能让交付在成员和任务两次读取之间提交。
    role = await require_character(db, character_id, write=False, stable_read=True)
    looks = {item.id: item for item in await list_looks(db, character_id)}
    pending = await db.scalars(select(CharacterLook).where(
        CharacterLook.character_id == character_id, CharacterLook.awaiting_first_image.is_(True)))
    for look in pending:
        looks[look.id] = read_look(look)
    if looks:
        rows = await db.execute(select(
            *TARGET_COLUMNS, Task.status, Task.input_snapshot["look_angle"].as_string().label("angle"),
            Task.remote_status, Task.provider_task_id, Task.error_code, Task.cancel_requested_at, Task.retry_of_task_id,
            TaskOutput.delivery_status, TaskOutput.file_id, Task.error_message, Task.input_snapshot,
        ).outerjoin(TaskOutput, (TaskOutput.task_id == Task.id) & (TaskOutput.ordinal == 0)).where(
            Task.target_type == "character_look_image_slot", Task.target_id.in_(looks),
            Task.input_snapshot["target_parent_id"].as_string() == role.id,
            Task.project_id == role.project_id, Task.target_removed.is_(False),
        ).order_by(Task.created_at.desc(), Task.id.desc()))
        history = rows.all()
        reads = await task_reads(db, history)
        # 同步回复没有远端号，仅在进入保存阶段后才允许尝试查找留存原件。
        direct = [row.id for row in history if row.status == "failed" and not row.provider_task_id]
        saving = set(await db.scalars(select(TaskEvent.task_id).where(
            TaskEvent.task_id.in_(direct), TaskEvent.type == TASK_STATUS_EVENT,
            TaskEvent.payload["stage"].as_string() == "saving",
        ))) if direct else set()
        successors = {row.retry_of_task_id: row.id for row in history
                      if row.input_snapshot.get("archive_source") and reads.get(row.id) == TaskRead.PRIVATE}
        for row in history:
            if row.id not in reads:
                continue
            status, delivery = row.status, row.delivery_status
            private = reads[row.id] == TaskRead.PRIVATE
            file_id = row.file_id if delivery == "published" else None
            looks[row.target_id].tasks.append(LookTaskRead(
                task_id=row.id, view_angle=row.angle, status=status, delivery_status=delivery,
                archived_file_id=row.file_id if private and not row.cancel_requested_at
                and status in {"succeeded", "failed"} and delivery != "skipped" else None,
                submission_unknown=private and row.error_code == SUBMISSION_UNKNOWN,
                archive_successor=successors.get(row.id) if private else None,
                archive_source=row.input_snapshot.get("archive_source") if private else None,
                archive_action=_archive_action(row, saving, successors) if private else None,
                error=row.error_message if private else None,
                generation=_generation_inputs(row.input_snapshot, file_id) if private else None))
    return list(looks.values())


async def prepare_look(db, character_id, body):
    """使用独立建套回执，模型不可用或提交失败时仍能继续。"""
    role = await require_character(db, character_id, write=True)
    digest = sha256(("prepare:" + body.name).encode()).hexdigest()
    _, replay = await claim_person_request(db, str(body.request_id), "prepare_look", character_id, digest)
    look = await db.scalar(select(CharacterLook).where(
        CharacterLook.character_id == role.id, CharacterLook.request_id == str(body.request_id)).with_for_update())
    if replay and not look:
        raise HTTPException(409, "原套已不可用，请重新核对")
    if not look:
        look = CharacterLook(id=str(uuid4()), character_id=role.id, name=body.name,
                             request_id=str(body.request_id), fingerprint=digest, awaiting_first_image=True)
        db.add(look)
        await db.flush()
    if look.fingerprint == digest:
        for current in await generation_looks(db, role.id):
            if current.id == look.id:
                return current
    raise HTTPException(409, "建套请求内容已变更或原套已不可用，请重新核对")


async def require_generation_look(db, character_id, look_id):
    """锁定真实归属；已移除最后一张图片的旧套不能恢复。"""
    role = await require_character(db, character_id, write=True)
    await require_asset_scope(db, role.project_id, "execute")
    look = await db.get(CharacterLook, look_id, with_for_update=True, populate_existing=True)
    if not look or look.id != look_id or look.character_id != role.id:
        raise HTTPException(404, "当前角色下找不到该定妆照")
    if not look.awaiting_first_image and not any(item.id == look_id for item in await list_looks(db, role.id)):
        raise HTTPException(409, "定妆照已不可用")
    return role, look


async def _check_supplement(db, look, body):
    """角色已锁定。成员移除后原文件仍可能存在，不能只校验文件可读。"""
    if not look.awaiting_first_image and body.mode != "edit" and "actual_actor_id" not in body.model_fields_set:
        raise HTTPException(422, "请选择本次演员或明确留空")
    await _check_sources(db, look.id, body.supplement_sources, body.references or [], body.mode == "edit")


async def _check_sources(db, look_id, sources, refs, editing):
    """受理、交付和补交均按顺序核对所选成员、文件与实际人选。"""
    if not sources:
        return
    ids = [source.image_id for source in sources]
    if editing or len(ids) != len(set(ids)) or len(refs) < len(ids):
        raise HTTPException(422, "请重新选择补图来源")
    images = {row.id: row for row in await db.scalars(select(CharacterLookImage).where(
        CharacterLookImage.look_id == look_id, CharacterLookImage.id.in_(ids)).with_for_update())}
    for source, ref in zip(sources, refs):
        image = images.get(source.image_id)
        if (not image or ref.role != "design" or ref.source_kind or ref.file_id != image.file_id
                or (image.actual_actor or {}).get("id") != source.actor_id):
            raise HTTPException(409, "补图来源已变化，请重新核对")


async def _generation_actor(db, role, body):
    """预览已核对原件、归属与视角。局改沿用成员快照，不采纳另外指定的人选。"""
    if body.mode != "edit":
        return await look_actor_snapshot(db, role, body.actual_actor_id) if body.actual_actor_id else None
    source = await db.get(CharacterLookImage, body.look_image_id, with_for_update=True, populate_existing=True)
    if not source or (source.actual_actor or {}).get("id") != body.actual_actor_id:
        raise HTTPException(409, "局部修改人选与原图不符，请重新核对")
    return source.actual_actor


async def regenerate_look(db, character_id, look_id, task_id, mode, confirmation=None):
    """从私有任务重建固定输入。没有确认回执时只预览，不进入任务写入。"""
    task = await db.get(Task, task_id)
    if (not task or task.id != task_id or task.target_type != "character_look_image_slot"
            or await task_read(db, task_id) != TaskRead.PRIVATE):
        raise HTTPException(404, "找不到对应的定妆照任务")
    if task.target_id != look_id or task.input_snapshot["target_parent_id"] != character_id:
        raise HTTPException(404, "找不到对应的定妆照任务")
    await require_task_access(db, task.project_id, task_id=task_id)
    snapshot = task.input_snapshot
    receipt = snapshot.get("asset_image_request") or {}
    if task.status != ("failed" if mode == "retry" else "succeeded") or task.target_removed or "instructions" not in receipt:
        raise HTTPException(409, "请先查回原结果或重新选择制作依据")
    audit = AssetPromptAudit.model_validate(snapshot["asset_prompt_audit"])
    # 本次演员、角色和造型建议合存于附加要求，不从原文猜测最新设定。
    instructions = dict(receipt["instructions"])
    if mode == "latest":
        for key in ("style", "visual_style", "additional_instruction"):
            instructions.pop(key, None)
    body = GenerateLook(
        **instructions, request_id=confirmation.request_id if confirmation else uuid4(),
        expected_render_id=confirmation.render_id if confirmation else None,
        model_id=snapshot["model_id"], view_angle=snapshot["look_angle"],
        actual_actor_id=audit.actual_actor.id if audit.actual_actor else None,
        mode="edit" if audit.look_image_id else "generate", look_image_id=audit.look_image_id,
        references=snapshot.get("asset_references") or [], supplement_sources=receipt.get("supplement_sources", []),
        in_place_trial=receipt.get("action") == "trial")
    return await submit_look(db, character_id, look_id, body, source=task, mode=mode)


async def _regeneration_audit(db, source, body, media, current):
    """保留原文字及模板版本。按当前资格核对每个文件、用途和模型，禁止替代。"""
    snapshot = source.input_snapshot
    audit = current or AssetPromptAudit.model_validate(snapshot["asset_prompt_audit"])
    config = await validate_preview_model(db, body.model_id, media, audit.execution_prompt,
                                          look_angle=body.view_angle, references=body.references)
    if (config["model_name"] != snapshot["model_name"] or config["provider_id"] != source.provider_id
            or any(config[key] != (snapshot.get("execution_config") or {}).get(key)
                   for key in ("model_params", "provider_key", "runtime_model_id"))
            or audit.reference_file_ids != [ref.file_id for ref in media.references]
            or ImageGenerationOperationInput.model_validate(snapshot["operation_input"]) != ImageGenerationOperationInput()):
        raise HTTPException(409, "原模型、参数或参考图已变化，请重新选择")
    return audit


async def submit_look(db, character_id, look_id, body, *, source=None, mode=None):
    """重放先找回原任务。再生和普通提交共用授权、来源核验与入队。"""
    role, look = await require_generation_look(db, character_id, look_id)
    regeneration_key = f"{source.id}:{mode}:" if source else ""
    digest = sha256((regeneration_key + body.model_dump_json()).encode()).hexdigest()
    # 旧任务没有人物回执，同号可能已在多名角色下分别受理。先查本目标的原任务，
    # 其他目标的同号任务仅用于拒绝改投，不能把历史回放绑定到任意一份旧回执。
    existing = await db.scalar(select(Task).where(
        Task.target_type == "character_look_image_slot", Task.retry_of_task_id.is_(None),
        Task.input_snapshot["asset_image_request"]["id"].as_string() == str(body.request_id),
    ).order_by((Task.target_id == look.id).desc()).limit(1))
    if existing:
        if existing.project_id != role.project_id or existing.input_snapshot["target_parent_id"] != role.id:
            raise HTTPException(409, "该提交标识已用于其他目标")
        require_task_initiator(db, existing)
        await require_task_access(db, role.project_id, task_id=existing.id)
        if existing.target_id != look.id or existing.input_snapshot["asset_image_request"]["digest"] != digest:
            raise HTTPException(409, "任务请求已变化，请重新核对")
        return TaskCreatedRead(task_id=existing.id, status=existing.status, reused=True)
    replay = False
    if not source or body.expected_render_id:
        # 新提交用租户唯一键仲裁不同角色写锁之间的竞争。
        _, replay = await claim_person_request(db, f"look-generate:{body.request_id}", role.project_id, role.id, look.id, digest)
    if replay:
        raise HTTPException(409, "原任务已不可用，请重新核对")
    if mode == "retry":
        # 复用界面同一任务投影，排除可恢复归档、待补交和已有后续任务的角度。
        current = next(item for item in await generation_looks(db, role.id) if item.id == look.id)
        latest = next((item for item in current.tasks if item.view_angle == body.view_angle), None)
        if not latest or latest.task_id != source.id or latest.submission_unknown or source.cancel_requested_at:
            raise HTTPException(409, "请先查回原任务并核对执行状态")
        if latest.archive_action or latest.archive_successor or latest.archived_file_id:
            raise HTTPException(409, "请先查回原任务并核对交付状态")
    # 新人重制首图和明确的原套试做均核对新人档案照，普通补图不推断重制意图。
    remake = (look.derived_from or {}).get("remake_actor_id") if look.awaiting_first_image else None
    if body.in_place_trial:
        if look.awaiting_first_image or body.mode != "generate" or not body.actual_actor_id:
            raise HTTPException(422, "请确认原套及试做演员")
        remake = body.actual_actor_id
    if remake:
        identity = [ref for ref in body.references or [] if ref.role == "identity"]
        if body.actual_actor_id != remake or not identity or any(
                ref.source_kind != "actor" or ref.source_id != remake or not ref.source_image_id for ref in identity):
            raise HTTPException(422, "请确认新人及其档案照")
    await _check_supplement(db, look, body)
    resource = {key: getattr(role, key) for key in ("id", "name", "description", "style", "visual_style", "project_id")
                if getattr(role, key) is not None}
    options = AssetPromptOptions.model_validate(body.model_dump(include=set(AssetPromptOptions.model_fields)))
    preview = await render_draft_preview(db, entity_type="character", resource=resource, view_angle=body.view_angle,
                                         look_id=look.id, look_image_id=body.look_image_id, model_id=body.model_id,
                                         look_decision=body, options=options)
    if not source and body.expected_render_id and body.expected_render_id != preview.render_id:
        raise HTTPException(409, "生成输入已变化，请重新预览并核对")
    media = preview.recommended_media
    actor = await _generation_actor(db, role, body)
    audit = AssetPromptAudit(look_image_id=body.look_image_id, actual_actor=actor, render_id=preview.render_id, template_id=preview.template_id,
        template_version=preview.template_version, variables=preview.variables_snapshot,
        execution_prompt=preview.execution_prompt, reference_file_ids=[ref.file_id for ref in media.references])
    if source:
        audit = await _regeneration_audit(db, source, body, media, audit if mode == "latest" else None)
    command = GenerationCommand(modality="image", operation="image_generation", delivery="async_polling",
        target=GenerationTarget(kind="asset_image_slot", asset_type="character", entity_id=role.id,
                                slot_id=look.id, look_angle=body.view_angle),
        request=GenerationSubmitRequest(model_id=body.model_id, execution_prompt=audit.execution_prompt,
            media=media, operation_input=ImageGenerationOperationInput(), asset_prompt_audit=audit,
            asset_references=options.references))
    # 名称只供任务私有历史展示，不接受客户端填写，不参与去重和来源授权。
    names = {}
    for kind, source_id in sorted({(ref.source_kind, ref.source_id) for ref in options.references or [] if ref.source_kind}):
        resource_row = await db.get(entity_spec(kind).model, source_id, with_for_update=True, populate_existing=True)
        if resource_row is None:
            raise HTTPException(409, "参考来源对象不存在")
        names[f"{kind}:{source_id}"] = resource_row.name
    action = "create" if look.awaiting_first_image else "append"
    if remake:
        action = "trial" if body.in_place_trial else "remake"
    elif body.mode == "edit":
        action = "edit"
    if mode == "retry":
        action = source.input_snapshot["asset_image_request"]["action"]
    instructions = options.model_dump(mode="json", exclude={"references", "mode"}, exclude_none=True)
    instructions = {key: text for key, text in instructions.items() if text}
    if source:
        basis = LookTaskBasis(
            character_id=role.id, look_id=look.id, character_name=role.name, look_name=look.name,
            actual_actor=audit.actual_actor, action=action, view_angle=body.view_angle, look_image_id=body.look_image_id,
            references=options.references, reference_names=names, supplement_sources=body.supplement_sources,
            execution_prompt=audit.execution_prompt, reference_file_ids=audit.reference_file_ids,
            model_name=source.input_snapshot["model_name"], count=1,
            instructions=instructions)
        render_id = sha256((regeneration_key + preview.render_id + basis.model_dump_json()).encode()).hexdigest()
        if not body.expected_render_id:
            return LookRegenerationPreview(basis=basis, render_id=render_id)
        if render_id != body.expected_render_id:
            raise HTTPException(409, "生成输入已变化，请重新预览并核对")
    accepted = await GenerationSubmitter(entity_gate=GenerationEntityGate()).submit_async(
        db, command, receipt={"id": str(body.request_id), "digest": digest, "reference_names": names,
                              "character_name": role.name, "look_name": look.name, "action": action,
                              "instructions": instructions,
                              "supplement_sources": [item.model_dump() for item in body.supplement_sources]})
    return TaskCreatedRead(task_id=accepted.task_id, status=accepted.status)


async def _validate_look_inputs(db, role, snapshot):
    """只核对受理时的依据，不读取后来保存的长期参考和当前选角。"""
    audit = snapshot.asset_prompt_audit
    target = snapshot.canonical_target
    refs = [ref.model_dump(exclude_none=True) for ref in snapshot.asset_references or []]
    await _check_sources(db, target.slot_id, snapshot.supplement_sources, snapshot.asset_references or [],
                         audit and audit.look_image_id)
    if audit and audit.look_image_id:
        source = await db.get(CharacterLookImage, audit.look_image_id, with_for_update=True, populate_existing=True)
        if (not source or source.look_id != target.slot_id or source.view_angle != target.look_angle
                or refs != [{"file_id": source.file_id, "role": "design"}]):
            raise HTTPException(409, "局部修改原图已变化")
    if audit and audit.actual_actor:
        await look_actor_snapshot(db, role, audit.actual_actor.id)
    await validate_resource_references(db, "character", role.project_id, refs, saving=True, for_look=True)


async def publish_look_image(db, snapshot, file_id, *, adoption=None):
    """验证实际文件后新增成员，锁内只补空缺选择。"""
    target = snapshot.canonical_target
    actor = snapshot.asset_prompt_audit.actual_actor if snapshot.asset_prompt_audit else None
    role, look = await require_generation_look(db, target.entity_id, target.slot_id)
    try:
        await _validate_look_inputs(db, role, snapshot)
    except HTTPException as exc:
        if exc.status_code not in (400, 404, 409, 410, 422):
            raise
        return False
    if adoption:
        if adoption.target_look_id == target.slot_id:
            raise HTTPException(409, "请选择另一套定妆照")
        role, look = await require_generation_look(db, role.id, adoption.target_look_id)
        if look.awaiting_first_image and (look.derived_from or {}).get("remake_actor_id"):
            raise HTTPException(409, "请先完成新人重制")
    file = await require_available_file(db, file_id=file_id, expected_type="image")
    images = (await db.scalars(select(CharacterLookImage).where(
        CharacterLookImage.look_id == look.id).with_for_update())).all()
    if adoption and any(image.file_id == file.id for image in images):
        raise HTTPException(409, "该套已使用这张图片")
    member = CharacterLookImage(id=str(uuid4()), look_id=look.id, file_id=file.id, view_angle=target.look_angle,
        actual_actor=actor.model_dump() if actor else None, source="adopted" if adoption else "generation",
        is_primary=not any(row.is_primary for row in images),
        is_view_default=not any(row.is_view_default and row.view_angle == target.look_angle for row in images))
    look.awaiting_first_image = False
    db.add(member)
    db.add(FileUsage(file_id=file.id, project_id=role.project_id, usage_kind="character_look", source_ref=member.id))
    await db.flush()
    return True


async def adopt_look_output(db, character_id, look_id, task_id, body):
    """持有原任务锁后重新核对原件与两套权限，仅追加新成员及其文件使用。"""
    from app.core.contracts.storage import StorageFailure
    from app.core.integrations.media_provider import ProviderDataError
    from app.services.generation.media_execution import load_media_inputs, prepare_portrait_files
    from app.services.studio.appearance_receipts import archive_basis
    from app.services.studio.portrait_delivery import portrait_delivery_basis

    basis = (character_id, look_id, body.file_id)
    async with db.access.session() as reader:
        await portrait_delivery_basis(reader, task_id, lock=False, look=basis)
    try:
        verify = await prepare_portrait_files(db.access, task_id)
        task, output = await portrait_delivery_basis(db, task_id, lock=True, look=basis)
        if task.input_snapshot.get("archive_source"):
            await archive_basis(db, task)
        snapshot, _ = await load_media_inputs(db, task)
        if not await verify(db, task):
            raise HTTPException(409, "原参考图不可用")
        _, replay = await claim_person_request(db, f"look-adopt:{body.request_id}", task_id, basis, body.target_look_id)
        if replay:
            await require_generation_look(db, character_id, body.target_look_id)
            return
        if not await publish_look_image(db, snapshot, output.file_id, adoption=body):
            raise HTTPException(409, "原目标或参考图不可用，请重新核对")
    except (ProviderDataError, StorageFailure) as error:
        raise HTTPException(409, "原目标、参考图或归档图片不可用，请重新核对") from error
