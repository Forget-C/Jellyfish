"""画布固定依据：纯编译、公开投影及固定快照，不读取可变配置或推进任务。"""
from dataclasses import dataclass, field
import hashlib
import json
from fastapi import HTTPException
from app.core.contracts.generation import FrozenGenerationConfig, ImageGenerationOperationInput, VideoGenerationOperationInput
from app.core.contracts.media import ImageMediaInput, MediaReference
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.integrations.image_capabilities import resolve_image_mode
from app.core.integrations.model_capabilities import describe_operation
from app.core.integrations.media_validation import validate_media_parameters
from app.core.integrations.video_capabilities import resolve_video_capability, supports_video_audio_switch
from app.core.integrations.video_adapter_usage import video_route_sends_ratio
from app.schemas.generation_canvas import (
    CanvasCompiledInput, CanvasDiagnostic, CanvasDocument, CanvasModelCapability,
    CanvasResolvedOutput, ModelCard,
)
from app.services.generation_canvas.capabilities import canvas_text_response_mode, canvas_video_mode, canvas_video_parameters, canvas_video_ratios, effective_video_audio
from app.services.generation_canvas.compiler import compile_card, prompt_references
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.llm.task_execution import without_model_credentials


def video_reference_omissions(diagnostics: list[CanvasDiagnostic], *, require_confirmation: bool = False) -> list[CanvasDiagnostic]:
    """Return the omissions shown to the user, distinguishing those requiring new permission."""
    codes = {'VIDEO_REFERENCE_UNAVAILABLE'}
    if not require_confirmation:
        codes.add('VIDEO_REFERENCE_COMBINATION_OMITTED')
    return [issue for issue in diagnostics if issue.code in codes]


def video_parameter_omissions(diagnostics: list[CanvasDiagnostic]) -> list[CanvasDiagnostic]:
    """List saved values that the selected request cannot carry."""
    return [issue for issue in diagnostics if issue.code == 'VIDEO_PARAMETER_OMITTED']


def digest(value) -> str:
    """规范化 JSON 摘要用于依据比较及原请求核实。"""
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()


@dataclass
class CanvasModelContext:
    """运行边界已读取的数据；模型存在但配置不可用时仍保留公开模型信息。

    model 只含 id/name/params。配置沿用持久 JSON，FrozenGenerationConfig 的校验
    仍在通用 Gate 发生，避免预检或历史恢复提前增加校验、改变诊断。
    """
    model: dict | None = field(default=None, repr=False)
    execution_config: dict | None = field(default=None, repr=False)
    capability: CanvasModelCapability | None = None
    diagnostics: list[CanvasDiagnostic] = field(default_factory=list)


@dataclass
class CanvasBasis:
    """编译与公开依据；私有数据仅经 to_snapshot 显式持久化，不作为公开 DTO。"""
    card: ModelCard
    compiled: CanvasCompiledInput
    public_basis: dict
    basis_hash: str
    _document: CanvasDocument = field(repr=False)
    _outputs: dict[str, list[CanvasResolvedOutput]] = field(repr=False)
    _model_context: CanvasModelContext = field(repr=False)
    _actual: dict = field(repr=False)
    _include_dependencies: bool = field(default=True, repr=False)

    @property
    def capability(self) -> CanvasModelCapability | None:
        """供检查和预览复用已解析的公开能力。"""
        return self._model_context.capability

    @property
    def canvas_id(self) -> str:
        '''本次编译目标所属画布。'''
        return self._document.id

    def production_hash(self) -> str:
        """跨修订确认时绑定制作归属，忽略画布坐标和显示名称。"""
        for shot in self._document.cards:
            if shot.type != 'direction.shot':
                continue
            for link in shot.productions:
                if link.model_card_id != self.card.id:
                    continue
                owner = (shot.id, shot.shot_id, link.role, link.position_id)
                for choice in [shot, *shot.alternatives]:
                    for position in choice.production_positions:
                        if position.position_id == link.position_id:
                            return digest((owner, getattr(choice, 'alternative_id', None), position.purpose))
                return digest(owner)
        return digest(None)

    def submission_inputs_hash(self) -> str:
        """Bind the input and private route independently of the effective capability hashes."""
        execution = self._model_context.execution_config
        route = ({name: value for name, value in execution.items()
                  if name not in {'capability_profile', 'text_response_mode'}} if execution is not None else None)
        actual = {**self._actual, 'config': self.card.config.model_dump()}
        for name, omissions in (
            ('confirmed_reference_omissions', video_reference_omissions(self.compiled.diagnostics, require_confirmation=True)),
            ('confirmed_parameter_omissions', video_parameter_omissions(self.compiled.diagnostics)),
        ):
            if omissions:
                actual[name] = [{'code': issue.code, 'message': issue.message, 'target': issue.target} for issue in omissions]
        return digest({'basis': actual, 'execution': route})

    def submission_capability_hashes(self) -> dict[str, str]:
        """Track only the capabilities used by this card's generation operation."""
        capability = self.capability
        if capability is None:
            return {}
        if capability.text_capabilities is not None:
            text = capability.text_capabilities
            return {'text_response': digest([text.text_inputs, text.text_outputs, canvas_text_response_mode(text)])}
        config = self._model_context.execution_config
        operation = 'image_generation' if self.card.type == 'model.image' else 'video_generation'
        effective = describe_operation(config['provider_key'], config['model_name'],
                                       ModelCapabilityProfile.model_validate(config.get('capability_profile') or {}), operation)
        hashes = {'media_delivery': digest([effective.features.direct_result, effective.features.remote_task])}
        if self.card.type == 'model.image':
            references = len(self.compiled.media)
            mode = resolve_image_mode(config['provider_key'], references)
            rule = effective.image_modes.get(mode)
            if rule is None:
                return hashes
            if references:
                hashes['image_reference'] = digest([mode, rule.supported, rule.max_reference_images,
                                                    capability.supports_duplicate_reference_images])
            output = rule.model_dump(exclude={'max_reference_images'})
            for field_name in ('sizes', 'ratios', 'resolution_profiles'):
                if output[field_name] is not None:
                    output[field_name] = sorted(set(output[field_name]))
            hashes['image_output'] = digest([output, capability.min_count, capability.image_modes[mode].model_dump(
                exclude={'supported', 'max_reference_images'})])
        else:
            mode = canvas_video_mode(self.compiled.video_media)
            rule = capability.video_modes.get(mode)
            output_default = capability.video_default_outputs.get(mode)
            hashes.update(
                video_reference=digest([mode, rule.model_dump(include={
                    'supported', 'reference_kinds', 'max_references', 'combine_subjects_and_frames',
                }) if rule else None]),
                video_output=digest([canvas_video_ratios(capability, mode), capability.min_seconds,
                    capability.max_seconds, capability.supports_seed,
                    rule.model_dump(include={'duration_by_resolution'}) if rule else None,
                    output_default.model_dump() if output_default else None]),
                video_audio=digest([
                    rule.native_audio_output, rule.audio_switch,
                    *([output_default.audio] if output_default and output_default.audio is not None else []),
                ] if rule else None),
            )
        return hashes

    def video_parameters(self) -> dict:
        """Supply the same video parameters used by preflight to the admitted task."""
        return _video_parameters(self.card.config.model_dump(), self.compiled, self.capability, self._model_context.execution_config)

    def observed_model_inputs(self) -> list[str]:
        """Identify adopted model outputs, including ones that have yet to be published."""
        from app.services.generation_canvas.design_dependencies import dependency_sources
        cards = {card.id: card for card in self._document.cards}
        pending = [reference.source.card_id for reference, _ in prompt_references(self.card)]
        seen, observed = set(), set()
        while pending:
            card_id = pending.pop()
            if card_id in seen or card_id not in cards:
                continue
            seen.add(card_id)
            source = cards[card_id]
            if isinstance(source, ModelCard):
                observed.add(card_id)
            else:
                pending.extend(ref.card_id for ref in dependency_sources(source))
        return sorted(observed)

    def to_snapshot(self) -> dict:
        """固定直接来源及所采用设计的有效字段来源，不遍历任意祖先。"""
        used_sources = {ref.source.card_id for ref, _ in prompt_references(self.card)}
        used_sources.update(item.source.card_id for item in self.compiled.used)
        from app.services.generation_canvas.design_references import design_field_references
        cards = {card.id: card for card in self._document.cards}
        for source_id in tuple(used_sources):
            if source_id in cards:
                used_sources.update(ref.source.card_id for ref, _, _ in design_field_references(cards[source_id], effective=True))
        context = self._model_context
        return {'document': self._document.model_dump(), 'revision': self.compiled.revision,
            'include_dependencies': self._include_dependencies,
            'outputs': {key: [item.model_dump() for item in values] for key, values in self._outputs.items() if key in used_sources},
            'execution_config': context.execution_config,
            'capability': context.capability.model_dump() if context.execution_config and context.capability else None}


def _video_parameters(config: dict, compiled: CanvasCompiledInput, capability: CanvasModelCapability | None,
                      execution_config: dict | None) -> dict:
    if capability is None or compiled.video_media is None:
        return config
    mode = canvas_video_mode(compiled.video_media)
    params = canvas_video_parameters(config, capability, compiled.video_media)
    if execution_config:
        provider, model = execution_config['provider_key'], execution_config['model_name']
        adapter = resolve_video_capability(provider=provider, model=model)
        if not config.get('ratio'):
            params['ratio'] = adapter.default_ratio or params.get('ratio')
        if not video_route_sends_ratio(provider, model, mode):
            params['ratio'] = None
        if provider != 'vidu' and (provider != 'kling' or mode not in adapter.default_output_by_mode):
            params['resolution'] = None
        if (provider == 'kling' and model.strip().lower() == 'kling-3.0'
                and mode in {'subject_reference', 'reference_images'}
                and (defaults := adapter.default_output_by_mode.get(mode))):
            default_resolution, default_seconds = defaults
            if params.get('resolution') is None:
                params['resolution'] = default_resolution
            if params.get('seconds') is None:
                params['seconds'] = default_seconds
        if not adapter.supports_seed:
            params['seed'] = None
        params['audio'] = None
        if supports_video_audio_switch(provider, model, mode):
            params['audio'] = effective_video_audio(capability, mode, config.get('audio'))
    return params


def build_basis(document: CanvasDocument, card_id: str, outputs: dict[str, list[CanvasResolvedOutput]],
                *, revision: int, model_context: CanvasModelContext, context: CanvasOutputContext | None = None,
                include_dependencies: bool = True) -> CanvasBasis:
    """使用已取得的配置编译，并以同一输入产生公开依据和私有配置参与的哈希。"""
    context = context or CanvasOutputContext(document, whole_designs=include_dependencies)
    card = context.cards.get(card_id)
    if not isinstance(card, ModelCard):
        raise HTTPException(404, 'Model card not found')
    compiled = compile_card(document, card_id, model_outputs=outputs, capability=model_context.capability, context=context, include_dependencies=include_dependencies)
    compiled.revision = revision
    issues = list(model_context.diagnostics)
    if not compiled.text.strip() and not (card.type == 'model.video' and compiled.media):
        issues.append(CanvasDiagnostic(code='TEXT_REQUIRED', message='请提供非空文本输入', target={'card_id': card_id, 'path': ['prompt']}, blocks=['run']))
    if any(not item.basis_current for item in compiled.used):
        issues.append(CanvasDiagnostic(code="INPUT_STALE", message="实际引用的模型输出依据已变，请先执行来源",
            target={"card_id": card_id}, blocks=["run"]))
    config = model_context.execution_config
    parameters = card.config.model_dump()
    if card.type == 'model.video':
        preferences = parameters
        parameters = _video_parameters(preferences, compiled, model_context.capability, config)
        for name in ('ratio', 'resolution', 'seed', 'audio'):
            if preferences.get(name) is not None and parameters.get(name) is None:
                path = ['config', name]
                compiled.diagnostics = [
                    item for item in compiled.diagnostics
                    if not (item.code in {'VIDEO_PARAMETER_DECLARATION_MISMATCH', 'VIDEO_AUDIO_PREFERENCE_INACTIVE'} and item.target.get('path') == path)
                ]
                compiled.diagnostics.append(CanvasDiagnostic(
                    code='VIDEO_PARAMETER_OMITTED', severity='warning', blocks=[],
                    message={'ratio': '当前模式本次不发送画幅，已保留卡片偏好',
                             'resolution': '当前模式本次不发送分辨率，已保留卡片偏好',
                             'seed': '当前模式本次不发送随机种子，已保留卡片偏好',
                             'audio': '当前模式本次不发送音轨设置，已保留卡片偏好'}[name],
                    target={'card_id': card.id, 'path': path},
                ))
        # 固定交付位置按适配器实际路由取舍，独立镜头仍要求先解决跨模型承接冲突。
        owner = next(((shot, link) for shot in document.cards if shot.type == 'direction.shot'
                      for link in shot.productions if link.model_card_id == card_id), None)
        basis = document.fixed_source.shot_basis.get(owner[0].id) if owner and document.fixed_source else None
        if basis and any(row.position.position_id == owner[1].position_id for row in basis.video_positions):
            if owner[1].position_id in basis.incoming_bridges and not (
                    compiled.video_media and compiled.video_media.frames.first):
                issues.append(CanvasDiagnostic(code='BRIDGE_FRAME_REQUIRED', message='本段需要承接首帧，请采用可发送的首帧',
                    target={'card_id': card_id, 'path': ['input_bindings']}, blocks=['run']))
        elif compiled.media and owner:
            conflicts = {
                'VIDEO_REFERENCE_COMBINATION_OMITTED': '参考用途不能混用，请取消冲突用途或更换模型后再提交',
                'VIDEO_MODE_DECLARATION_MISMATCH': '模型未声明支持当前模式，请更换模型或调整参考用途',
                'VIDEO_REFERENCE_DECLARATION_MISMATCH': '参考数量超过模型声明上限，请调整参考或更换模型',
            }
            for diagnostic in compiled.diagnostics:
                message = conflicts.get(diagnostic.code)
                if diagnostic.code == 'VIDEO_PARAMETER_DECLARATION_MISMATCH':
                    field = diagnostic.target['path'][-1]
                    label = {'ratio': '画幅', 'resolution': '分辨率', 'seconds': '时长'}[field]
                    message = f'当前模式未声明支持{label} {parameters.get(field)}，请调整{label}或更换模型'
                if message:
                    diagnostic.severity = 'error'
                    diagnostic.blocks = ['run']
                    diagnostic.message = message
                    compiled.can_run = False
        if config and compiled.video_media is not None and preferences.get('audio') is not None and parameters.get('audio') is not None:
            profile = config.get('capability_profile') or {}
            mode = canvas_video_mode(compiled.video_media)
            rule = profile.get('video_modes', {}).get(mode, {})
            if rule.get('audio_switch') is False or (preferences['audio'] and rule.get('native_audio_output') is False):
                compiled.diagnostics.append(CanvasDiagnostic(
                    code='VIDEO_PARAMETER_DECLARATION_MISMATCH', severity='warning', blocks=[],
                    message='当前模型未声明支持该音轨设置，供应商可能拒绝本次请求',
                    target={'card_id': card.id, 'path': ['config', 'audio']},
                ))
    if compiled.can_run and config and card.type in ('model.image', 'model.video') and (
        compiled.text.strip() or (card.type == 'model.video' and compiled.media)
    ):
        try:
            if card.type == 'model.video':
                operation = VideoGenerationOperationInput(**parameters)
                media = compiled.video_media
            else:
                operation = ImageGenerationOperationInput(**card.config.model_dump())
                media = ImageMediaInput(references=[MediaReference(file_id=item.file_id, media_kind='image', ordinal=index)
                                                    for index, item in enumerate(compiled.media)])
            validate_media_parameters(FrozenGenerationConfig.model_validate(config), operation, media, compiled.text, canvas_submission=True)
        except ValueError as exc:
            issues.append(CanvasDiagnostic(code='INVALID_PARAMETER', message=str(exc),
                                           target={'card_id': card_id, 'path': ['config']}, blocks=['run']))
    compiled.diagnostics += issues
    compiled.can_run = compiled.can_run and not issues
    model = model_context.model
    public = {'card': card.model_dump(exclude={'show_result_cards', 'detached_results'}), 'input': compiled.model_dump(exclude={'revision', 'diagnostics', 'can_run'}),
              'model': {'id': model['id'], 'name': model['name'], 'params': without_model_credentials(model['params'] or {}) if card.type == 'model.text' else parameters} if model else {}}
    subject_warnings = [d.message for d in compiled.diagnostics if d.code.startswith("SUBJECT_IMAGE_") or d.code == "CREATIVE_REFERENCE_IMAGE_MISSING"]
    if subject_warnings:
        public["subject_warnings"] = subject_warnings
    # 展示代号、片段 ID、传输 payload 不改变实际请求或既有成果的依据哈希。
    if card.type == 'model.video' and compiled.video_media and model_context.capability:
        rule = model_context.capability.video_modes.get(canvas_video_mode(compiled.video_media))
        public['native_audio_output'] = rule.native_audio_output if rule else None
    actual = {'card_id': card.id, 'type': card.type, 'model_id': card.model_id,
              'config': parameters, 'text': compiled.text,
              'used': [item.model_dump(exclude={'token', 'basis_current', 'payload', 'frame_selection'}) for item in compiled.used],
              'media': [item.model_dump(exclude={'token', 'basis_current', 'payload', 'frame_selection'}) for item in compiled.media]}
    if card.type == 'model.video':
        actual['video_media'] = compiled.video_media.model_dump()
    return CanvasBasis(card, compiled, public, digest({'basis': actual, 'execution': model_context.execution_config}),
                       document, outputs, model_context, actual, include_dependencies)
