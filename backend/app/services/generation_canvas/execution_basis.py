"""画布固定依据：纯编译、公开投影及固定快照，不读取可变配置或推进任务。"""
from dataclasses import dataclass, field
import hashlib
import json
from fastapi import HTTPException
from app.core.contracts.generation_canvas import DesignTextPayload, InputBinding
from app.core.contracts.generation import FrozenGenerationConfig, ImageGenerationOperationInput, VideoGenerationOperationInput
from app.core.contracts.media import ImageMediaInput, MediaReference
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.integrations.image_capabilities import resolve_image_mode
from app.core.integrations.model_capabilities import describe_operation
from app.core.integrations.media_validation import validate_media_parameters
from app.schemas.generation_canvas import (
    CanvasCompiledInput, CanvasDiagnostic, CanvasDocument, CanvasModelCapability,
    CanvasResolvedOutput, ModelCard,
)
from app.services.generation_canvas.capabilities import canvas_text_response_mode, canvas_video_mode, canvas_video_parameters, canvas_video_ratios
from app.services.generation_canvas.compiler import compile_card, prompt_references
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.llm.task_execution import runtime_generation_config


def digest(value) -> str:
    """规范化 JSON 摘要用于依据比较及原请求核实。"""
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()


def _public_parameters(value):
    if isinstance(value, dict):
        sensitive = {'api_key', 'api_secret', 'openai_api_key', 'authorization', 'password', 'access_token'}
        return {key: _public_parameters(item) for key, item in value.items() if key.lower() not in sensitive}
    if isinstance(value, list):
        return [_public_parameters(item) for item in value]
    return value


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
    _include_acceptance: bool = field(default=True, repr=False)
    _include_dependencies: bool = field(default=True, repr=False)

    @property
    def capability(self) -> CanvasModelCapability | None:
        """供检查和预览复用已解析的公开能力。"""
        return self._model_context.capability

    def matches_snapshot(self, stored_hash: str, snapshot: dict | None) -> bool:
        """Compare legacy outputs using admitted route facts without fetching old credentials."""
        if self.basis_hash == stored_hash:
            return True
        original = (snapshot or {}).get('execution_config')
        current = self._model_context.execution_config
        if (not isinstance(original, dict) or not current or not self.card.model_id
                or original.get('runtime_model_id')):
            return False
        try:
            prior = runtime_generation_config(FrozenGenerationConfig.model_validate(original), self.card.model_id)
        except ValueError:
            return False
        normalized = prior.model_dump(mode='json')
        if self.card.type == 'model.text' and 'capability_profile' not in original:
            current = {key: value for key, value in current.items() if key != 'capability_profile'}
        return normalized == current and digest({'basis': self._actual, 'execution': original}) == stored_hash

    def submission_inputs_hash(self) -> str:
        """Bind the input and private route independently of the effective capability hashes."""
        execution = self._model_context.execution_config
        route = ({name: value for name, value in execution.items()
                  if name not in {'capability_profile', 'text_response_mode'}} if execution is not None else None)
        actual = {**self._actual, 'config': self.card.config.model_dump()}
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
                video_audio=digest([rule.native_audio_output, rule.audio_switch] if rule else None),
            )
        return hashes

    def video_parameters(self) -> dict:
        """Supply the same video parameters used by preflight to the admitted task."""
        return _video_parameters(self.card.config.model_dump(), self.compiled, self.capability)

    def adopted_design_bindings(self) -> dict[str, list[InputBinding]]:
        """Stable direct relations of available designs included in the compiled input."""
        used_ids = {item.source.card_id for item in self.compiled.used
                    if item.available and isinstance(item.payload, DesignTextPayload)}
        return {card.id: card.input_bindings for card in self._document.cards if card.id in used_ids}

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
                pending.extend(ref.card_id for ref in dependency_sources(source, self._document.id))
        return sorted(observed)

    def to_snapshot(self) -> dict:
        """固定直接来源及所采用设计的有效字段来源，不遍历任意祖先。"""
        used_sources = {ref.source.card_id for ref, _ in prompt_references(self.card)}
        used_sources.update(item.source.card_id for item in self.compiled.used)
        from app.services.generation_canvas.design_references import effective_design_references
        cards = {card.id: card for card in self._document.cards}
        for source_id in tuple(used_sources):
            if source_id in cards:
                used_sources.update(ref.source.card_id for ref, _, _ in effective_design_references(cards[source_id], cards))
        context = self._model_context
        return {'document': self._document.model_dump(), 'revision': self.compiled.revision,
            'include_acceptance': self._include_acceptance,
            'include_dependencies': self._include_dependencies,
            'outputs': {key: [item.model_dump() for item in values] for key, values in self._outputs.items() if key in used_sources},
            'execution_config': context.execution_config,
            'capability': context.capability.model_dump() if context.execution_config and context.capability else None}


def _video_parameters(config: dict, compiled: CanvasCompiledInput, capability: CanvasModelCapability | None) -> dict:
    if capability and compiled.video_media is not None:
        return canvas_video_parameters(config, capability, compiled.video_media)
    return config


def build_basis(document: CanvasDocument, card_id: str, outputs: dict[str, list[CanvasResolvedOutput]],
                *, revision: int, model_context: CanvasModelContext, context: CanvasOutputContext | None = None,
                include_acceptance: bool = True, include_dependencies: bool = True) -> CanvasBasis:
    """使用已取得的配置编译，并以同一输入产生公开依据和私有配置参与的哈希。"""
    context = context or CanvasOutputContext(document, whole_designs=include_dependencies)
    card = context.cards.get(card_id)
    if not isinstance(card, ModelCard):
        raise HTTPException(404, 'Model card not found')
    compiled = compile_card(document, card_id, model_outputs=outputs, capability=model_context.capability, context=context, include_acceptance=include_acceptance, include_dependencies=include_dependencies)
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
        parameters = _video_parameters(parameters, compiled, model_context.capability)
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
            validate_media_parameters(FrozenGenerationConfig.model_validate(config), operation, media, compiled.text)
        except ValueError as exc:
            issues.append(CanvasDiagnostic(code='INVALID_PARAMETER', message=str(exc),
                                           target={'card_id': card_id, 'path': ['config']}, blocks=['run']))
    compiled.diagnostics += issues
    compiled.can_run = compiled.can_run and not issues
    model = model_context.model
    public = {'card': card.model_dump(exclude={'show_result_cards', 'detached_results'}), 'input': compiled.model_dump(exclude={'revision', 'diagnostics', 'can_run'}),
              'model': {'id': model['id'], 'name': model['name'], 'params': _public_parameters(model['params']) if card.type == 'model.text' else parameters} if model else {}}
    # 展示代号、片段 ID、传输 payload 不改变实际请求或既有成果的依据哈希。
    actual = {'card_id': card.id, 'type': card.type, 'model_id': card.model_id,
              'config': parameters, 'text': compiled.text,
              'used': [item.model_dump(exclude={'token', 'basis_current', 'payload', 'frame_selection'}) for item in compiled.used],
              'media': [item.model_dump(exclude={'token', 'basis_current', 'payload', 'frame_selection'}) for item in compiled.media]}
    targets = [{'source': item.source.model_dump(), 'state': item.payload.frame_target_state.model_dump(exclude={'label'})}
               for item in compiled.used if getattr(item.payload, 'frame_target_state', None)]
    if targets:
        actual['design_frame_targets'] = targets
    if card.type == 'model.video':
        actual['video_media'] = compiled.video_media.model_dump()
    return CanvasBasis(card, compiled, public, digest({'basis': actual, 'execution': model_context.execution_config}),
                       document, outputs, model_context, actual, include_acceptance, include_dependencies)
