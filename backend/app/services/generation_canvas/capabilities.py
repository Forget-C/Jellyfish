"""从已接入 DTO 和适配器能力派生画布选项，不依赖界面示例模型名。"""
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession
from app.core.contracts.model_capabilities import EffectiveModelCapabilities, ModelCapabilityProfile, VideoModeDeclaration, VideoOperationMode
from app.core.contracts.media import VideoMediaInput
from app.core.contracts.video_generation import AudioCapability
from app.services.llm.model_capabilities import model_operation_capabilities
from app.core.integrations.kling.omni import OMNI_IMAGE_LIMIT
from app.core.integrations.model_capabilities import describe_media_adapter, model_profile
from app.core.integrations.image_capabilities import resolve_image_capability, resolve_image_mode, DEFAULT_VIDEO_REFERENCE_RATIO_SIZE_MAP
from app.core.integrations.video_capabilities import resolve_video_capability, supports_video_audio_switch, video_output_issue, video_reference_mode
from app.models.llm import Model, Provider
from app.schemas.generation_canvas import CanvasImageModeCapability, CanvasModelCapability, CanvasResolvedOutput, ModelCard
from app.services.common import get_or_404


def canvas_text_response_mode(capabilities: EffectiveModelCapabilities) -> Literal['streaming', 'non_streaming'] | None:
    """文本卡优先使用原生流式，且输入与输出都有效时才可执行。"""
    if not capabilities.text_inputs or not capabilities.text_outputs:
        return None
    if capabilities.native_streaming:
        return 'streaming'
    return 'non_streaming' if capabilities.non_streaming else None


async def model_capability(db: AsyncSession, model_id: str, *, video_planning: bool = False) -> CanvasModelCapability:
    """选定模型的真实选项；文本 DTO 只接收文本，没有逐卡参数覆盖。"""
    model = await get_or_404(db, Model, model_id, detail='Model not found')
    provider = await get_or_404(db, Provider, model.provider_id, detail='Provider not found')
    key = provider.provider_key
    result = CanvasModelCapability(model_id=model.id, modality=model.category, input_ports=['text'],
                                   max_prompt_chars=(model.capability_profile or {}).get('max_prompt_chars'))
    if model.category != 'video':
        result.native_audio_output = AudioCapability(declaration='unsupported')
        result.audio_switch = AudioCapability(declaration='unsupported')
        result.audio_reference_input = AudioCapability(declaration='unsupported')
    if model.category == 'text':
        result.text_capabilities = model_operation_capabilities(model, provider, 'chat').features
        if not result.text_capabilities.text_inputs:
            result.input_ports = []
    if model.category == 'image':
        cap = resolve_image_capability(provider=key, model=model.name)
        profiles = cap.ratio_size_profiles or DEFAULT_VIDEO_REFERENCE_RATIO_SIZE_MAP
        modes = model_operation_capabilities(model, provider, "image_generation").image_modes
        reference_mode = resolve_image_mode(key, 1)
        for mode, limits in modes.items():
            supported = limits.supported is not False and (mode != reference_mode or limits.max_reference_images != 0)
            available_profiles = {}
            if supported:
                for ratio, sizes in profiles.items():
                    if limits.ratios is not None and ratio not in limits.ratios:
                        continue
                    available = {profile: size for profile, size in sizes.items()
                                 if (limits.resolution_profiles is None or profile in limits.resolution_profiles)
                                 and (limits.sizes is None or size in limits.sizes)}
                    if available:
                        available_profiles[ratio] = available
            result.image_modes[mode] = CanvasImageModeCapability(
                supported=supported, resolution_profiles=available_profiles,
                default_resolution_profile=cap.default_resolution_profile or "standard",
                max_count=limits.max_outputs or cap.max_n or 10, max_reference_images=limits.max_reference_images,
            )
        reference = result.image_modes.get(reference_mode)
        if reference and reference.supported:
            result.input_ports.append('image')
        generation = result.image_modes.get('text_to_image')
        result.resolution_profiles = generation.resolution_profiles if generation else {}
        result.ratios = sorted(result.resolution_profiles)
        result.min_count = cap.min_n or 1
        result.max_count = generation.max_count if generation else cap.max_n or 10
        result.reference_max_count = reference.max_count if reference else None
        result.max_reference_images = reference.max_reference_images if reference else None
        result.supports_duplicate_reference_images = cap.supports_duplicate_reference_images
    if model.category == 'video':
        operation = model_operation_capabilities(model, provider, "video_generation", planning=video_planning)
        result._declared_video_modes = canvas_video_modes(key, operation.video_modes)
        baseline = model_profile(key, model.name, 'video')
        adapter_modes = canvas_video_modes(key, {
            mode: rule.model_copy(update={'supported': rule.supported and baseline.video_modes[mode].supported})
            for mode, rule in describe_media_adapter(key, model.name, 'video').video_modes.items()
        })
        ordinary_video = result._declared_video_modes.get('reference_videos')
        allows_edit = ordinary_video is not None and ordinary_video.supported and 'video' in (ordinary_video.reference_kinds or ())
        result.video_modes = {
            mode: declared.model_copy(update={
                'supported': adapter_modes[mode].supported and (mode != 'edit_video' or allows_edit),
                'reference_kinds': adapter_modes[mode].reference_kinds,
                'max_references': adapter_modes[mode].max_references,
            })
            for mode, declared in result._declared_video_modes.items()
        }
        # 没有全局时长上限的适配器不会投影分辨率时长，分镜仍须遵循模型声明。
        if video_planning:
            profile = ModelCapabilityProfile.model_validate(model.capability_profile or {})
            for mode, rule in result.video_modes.items():
                if mode in profile.video_modes and not rule.duration_by_resolution:
                    rule.duration_by_resolution = profile.video_modes[mode].duration_by_resolution
        # Adapter mappings determine whether the canvas can send an audio setting.
        for mode, rule in result.video_modes.items():
            rule.audio_switch = supports_video_audio_switch(key, model.name, mode)
        cap = resolve_video_capability(provider=key, model=model.name)
        from app.core.integrations.kling.video_capabilities import KLING_4_MODELS
        from app.core.integrations.vidu.q3 import Q3_MODELS
        result._kling_4_references = key == "kling" and model.name in KLING_4_MODELS
        result._kling_3_ordinary_image_ids = key == "kling" and model.name.strip().lower() == "kling-3.0"
        result._vidu_q3_references = key == 'vidu' and model.name in Q3_MODELS
        result.requires_first_frame_for_last_frame = key == 'vidu' or (key == 'kling' and model.name.strip().lower() == 'kling-3.0')
        result.video_default_outputs = cap.default_outputs()
        result.native_audio_output = cap.native_audio_output
        result.audio_switch = cap.audio_switch
        result.audio_reference_input = cap.audio_reference_input
        result.input_ports.extend(port for port in video_reference_ports(result.video_modes))
        subject_mode = result.video_modes.get('subject_reference')
        if key == 'kling' and model.name.strip().lower() == 'kling-3.0':
            declared = ((model.capability_profile or {}).get('video_modes') or {}).get('subject_reference') or {}
            result.can_enable_subject_images = declared.get('supported') is True and declared.get('reference_kinds') == []
            result.advisory_subject_image_limit = min(OMNI_IMAGE_LIMIT, subject_mode.max_references) if subject_mode and subject_mode.max_references is not None else OMNI_IMAGE_LIMIT
        result.ratios = sorted(cap.allowed_ratios or {'16:9'})
        result.min_seconds, result.max_seconds = cap.min_seconds, cap.max_seconds
        result.supports_seed = cap.supports_seed
        result.supports_subject_reference_with_frame_reference = False
        for name in ('max_subjects', 'max_images_per_subject', 'max_videos_per_subject', 'max_media_per_subject', 'max_total_subject_videos'):
            setattr(result, name, getattr(cap, name))
    return result


def video_reference_ports(modes: dict[VideoOperationMode, VideoModeDeclaration]) -> list[str]:
    """Project usable video modes to their individual input ports."""
    supported = {name for name, rule in modes.items() if rule.supported}
    ports = [port for port, candidates in (
        ('first_frame', {'first_frame', 'first_last_frames'}),
        ('last_frame', {'first_last_frames'}),
        ('key_frame', {'key_frames'}),
        ('reference_image', {'reference_images', 'reference_videos', 'edit_video'}),
        ('base_video', {'edit_video'}),
        ('reference_video', {'reference_videos'}),
    ) if candidates & supported]
    if 'subject_reference' in supported:
        ports.extend('subject_' + kind for kind in ('image', 'video')
                     if kind in (modes['subject_reference'].reference_kinds or ()))
    return ports


def canvas_video_modes(
    provider_key: str, modes: dict[VideoOperationMode, VideoModeDeclaration],
) -> dict[VideoOperationMode, VideoModeDeclaration]:
    """Project the effective modes through the canvas's own reference policies."""
    return {mode: rule.model_copy(update={
        'supported': bool(rule.supported and rule.ratios != []
                          and (provider_key != 'openai' or mode in ('text_to_video', 'first_frame'))
                          and (mode == 'text_to_video' or (rule.reference_kinds and (
                              rule.max_references is None
                              or rule.max_references >= (2 if mode == 'first_last_frames' else 1))))),
        'combine_subjects_and_frames': False,
    }) for mode, rule in modes.items()}


def video_planning_seconds(capability: CanvasModelCapability, rule: VideoModeDeclaration, resolution: str | None) -> list[int]:
    """分镜选模和制作共用声明范围、分辨率限制与单段 600 秒上限。"""
    if capability.modality != 'video' or not rule.supported:
        return []
    if not rule.duration_by_resolution and (capability.min_seconds is None or capability.max_seconds is None):
        return []
    low = max(1, capability.min_seconds or 1)
    high = min(600, capability.max_seconds if capability.max_seconds is not None else 600)
    return [seconds for seconds in range(low, high + 1) if not video_output_issue(rule, resolution, seconds)]


def video_timing(capability: CanvasModelCapability) -> dict:
    """Project the frozen duration limits and mode-specific options for shot planning."""
    return capability.model_dump(mode='json', include={
        'model_id': True, 'min_seconds': True, 'max_seconds': True, 'video_default_outputs': True,
        'video_modes': {'__all__': {'supported', 'duration_by_resolution', 'reference_kinds', 'max_references'}},
    }, exclude_none=True)


def canvas_video_mode(media: VideoMediaInput) -> VideoOperationMode:
    """Classify the media actually included in canvas input compilation."""
    if media.base_video:
        return 'edit_video'
    if media.reference_videos:
        return 'reference_videos'
    if media.reference_images:
        return "reference_images"
    frames = media.frames
    return video_reference_mode(first=bool(frames.first), last=bool(frames.last),
                                keys=bool(frames.keys), subjects=bool(media.subjects))


def canvas_video_ratios(capability: CanvasModelCapability, mode: VideoOperationMode | None) -> list[str]:
    """Use each effective mode's ratios, inheriting the adapter defaults when none are declared."""
    rule = capability.video_modes.get(mode) if mode else None
    return rule.ratios if rule and rule.ratios is not None else capability.ratios


def canvas_video_parameters(config: dict, capability: CanvasModelCapability, media: VideoMediaInput) -> dict:
    """Resolve effective output options for this run, preserving the saved preferences."""
    mode = canvas_video_mode(media)
    rule = capability.video_modes.get(mode)
    params = dict(config)
    if not config.get('ratio'):
        ratios = canvas_video_ratios(capability, mode)
        if ratios and (rule is None or rule.supported):
            params['ratio'] = '16:9' if '16:9' in ratios else ratios[0]
    if rule and rule.supported and rule.audio_switch:
        params['audio'] = effective_video_audio(capability, mode, config.get('audio'))
    else:
        params['audio'] = None
    return params


def effective_video_audio(capability: CanvasModelCapability, mode: VideoOperationMode, preference: bool | None) -> bool | None:
    if preference is not None:
        return preference
    defaults = capability.video_default_outputs.get(mode)
    return defaults.audio if defaults else None


def video_reference_issues(capability: CanvasModelCapability, media: VideoMediaInput) -> list[tuple[str, str]]:
    """Checks that require the complete set of actual canvas references."""
    frames = media.frames
    if not media.base_video and not media.reference_videos and media.reference_images and (media.subjects or frames.keys or frames.first or frames.last):
        return [("REFERENCE_MODE_CONFLICT", "普通参考图片与命名主体或帧参考不能同时提交，请选择一种用途")]
    if len(media.reference_videos) > 5 and capability._kling_4_references:
        return [("VIDEO_REFERENCE_LIMIT_EXCEEDED", "最多采用 5 段参考视频")]
    if frames.last and not frames.first and capability.requires_first_frame_for_last_frame:
        return [('FIRST_FRAME_REQUIRED', '当前模型使用尾帧时需要先采用首帧')]
    kinds = ['image'] * (int(bool(frames.first)) + int(bool(frames.last)) + len(frames.keys))
    kinds += ["image"] * len(media.reference_images) + ["video"] * len(media.reference_videos)
    kinds += [reference.media_kind for group in media.subjects for reference in group.media]
    return video_mode_reference_issues(capability, canvas_video_mode(media), kinds)


def video_mode_reference_issues(
    capability: CanvasModelCapability, mode: VideoOperationMode, kinds: list[str],
) -> list[tuple[str, str]]:
    """Evaluate declared reference constraints for actual or proposed video input."""
    rule = capability.video_modes.get(mode)
    if rule is None:
        return []
    if not rule.supported:
        return [('VIDEO_MODE_UNSUPPORTED', '当前模型不支持已采用素材对应的视频模式')]
    if mode == 'subject_reference' and capability.advisory_subject_image_limit is not None and set(kinds) == {'image'}:
        limit = capability.advisory_subject_image_limit
        if len(kinds) > limit:
            return [('SUBJECT_IMAGE_COUNT_WARNING', f'已选 {len(kinds)} 张可用主体图，限制为 {limit} 张。继续将提交全部图片，也可返回画布解除关联。')]
    if rule.max_references is not None and len(kinds) > rule.max_references:
        return [('VIDEO_REFERENCE_LIMIT_EXCEEDED', '实际提交参考素材数量超出当前模式范围')]
    if rule.reference_kinds is not None and any(kind not in rule.reference_kinds for kind in kinds):
        return [('VIDEO_REFERENCE_KIND_UNSUPPORTED', '当前模式不支持此类参考素材')]
    return []


def image_mode_capability(capability: CanvasModelCapability, has_reference: bool) -> CanvasImageModeCapability | None:
    """图片卡只在实际输入包含参考后进入适配器的参考操作。"""
    modes = capability.image_modes
    if has_reference:
        return modes.get('edit') or modes.get('reference_image')
    return modes.get('text_to_image')


def image_reference_issues(capability: CanvasModelCapability, media: list[CanvasResolvedOutput]) -> list[tuple[str, str]]:
    """校验同一次图片请求中实际采用的参考图，保留各项可修复的诊断。"""
    reference = image_mode_capability(capability, True)
    limit = reference.max_reference_images if reference else capability.max_reference_images
    issues = []
    if limit is not None and len(media) > limit:
        issues.append(('REFERENCE_COUNT_EXCEEDED', '实际提交图片数量超出模型允许范围'))
    files = [item.file_id for item in media if item.file_id]
    if not capability.supports_duplicate_reference_images and len(files) != len(set(files)):
        issues.append(('DUPLICATE_MEDIA_UNSUPPORTED', '当前模型不支持不同来源使用同一图片文件'))
    return issues


def parameter_diagnostics(card: ModelCard, capability: CanvasModelCapability, *, has_reference: bool = False,
                          video_mode: VideoOperationMode | None = None, canvas_submission: bool = False) -> list[dict]:
    """保存允许不完整配置；编译/预检和界面共享有效参数诊断。"""
    issues = []
    def issue(field, message):
        issues.append({'code': 'INVALID_PARAMETER', 'severity': 'error', 'message': message,
                       'target': {'card_id': card.id, 'path': ['config', field]}, 'blocks': ['run']})
    if card.model_modality != capability.modality:
        issue('model_id', '模型类别与卡片不匹配')
    config = card.config.model_dump()
    ratio = config.get('ratio', config.get('target_ratio'))
    image_mode = image_mode_capability(capability, has_reference) if card.type == 'model.image' else None
    profiles = image_mode.resolution_profiles if image_mode else capability.resolution_profiles
    if image_mode and not image_mode.supported:
        if not has_reference:
            issue('model_id', '当前模型不支持文生图')
        return issues
    ratios = profiles if image_mode else canvas_video_ratios(capability, video_mode)
    def video_output_issue_at(field, message):
        if canvas_submission:
            issues.append({'code': 'VIDEO_PARAMETER_DECLARATION_MISMATCH', 'severity': 'warning',
                           'message': message, 'target': {'card_id': card.id, 'path': ['config', field]}, 'blocks': []})
        else:
            issue(field, message)

    if ratio and ratio not in ratios:
        if card.type == 'model.video':
            video_output_issue_at('ratio', '当前模型未声明支持该画幅，供应商可能拒绝本次请求')
        else:
            issue('target_ratio', '当前模型不支持该画幅')
    if card.type == 'model.video' and not canvas_submission and not ratio and not (video_mode and ratios):
        issue('ratio', '请选择视频画幅')
    seconds = config.get('seconds')
    if seconds is not None and ((capability.min_seconds is not None and seconds < capability.min_seconds)
                                or (capability.max_seconds is not None and seconds > capability.max_seconds)):
        video_output_issue_at('seconds', '当前模型未声明支持该时长，供应商可能拒绝本次请求')
    video_rule = capability.video_modes.get(video_mode) if video_mode else None
    if video_mode and config.get('audio') is not None and not (video_rule and video_rule.supported and video_rule.audio_switch):
        issues.append({'code': 'VIDEO_AUDIO_PREFERENCE_INACTIVE', 'severity': 'warning',
                       'message': '本次不发送音轨设置，卡片偏好已保留', 'blocks': [],
                       'target': {'card_id': card.id, 'path': ['config', 'audio']}})
    if video_rule and video_rule.supported:
        declared_default = capability.video_default_outputs.get(video_mode)
        defaults = (declared_default.resolution, declared_default.seconds) if declared_default else None
        output_issue = video_output_issue(video_rule, config.get('resolution'), seconds, defaults)
        if output_issue == 'resolution':
            video_output_issue_at('resolution', '当前视频模式未声明支持该分辨率，供应商可能拒绝本次请求')
        elif output_issue == 'seconds':
            video_output_issue_at('seconds', '当前模式及分辨率未声明支持该时长，供应商可能拒绝本次请求')
    if config.get('seed') is not None and not capability.supports_seed and not (canvas_submission and card.type == 'model.video'):
        issue('seed', '当前模型不支持随机种子')
    if card.type == 'model.video' and config.get('seed') is not None and not -1 <= config['seed'] <= 4294967295:
        issue('seed', '随机种子须为 -1 或 [0, 2^32-1]')
    count = config.get('count')
    maximum = image_mode.max_count if image_mode else capability.max_count
    if not image_mode and has_reference and capability.reference_max_count is not None:
        maximum = capability.reference_max_count
    if count is not None and not capability.min_count <= count <= maximum:
        issue('count', '图片数量超出模型允许范围')
    profile = config.get('resolution_profile') or (image_mode.default_resolution_profile if image_mode else None)
    if profile and ratio in ratios and profile not in profiles.get(ratio, {}):
        issue('resolution_profile', '当前模型不支持该分辨率档位')
    return issues
