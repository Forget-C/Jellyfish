"""单模型规划与受理：固定当前模型及实际引用的输入。"""
from fastapi import HTTPException

from app.core.contracts.storage import StoredFileMissing
from app.schemas.generation_canvas import CanvasDiagnostic, CanvasDocument
from app.services.studio.files import require_available_file
from app.services.generation_canvas.output_resolution import CanvasOutputContext, prompt_references
from app.services.generation_canvas.reference_rules import storyboard_reference_warnings


async def _media_problem(db, file_id, modality, verified=None):
    """先核权再读原件元数据。存储未配置或请求失败时不签发运行凭证。"""
    missing = ('OUTPUT_MISSING', '引用文件不可用，请恢复原文件或重新选择素材')
    try:
        file = await require_available_file(db, file_id=file_id, expected_type=modality, lock=False)
    except HTTPException:
        return missing
    try:
        info = await db.access.storage.get_file_info(key=file.storage_key)
    except StoredFileMissing:
        return missing
    except (RuntimeError, OSError):
        return ('REFERENCE_STORAGE_UNAVAILABLE', '暂时无法核对引用文件，请稍后重新预检')
    if not info.size:
        return ('OUTPUT_MISSING', '引用文件为空，请恢复原文件或重新选择素材')
    if verified is not None:
        verified[file_id] = (modality, file.storage_key)
    return None


async def verify_media(db, files):
    """写事务加锁前按受理依据核实原件，锁内只比对文件身份和状态。"""
    verified = {}
    for file_id, modality in files.items():
        await _media_problem(db, file_id, modality, verified)
    return verified


async def _media_diagnostics(db, card, media):
    """只核对实际采用的文件元数据；同一文件多次引用只读一次，逐来源定位。"""
    issues = []
    checked = {}
    for item in media:
        if item.file_id not in checked:
            checked[item.file_id] = await _media_problem(db, item.file_id, item.modality)
        if problem := checked[item.file_id]:
            target = {'card_id': card.id, 'source_card_id': item.source.card_id, 'path': ['input_bindings']}
            for ref, path in prompt_references(card):
                if ref.source == item.source:
                    target.update(segment_id=ref.id, path=path)
                    break
            issues.append(CanvasDiagnostic(code=problem[0], message=problem[1], target=target, blocks=['run']))
    return issues


async def plan(current_state, canvas, command, *, lock_config=False, check_storage=True):
    """只规划当前模型并固定直接输入；保留单节点计划结构供受理与快照消费。"""
    if command.kind != 'single' or command.card_ids:
        from app.services.generation_canvas.errors import diagnostic
        raise diagnostic('SINGLE_MODEL_ONLY', '仅支持从模型编辑区提交当前模型，不支持批量或自动执行上游',
            {'card_id': command.card_id}, blocks=['run'])
    document = CanvasDocument.model_validate(canvas.document)
    for group in document.groups:
        if group.kind == 'stack' and command.card_id in group.card_ids:
            from app.services.generation_canvas.errors import diagnostic
            raise diagnostic('STACK_READ_ONLY', '请先解除堆叠，再提交模型',
                             {'group_id': group.id, 'card_id': command.card_id}, blocks=['run'])
    context = CanvasOutputContext(document)
    outputs = await current_state.current_outputs(canvas, context=context)
    card_id = command.card_id
    basis = await current_state.current_basis(canvas, card_id, outputs, lock_config=lock_config, context=context)
    compiled = basis.compiled
    if not lock_config and basis.card.prompt_basis:
        from app.services.generation_canvas.prompt_basis import review_basis
        compiled.prompt_basis_status = review_basis(document, basis.card, outputs)
    nodes = {card_id: {'compiled': compiled, 'basis': basis.public_basis}}
    reused = {item.result_set_id for item in compiled.used if item.result_set_id}
    diagnostics = list(compiled.diagnostics)
    if check_storage and not lock_config and compiled.can_run and compiled.media:
        diagnostics.extend(await _media_diagnostics(current_state.db, basis.card, compiled.media))
    if basis.card.type == 'model.image':
        diagnostics.extend(storyboard_reference_warnings(context, basis.card, basis.capability, model_outputs=outputs))
    return {'nodes': nodes, 'diagnostics': diagnostics,
        'can_run': compiled.can_run and not any('run' in issue.blocks for issue in diagnostics),
        'reused': sorted(reused), 'basis': basis}


async def start_node(db, node, basis, *, operation_source):
    """使用已固定的单卡输入创建任务。"""
    from app.core.contracts.generation import GenerationCommand, GenerationTarget, GenerationSubmitRequest
    from app.core.contracts.text_generation import TextChatInput, TextChatMessage
    from app.services.generation.gate import GenerationEntityGate
    from app.services.generation.submission.submitter import GenerationSubmitter
    compiled = basis.compiled
    card = basis.card
    modality = card.model_modality
    if modality == 'text':
        request = GenerationSubmitRequest(model_id=basis.card.model_id, operation_input=TextChatInput(
            messages=[TextChatMessage(role='user', content=compiled.text, sequence=1)]))
    elif modality == 'image':
        from app.core.contracts.generation import ImageGenerationOperationInput
        from app.core.contracts.media import ImageMediaInput, MediaReference
        request = GenerationSubmitRequest(model_id=basis.card.model_id, execution_prompt=compiled.text,
            operation_input=ImageGenerationOperationInput(**card.config.model_dump()),
            media=ImageMediaInput(references=[MediaReference(file_id=item.file_id, media_kind='image', ordinal=index)
                for index, item in enumerate(compiled.media)]))
    else:
        from app.core.contracts.generation import VideoGenerationOperationInput
        request = GenerationSubmitRequest(model_id=basis.card.model_id, execution_prompt=compiled.text,
            operation_input=VideoGenerationOperationInput(**basis.video_parameters()), media=compiled.video_media)
    command = GenerationCommand(modality=modality, operation='text_chat' if modality == 'text' else modality + '_generation',
        delivery='async_polling', target=GenerationTarget(kind='canvas_node', entity_id=node.id), request=request)
    accepted = await GenerationSubmitter(entity_gate=GenerationEntityGate(), operation_source=operation_source).submit_async(db, command)
    node.task_id = accepted.task_id
    await db.flush()
