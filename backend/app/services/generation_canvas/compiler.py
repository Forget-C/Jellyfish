"""公开引用解析与单次编译边界；候选关系不等于实际输入。"""
import re
from app.core.contracts.generation_canvas import DescriptionTextPayload, SoundDesignFields
from app.core.contracts.media import VideoMediaInput
from app.schemas.generation_canvas import (
    CanvasDocument, CanvasResolvedOutput, CanvasCompiledInput, CanvasDiagnostic,
    DesignTextPayload, ModelCard, SoundDirectionCard, PerformanceDirectionCard, NamedImageReferenceCard, NamedImagePayload, CanvasSourceMapping, NamedImageMapping, PromptReference, PromptInstruction,
    CanvasModelCapability, PromptRequirement, AcceptanceCriterionCard,
)
from app.services.generation_canvas.capabilities import canvas_video_mode, effective_video_audio, image_reference_issues, parameter_diagnostics, video_reference_issues
from app.services.generation_canvas.output_resolution import CanvasOutputContext, identity_key, prompt_references
from app.services.generation_canvas.reference_rules import reference_name_issue, storyboard_reference_warnings

COMMAND_PORTS = {'首帧参考': 'first_frame', '尾帧参考': 'last_frame', '关键帧参考': 'key_frame', '主体参考': 'subject_image'}

_AUDIO_TERMS = r'声音|对白|台词|旁白|音乐|音效|配音|环境声|动作声|脚步声|风声|雨声|雷声|铃声'
_AUDIO_EXCLUSION = re.compile(
    rf'后期(?:制作|配音|混音|添加)|后配|静音|无声|(?:不需要|不要|不含|没有|取消|关闭|无)(?:任何|背景)?(?:{_AUDIO_TERMS})'
    r'|\b(?:silent|muted?|no audio)\b', re.I)
_AUDIO_REQUEST = re.compile(
    rf'{_AUDIO_TERMS}|响起|听到|听见|[说喊问答][:：“「‘"]|\b(?:dialogue|voiceover|sound effects?|says|speaks)\b', re.I)


def _requests_sound(text: str) -> bool:
    """逐句核对声音要求，避免否定某个声源时忽略后续的其他声音。"""
    return any(_AUDIO_REQUEST.search(part) and not _AUDIO_EXCLUSION.search(part)
               for part in re.split(r'[。，！？；\n.,!?;]', text))


def published_card_outputs(document, card_id, model_outputs=None, *, allow_reference_drafts=False):
    """独立解析入口；操作内复用时直接使用 CanvasOutputContext。"""
    return CanvasOutputContext(document).published_outputs(card_id, model_outputs=model_outputs,
                                                         allow_reference_drafts=allow_reference_drafts)


def resolve_outputs(document: CanvasDocument, card_id: str,
                    model_outputs: dict[str, list[CanvasResolvedOutput]] | None = None, *, allow_reference_drafts=False) -> list[CanvasResolvedOutput]:
    """独立候选入口，保留原调用契约及草稿模式。"""
    return CanvasOutputContext(document).resolve_outputs(card_id, model_outputs=model_outputs,
                                                       allow_reference_drafts=allow_reference_drafts)


def compile_card(document: CanvasDocument, card_id: str, *,
                 model_outputs: dict[str, list[CanvasResolvedOutput]] | None = None,
                 capability: CanvasModelCapability | None = None,
                 context: CanvasOutputContext | None = None,
                 include_acceptance: bool = True, include_dependencies: bool = True) -> CanvasCompiledInput:
    """只遍历本地结构化片段一次，展开内容永不重新解释；保存不要求编译通过。

    显式 context 须绑定传入的同一份 document，且操作期间文档不再修改。"""
    context = context or CanvasOutputContext(document)
    card = context.cards[card_id]
    if not isinstance(card, ModelCard):
        return CanvasCompiledInput(card_id=card_id)
    from app.services.generation_canvas.input_preparation import prepare_inputs
    candidates = context.resolve_outputs(card_id, model_outputs=model_outputs)
    if include_dependencies:
        from app.services.generation_canvas.design_dependencies import design_dependency_inputs
        card, candidates = design_dependency_inputs(context, card, candidates, model_outputs)
    elif include_acceptance:
        from app.services.generation_canvas.acceptance import acceptance_inputs
        card, candidates = acceptance_inputs(context, card, candidates, model_outputs)
    from app.services.generation_canvas.subject_images import resolve_subject_images
    card, warnings, automatic = resolve_subject_images(context, card, capability, candidates)
    prepared = prepare_inputs(context, card, candidates, model_outputs, capability=capability)
    owners = {segment.card_id for segment in card.prompt.segments if isinstance(segment, PromptRequirement)}
    requirements = {(owner.id, item.id): item.content for owner_id in owners
                    if (owner := context.cards.get(owner_id)) and (owner.id == card_id or isinstance(owner, AcceptanceCriterionCard))
                    for item in owner.acceptance_requirements if item.content.strip()}
    result = compile_inputs(document.id, prepared, capability, requirements=requirements, label_sources=include_dependencies)
    if card.type == 'model.video':
        edit_ports = {'text', 'base_video', 'reference_image'}
        for binding in card.input_bindings:
            incompatible = (binding.input_port not in edit_ports if card.video_intent == 'edit'
                            else binding.input_port == 'base_video')
            if incompatible:
                result.diagnostics.append(CanvasDiagnostic(
                    code='VIDEO_INTENT_INPUT_CONFLICT', message='素材用途与当前视频模式不一致',
                    target={'card_id': card.id, 'path': ['input_bindings', binding.id]}, blocks=['run']))
    result.automatic_subject_images = {card_id: name for card_id, name in automatic.items()
                                       if any(b.id == f'auto-subject:{card_id}' for b in prepared.card.input_bindings)}
    result.diagnostics.extend(item for item in [*warnings, *prepared.warnings] if item.code != "REFERENCE_MODE_CONFLICT" or
                              not any(d.code == item.code for d in result.diagnostics))
    if card.type == 'model.video' and card.video_intent != 'edit':
        for warning in storyboard_reference_warnings(context, context.cards[card_id], capability, model_outputs=model_outputs):
            result.diagnostics.append(warning)
    for binding in prepared.card.input_bindings:
        source = context.cards.get(binding.source.card_id)
        if isinstance(source, NamedImageReferenceCard) and (problem := reference_name_issue(document, source, distinguish_characters=card.type == 'model.video' and binding.input_port == 'subject_image')):
            result.diagnostics.append(CanvasDiagnostic(code=problem[0], message=problem[1], severity='error', target={'card_id': source.id, 'path': ['name']}, blocks=['run']))
    if capability:
        incoming = context.incoming.get(card_id, ())
        supported_sources = {edge.source_card for edge in incoming if edge.target_port in capability.input_ports}
        warned = set()
        for edge in incoming:
            if edge.source_card not in supported_sources and edge.source_card not in warned:
                warned.add(edge.source_card)
                result.diagnostics.append(CanvasDiagnostic(code='UNUSED_INCOMPATIBLE_INPUT',
                    message='当前模型不支持此来源的候选用途', severity='warning',
                    target={'card_id': card_id, 'path': ['edges', edge.id]}, blocks=[]))
    if document.storyboard and card.type == 'model.video' and card.video_intent != 'edit':
        from app.services.directing.storyboard_continuity_choices import planned_frame_issue
        if frame_issue := planned_frame_issue(document, card, context.cards, result.video_media):
            result.diagnostics.append(frame_issue)
    result.can_run = not any('run' in item.blocks for item in result.diagnostics)
    return result


def compile_inputs(canvas_id: str, prepared, capability: CanvasModelCapability | None = None,
                   *, requirements=None, label_sources=False) -> CanvasCompiledInput:
    """消费单次准备结果，不读取画布或重新选择素材与用途。"""
    card = prepared.card
    card_id = card.id
    result = CanvasCompiledInput(card_id=card_id)
    # 已解析视图不能再次校验，否则 payload 会覆盖本次动态输出字段。
    result.used, result.media = list(prepared.used), prepared.media
    by_source, refs, video = prepared.by_source, prepared.references, prepared.video
    video_mode = ('edit_video' if card.video_intent == 'edit' else canvas_video_mode(video.video_media)) if video else None
    edit_mode = capability.video_modes.get('edit_video') if capability else None
    reference_mode = capability.video_modes.get('reference_videos') if capability else None
    edit_unavailable = bool(capability and video_mode == 'edit_video'
                            and not (edit_mode and edit_mode.supported and reference_mode and reference_mode.supported))

    def issue(code, message, segment_id, path=None, warning=False):
        if path and path[0] == 'input_bindings' and len(path) > 1 and path[1].startswith('design-use:'):
            segment_id = path[1].removeprefix('design-use:')
            path = ['design_media_uses', segment_id, *path[2:]]
        result.diagnostics.append(CanvasDiagnostic(code=code, message=message, severity='warning' if warning else 'error',
            target={'card_id': card_id, 'segment_id': segment_id, 'path': path or ['prompt', 'segments', segment_id]}, blocks=[] if warning else ['run']))
    for ref, path in refs:
        source = by_source.get(identity_key(ref.source))
        if ref.source.canvas_id != canvas_id:
            issue('FOREIGN_CANVAS_REFERENCE', '引用来源属于其他画布，请手动替换', ref.id, path)
        elif source is None:
            issue('SOURCE_NOT_CONNECTED', '引用来源未连接，请手动连接或替换', ref.id, path)
        elif not source.available:
            message = '引用的来源位置暂无实际输出'
            if source.frame_selection:
                message = '等待选帧' if source.processing_status == 'awaiting_selection' else source.processing_error or '等待源视频'
            issue('OUTPUT_MISSING', message, ref.id, path)
            if source.processing_status:
                result.diagnostics[-1].target['source_card_id'] = ref.source.card_id
    from app.services.generation_canvas.design_references import FLAT_DESIGN_TYPES, REFERENCE_DESIGN_TYPES
    generated = getattr(card, 'generated_prompt', None)
    placements = {row.card_id: row.placement for row in generated.designs} if generated else {}
    primary_designs = [item for item in result.used if isinstance(item.payload, DesignTextPayload) and item.payload.design_type in REFERENCE_DESIGN_TYPES]
    rendered_designs = set()
    def design_text(item):
        if item in primary_designs:
            source_id = item.source.card_id
            if generated and placements.get(source_id) == 'reference' and source_id not in rendered_designs:
                rendered_designs.add(source_id)
                return item.text or ''
            return ''
        # 描述归属只取本次直接采用的载荷，不从命名图片或同名卡片反查正文。
        if isinstance(item.payload, DescriptionTextPayload) and item.payload.name:
            description = item.payload
            identity = '，'.join(value for value in (description.object_id, description.category) if value)
            return f'对象：{description.name}（{identity}）\n{description.text}'
        if isinstance(item.payload, DesignTextPayload) and item.payload.design_type in ('direction.dialogue', 'direction.sound'):
            note = '仅表达可见声源或说话状态；图片不包含声音。' if card.type == 'model.image' else '声音要求按模型实际能力执行，不代表已生成声音。' if card.type == 'model.video' else ''
            return item.text + ('\n' + note if note else '')
        return ('来源卡：' + item.source.card_id + '\n' if label_sources and primary_designs else '') + (item.text or '') if item.text else ''
    for item in result.used:
        if isinstance(item.payload, DesignTextPayload):
            for problem in item.payload.reference_issues:
                result.diagnostics.append(CanvasDiagnostic(code=problem.code, message=problem.message, target={'card_id': item.source.card_id, 'segment_id': problem.reference_id, 'path': (['phases', problem.field_id[6:], 'frame', 'document'] if problem.field_id.startswith('phase:') else ([problem.field_id, 'document'] if item.payload.design_type in FLAT_DESIGN_TYPES else ['fields', problem.field_id, 'document']))}, blocks=['run']))
            if item.payload.material_references and card.type not in ('model.image', 'model.video'):
                issue('DESIGN_MEDIA_CARRY_NOT_READY', '该设计引用了媒体，接收模型尚未配置素材携带，请处理设计引用后再生成', item.source.card_id)
        target = getattr(item.payload, 'frame_target_state', None)
        if target and not target.available:
            result.diagnostics.append(CanvasDiagnostic(code='DESIGN_FRAME_TARGET_MISSING', message='构图定位的运镜画面已失效，请替换或取消定位', target={'card_id': item.source.card_id, 'path': ['frame_target']}, blocks=['run']))
    for item in result.used:
        if card.type in ('model.image', 'model.video') and item.design_sources:
            if card.type == 'model.image' and (item.modality != 'image' or capability and 'image' not in capability.input_ports):
                issue('UNSUPPORTED_DESIGN_MEDIA', '当前图片模型不支持设计携带的素材类型', item.source.card_id, ['input_bindings'])
            if not item.available or not item.file_id:
                issue('OUTPUT_MISSING', '设计引用的素材不可用，请处理来源', item.source.card_id, ['input_bindings'])
        if card.type == 'model.video' and item.design_sources:
            if item.modality not in ('image', 'video'):
                issue('UNSUPPORTED_DESIGN_MEDIA', '视频用途不支持此设计素材类型，不提供隐式转换', item.source.card_id, ['design_media_uses'])
            elif not any(identity_key(binding.source) == identity_key(item.source) for binding in card.input_bindings):
                issue('DESIGN_MEDIA_PURPOSE_REQUIRED', '请为设计携带的素材选择视频用途', item.source.card_id, ['design_media_uses'])
        if card.type in ('model.image', 'model.video') and isinstance(item.payload, DesignTextPayload):
            design = item.payload
            # 明确没有对白无需虚构说话对象；文本分析允许不完整设计。
            requires_subject = design.design_type in ('direction.situation', 'direction.performance', 'direction.blocking', 'direction.activity') or (design.design_type == 'direction.dialogue' and isinstance(design.fields, SoundDesignFields) and design.fields.content and design.fields.content.state != 'absent')
            if requires_subject and not design.participant_id:
                binding_id = next(binding.id for binding in card.input_bindings if identity_key(binding.source) == identity_key(item.source))
                issue('DESIGN_SUBJECT_REQUIRED', '本次视觉生成所用情境、表演或对白须明确对象', binding_id,
                      ['input_bindings', binding_id])
        media_position = result.media.index(item) + 1 if item in result.media else None
        result.mapping.append(CanvasSourceMapping(token=item.token, source=item.source, media_position=media_position))
    if card.type in ('model.image', 'model.video'):
        for position, item in enumerate(result.media, 1):
            if isinstance(item.payload, NamedImagePayload) and item.available and item.file_id:
                for obj in item.payload.objects:
                    purposes = [binding for binding in card.input_bindings if identity_key(binding.source) == identity_key(item.source)] if card.type == 'model.video' else [None]
                    for binding in purposes:
                        group, ordinal = video.mapping_locations[binding.id] if binding else (None, None)
                        result.mapping.append(NamedImageMapping(**obj.model_dump(), media_position=position, angle=item.payload.angle,
                            input_port=binding.input_port if binding else None,
                            subject_name=group, purpose_position=ordinal))
    command_counts = {}
    used_requirements = set()
    for segment in card.prompt.segments:
        if segment.kind == 'text':
            result.text += re.sub(r'\\(?=[@/])', '', segment.text)
            if re.search(r'(?<!\\)@(?:文本|图片|视频|音频)\d*', segment.text):
                issue('UNCONFIRMED_REFERENCE', '代号尚未确认或不存在，请选择实际输出', segment.id)
        elif isinstance(segment, PromptRequirement):
            key = (segment.card_id, segment.requirement_id)
            content = (requirements or {}).get(key)
            if content is None:
                issue('REQUIREMENT_MISSING', '引用的验收要求不存在或内容为空，请替换或删除引用', segment.id)
                continue
            result.text += content
            if key not in used_requirements:
                used_requirements.add(key)
                result.used.append(CanvasResolvedOutput(modality='text', text=content, source={
                    'canvas_id': canvas_id, 'card_id': segment.card_id, 'port_id': 'requirement',
                    'object_id': segment.requirement_id, 'position': 0,
                }))
        elif isinstance(segment, PromptReference):
            binding = next((binding for binding in card.input_bindings if binding.id == segment.binding_id), None)
            port = binding.input_port if binding else segment.source.port_id
            if capability and port not in capability.input_ports and not (edit_unavailable and port == 'base_video'):
                issue('UNSUPPORTED_INPUT', '当前模型不支持实际使用的输入', segment.id)
            item = by_source.get(identity_key(segment.source))
            if item and item.available:
                if item.modality == 'text':
                    result.text += design_text(item)
                elif port in ('reference_video', 'base_video') and video:
                    result.text += f'@video_{video.ordinary_positions[binding.id]}'
                elif port == 'reference_image' and video:
                    position = video.ordinary_positions[binding.id]
                    kling_ids = capability and (capability._kling_4_references or capability._kling_3_ordinary_image_ids)
                    result.text += f'@image_{position}' if kling_ids else f'[@{position}]'
                elif card.type == 'model.video':
                    if port in ('subject_image', 'subject_video'):
                        name = video.body_subject_names[identity_key(item.source)]
                        result.text += f'[@{name}]' if capability and capability._vidu_q3_references else '@' + name
                    else:
                        result.text += f'[media:{result.media.index(item) + 1}]'
                else:
                    position = result.media.index(item) + 1
                    result.text += f'image {position}' if capability and capability.modality == 'image' else f'[media:{position}]'
        elif isinstance(segment, PromptInstruction):
            port = COMMAND_PORTS.get(segment.command)
            command_counts[segment.command] = command_counts.get(segment.command, 0) + 1
            if card.type != 'model.video' or not port:
                issue('UNSUPPORTED_INSTRUCTION', '当前卡片不支持此系统指令', segment.id)
            if not segment.references:
                issue('INSTRUCTION_REFERENCE_REQUIRED', '指令缺少实际引用', segment.id)
            if segment.command in ('首帧参考', '尾帧参考') and (command_counts[segment.command] > 1 or len(segment.references) > 1):
                issue('INSTRUCTION_COUNT_EXCEEDED', '首尾帧指令各至多一项', segment.id)
            group_names = {binding.id: (binding.subject_name or '').strip() for binding in card.input_bindings}
            if segment.command == '主体参考' and (any(not group_names.get(ref.binding_id) for ref in segment.references)
                    or not segment.references and not segment.parameters.get('name', '').strip()):
                issue('INSTRUCTION_PARAMETER_REQUIRED', '主体参考缺少主体名称', segment.id)
            for reference in segment.references:
                actual_port = 'subject_video' if port == 'subject_image' and reference.source.port_id == 'video' else port
                if reference.source.port_id not in (('image', 'video') if segment.command == '主体参考' else ('image',)):
                    issue('INSTRUCTION_REFERENCE_TYPE', '指令引用类型不匹配', segment.id, ['prompt', 'segments', segment.id, 'references', reference.id])
                if capability and actual_port not in capability.input_ports:
                    issue('UNSUPPORTED_INPUT', '当前模型不支持此指令用途', segment.id)

    mentioned = {reference.binding_id for segment in card.prompt.segments
        for reference in ([segment] if isinstance(segment, PromptReference) else segment.references if isinstance(segment, PromptInstruction) else [])}
    from app.services.generation_canvas.connection_policy import single_source_port
    frame_counts = {}
    for binding in card.input_bindings:
        if single_source_port(card.type, binding.input_port):
            frame_counts[binding.input_port] = frame_counts.get(binding.input_port, 0) + 1
            if frame_counts[binding.input_port] > 1:
                issue('FRAME_COUNT_EXCEEDED', '首尾帧各至多一项', binding.id, ['input_bindings', binding.id])
        if (capability and binding.input_port not in capability.input_ports
                and not (edit_unavailable and binding.input_port == 'base_video')):
            issue('UNSUPPORTED_INPUT', '当前模型不支持实际使用的输入', binding.id, ['input_bindings', binding.id])
        item = by_source.get(identity_key(binding.source))
        expected = {'text': 'text', 'first_frame': 'image', 'last_frame': 'image', 'reference_image': 'image', 'key_frame': 'image', 'subject_image': 'image', 'subject_video': 'video', 'reference_video': 'video', 'base_video': 'video'}
        if card.type == 'model.video' and expected.get(binding.input_port) != binding.source.port_id:
            issue('INPUT_BINDING_TYPE', '输入用途与来源类型不匹配，不提供隐式转换', binding.id, ['input_bindings', binding.id])
        if (card.type == 'model.video' and (binding.id not in mentioned or binding.subject_name is not None)
                and binding.input_port in ('subject_image', 'subject_video') and not (binding.subject_name or '').strip()):
            issue('SUBJECT_NAME_REQUIRED', '请选择主体分组名称，不自动归组', binding.id, ['input_bindings', binding.id])
        if binding.id not in mentioned and item and item.available and item.modality == 'text':
            result.text += ('\n' if result.text else '') + design_text(item)

    if generated:
        referenced = {binding.source.card_id for binding in card.input_bindings if binding.id in mentioned}
        for source_id, placement in placements.items():
            if placement == 'reference' and source_id not in referenced and any(binding.source.card_id == source_id for binding in card.input_bindings):
                issue('GENERATED_DESIGN_REFERENCE_MISSING', '正文设计引用已删除，请恢复引用或明确解除采用', source_id, ['prompt'])
        before = [item.text for item in primary_designs if placements.get(item.source.card_id, 'before') == 'before' and item.text]
        after = [item.text for item in primary_designs if placements.get(item.source.card_id) == 'after' and item.text]
        result.text = '\n\n'.join([*before, result.text, *after])
    elif primary_designs:
        supplementary = result.text.strip()
        sound_note = '仅表达可见声源或说话状态；图片不包含声音。' if card.type == 'model.image' else '声音要求按模型实际能力执行，不代表已生成声音。' if card.type == 'model.video' else ''
        result.text = '导演设计 · 主要依据\n' + '\n'.join(('设计卡：' + item.source.card_id + '\n' if label_sources else '') + item.text + ('\n' + sound_note if sound_note and item.payload.design_type in ('direction.dialogue', 'direction.sound') else '') for item in primary_designs)
        if supplementary:
            result.text += '\n\n模型正文 · 补充说明\n' + supplementary

    if video_mode and capability and (_requests_sound(result.text) or any(
            isinstance(item.payload, DesignTextPayload) and item.payload.design_type in ('direction.dialogue', 'direction.sound')
            and item.available and item.text for item in result.used)):
        rule = capability.video_modes.get(video_mode)
        audio = capability.native_audio_output
        supported = rule.supported and rule.native_audio_output if rule else audio.connected
        enabled = effective_video_audio(capability, video_mode, card.config.audio) if rule and rule.audio_switch else None
        if not supported or enabled is False:
            if supported:
                detail = '当前模式支持原生声音，本次生成已关闭声音，可在高级设置中打开'
            elif audio.connected or any(mode.supported and mode.native_audio_output for mode in capability.video_modes.values()):
                detail = '当前视频模式不支持原生声音输出'
            else:
                detail = {
                    'supported': '模型声明支持原生声音输出，当前适配器未接入该能力',
                    'unsupported': '当前模型不支持原生声音输出',
                    'unknown': '当前模型的原生声音输出能力未知',
                }[audio.declaration]
            issue('NATIVE_AUDIO_OUTPUT_UNAVAILABLE', f'{detail}。实际音轨尚未核验。', None,
                  ['config', 'audio'] if supported else ['model_id'], warning=True)

    if card.type in ('model.image', 'model.video'):
        def mapping_line(entry):
            label = f'image {entry.media_position}'
            if entry.input_port == 'reference_image':
                position = entry.purpose_position
                label = f'@image_{position}' if capability and capability._kling_3_ordinary_image_ids else f'[@{position}]'
            if entry.input_port == 'subject_image' and entry.subject_name:
                label = f'@{entry.subject_name} 图片 {entry.purpose_position}'
            elif entry.input_port in ('first_frame', 'last_frame', 'key_frame'):
                label = {'first_frame': '首帧', 'last_frame': '尾帧', 'key_frame': f'关键帧 {entry.purpose_position}'}[entry.input_port]
            category = {'character': '人物', 'place': '场所', 'prop': '道具', 'costume': '服装'}[entry.category]
            return f"{category}·{entry.name} = {label}（{entry.angle}" + (f"，{entry.position}" if entry.position else '') + '）'
        lines = [mapping_line(entry) for entry in result.mapping if isinstance(entry, NamedImageMapping)]
        if lines:
            result.text += ('\n' if result.text else '') + '\n'.join(lines)
    if card.type == 'model.image':
        validate_frame_targets(card, result, issue)
    if card.type == 'model.video':
        result.video_media = video.video_media
        if card.video_intent == 'edit' and not result.video_media.base_video:
            issue('BASE_VIDEO_REQUIRED', '请先采用一段待编辑原片', '', ['input_bindings'])
        if card.video_intent == 'edit' and sum(binding.input_port == 'base_video' for binding in card.input_bindings) > 1:
            issue('BASE_VIDEO_LIMIT', '每次编辑只能采用一段原片', '', ['input_bindings'])
        if capability:
            if edit_unavailable:
                issue('VIDEO_EDIT_UNSUPPORTED', '所选模型不支持编辑视频', '', ['model_id'])
            media = result.video_media
            total_videos = sum(ref.media_kind == 'video' for group in media.subjects for ref in group.media)
            for group in media.subjects:
                segment = next((segment for segment in card.prompt.segments if isinstance(segment, PromptInstruction)
                    and segment.parameters.get('name', '').strip().casefold() == group.name.casefold()), None)
                binding = next((binding for binding in card.input_bindings if (binding.subject_name or '').strip().casefold() == group.name.casefold()), None)
                target_id = segment.id if segment else binding.id if binding else next((segment.id for segment in card.prompt.segments
                    if isinstance(segment, PromptReference) and segment.source.port_id in ('image', 'video')), '')
                target_path = ['input_bindings', binding.id] if binding and not segment else None
                if (media.frames.first or media.frames.last or media.frames.keys) and not capability.supports_subject_reference_with_frame_reference:
                    issue('UNSUPPORTED_REFERENCE_COMBINATION', '当前模型不支持主体与帧参考组合', target_id, target_path)
                images = sum(ref.media_kind == 'image' for ref in group.media)
                videos = sum(ref.media_kind == 'video' for ref in group.media)
                limits = ((capability.max_subjects, len(media.subjects)), (capability.max_images_per_subject, images),
                          (capability.max_videos_per_subject, videos), (capability.max_media_per_subject, len(group.media)),
                          (capability.max_total_subject_videos, total_videos))
                if any(limit is not None and count > limit for limit, count in limits):
                    issue('SUBJECT_LIMIT_EXCEEDED', '主体参考数量超出模型限制', target_id, target_path)
            mode_port = {
                'first_frame': ('first_frame', 'last_frame'),
                'first_last_frames': ('last_frame',), 'key_frames': ('key_frame',),
                'subject_reference': ('subject_image', 'subject_video'), 'reference_images': ('reference_image',), 'reference_videos': ('reference_video',), 'edit_video': ('base_video',),
            }.get(video_mode, ())
            adopted = next((binding for binding in reversed(card.input_bindings) if binding.input_port in mode_port), None)
            declared = capability._declared_video_modes.get(video_mode) if capability._declared_video_modes is not None else None
            kinds = [ref.media_kind for group in media.subjects for ref in group.media]
            reference_count = len(kinds) + int(bool(media.base_video)) + len(media.reference_videos) + len(media.reference_images) + len(media.frames.keys) + int(bool(media.frames.first)) + int(bool(media.frames.last))
            if video_mode != 'edit_video' and declared and not declared.supported and capability.video_modes[video_mode].supported:
                issue('VIDEO_MODE_DECLARATION_MISMATCH', '当前模型未声明支持本次视频模式，将按原用途尝试提交',
                      adopted.id if adopted else None, ['input_bindings', adopted.id] if adopted else ['model_id'], warning=True)
            uses_subject_limit = video_mode == "subject_reference" and capability.advisory_subject_image_limit is not None
            if (declared and declared.max_references is not None and reference_count > declared.max_references
                    and not uses_subject_limit):
                issue('VIDEO_REFERENCE_DECLARATION_MISMATCH', '实际参考素材数量超出模型能力声明，将按原值尝试提交',
                      adopted.id if adopted else None, ['input_bindings', adopted.id] if adopted else ['model_id'], warning=True)
            for code, message in video_reference_issues(capability, media):
                if edit_unavailable and media.base_video and code == 'VIDEO_MODE_UNSUPPORTED':
                    continue
                path = ['input_bindings', adopted.id] if adopted else ['model_id']
                issue(code, message, adopted.id if adopted else None, path, warning=code == "SUBJECT_IMAGE_COUNT_WARNING")
    if capability:
        if card.type == 'model.image':
            for code, message in image_reference_issues(capability, result.media):
                issue(code, message, '', ['input_bindings'])
        result.diagnostics.extend(CanvasDiagnostic.model_validate(item) for item in parameter_diagnostics(
            card, capability, has_reference=bool(result.media),
            video_mode=video_mode, canvas_submission=True))
    from app.services.generation_canvas.composition import validate_composition_requirements
    validate_composition_requirements(card, result, issue)
    result.can_run = not any('run' in item.blocks for item in result.diagnostics)
    return result



def video_media(document: CanvasDocument, card_id: str, compiled: CanvasCompiledInput) -> VideoMediaInput:
    """现有公开编译入口只定位本卡，再交给不持有画布的模型编译器。"""
    card = next(item for item in document.cards if item.id == card_id)
    from app.services.generation_canvas.input_preparation import build_video_inputs
    return build_video_inputs(card, compiled.media).video_media



def validate_frame_targets(card, result, issue):
    """仅接受已采用导演输出声明的目标；自由文字不产生阶段。"""
    used = {identity_key(item.source): item for item in result.used}
    bindings = {binding.id: binding for binding in card.input_bindings}
    targets = {target.binding_id: target for target in card.frame_targets}
    for target in card.frame_targets:
        binding = bindings.get(target.binding_id)
        item = used.get(identity_key(binding.source)) if binding else None
        states = getattr(item.payload, 'frame_states', []) if item else []
        if sum(value.binding_id == target.binding_id for value in card.frame_targets) != 1 or target.state_id not in {state.id for state in states}:
            issue('FRAME_TARGET_MISSING', '画面目标不属于当前已采用的明确状态，请替换或取消', target.binding_id, ['frame_targets', target.binding_id])
        else:
            state = next(state for state in states if state.id == target.state_id)
            result.text += ('\n' if result.text else '') + '画面目标：' + state.label + '（' + state.id + '）'
    for binding in card.input_bindings:
        item = used.get(identity_key(binding.source))
        if item and getattr(item.payload, 'requires_frame_target', False) and binding.id not in targets and not binding.id.startswith('dependency:'):
            issue('FRAME_TARGET_REQUIRED', '多状态设计用于单张静帧时请选择画面目标', binding.id, ['frame_targets', binding.id])
