"""从已接入 DTO 和适配器能力派生画布选项，不依赖界面示例模型名。"""
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession
from app.core.contracts.model_capabilities import EffectiveModelCapabilities
from app.core.contracts.video_generation import AudioCapability
from app.services.llm.model_capabilities import model_operation_capabilities
from app.core.integrations.image_capabilities import resolve_image_capability, resolve_image_mode, DEFAULT_VIDEO_REFERENCE_RATIO_SIZE_MAP
from app.core.integrations.video_capabilities import resolve_video_capability
from app.core.integrations.video_adapter_usage import resolve_video_adapter_usage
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


async def model_capability(db: AsyncSession, model_id: str) -> CanvasModelCapability:
    """选定模型的真实选项；文本 DTO 只接收文本，没有逐卡参数覆盖。"""
    model = await get_or_404(db, Model, model_id, detail='Model not found')
    provider = await get_or_404(db, Provider, model.provider_id, detail='Provider not found')
    key = provider.provider_key
    result = CanvasModelCapability(model_id=model.id, modality=model.category, input_ports=['text'])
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
        result.video_modes = model_operation_capabilities(model, provider, "video_generation").video_modes
        cap = resolve_video_capability(provider=key, model=model.name)
        usage = resolve_video_adapter_usage(provider=key, model=model.name)
        result.native_audio_output = cap.native_audio_output
        result.audio_switch = cap.audio_switch
        result.audio_reference_input = cap.audio_reference_input
        # 画布用途按原展示顺序投影；OpenAI 有意只开放首帧。
        roles = [role for role in ('first_frame', 'last_frame', 'key_frame') if role in usage.frame_roles
                 and (key != 'openai' or role == 'first_frame')]
        result.input_ports.extend(roles)
        if 'image' in usage.subject_media_kinds and cap.supports_subject_image_reference:
            result.input_ports.append('subject_image')
        if 'video' in usage.subject_media_kinds and cap.supports_subject_video_reference:
            result.input_ports.append('subject_video')
        result.ratios = sorted(cap.allowed_ratios or {'16:9'})
        result.min_seconds, result.max_seconds = cap.min_seconds, cap.max_seconds
        result.supports_seed = cap.supports_seed
        result.supports_subject_reference_with_frame_reference = False
        for name in ('max_subjects', 'max_images_per_subject', 'max_videos_per_subject', 'max_media_per_subject', 'max_total_subject_videos'):
            setattr(result, name, getattr(cap, name))
    return result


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
    files = [item.file_id for item in media]
    if not capability.supports_duplicate_reference_images and len(files) != len(set(files)):
        issues.append(('DUPLICATE_MEDIA_UNSUPPORTED', '当前模型不支持不同来源使用同一图片文件'))
    return issues


def parameter_diagnostics(card: ModelCard, capability: CanvasModelCapability, *, has_reference: bool = False) -> list[dict]:
    """保存允许不完整配置；编译/预检和界面共享有效参数诊断。"""
    issues = []
    def issue(field, message):
        issues.append({'code': 'INVALID_PARAMETER', 'severity': 'error', 'message': message,
                       'target': {'card_id': card.id, 'path': ['config', field]}, 'blocks': ['run']})
    if card.type != 'model.' + capability.modality:
        issue('model_id', '模型类别与卡片不匹配')
    config = card.config.model_dump()
    ratio = config.get('ratio', config.get('target_ratio'))
    image_mode = image_mode_capability(capability, has_reference) if card.type == 'model.image' else None
    profiles = image_mode.resolution_profiles if image_mode else capability.resolution_profiles
    if image_mode and not image_mode.supported:
        if not has_reference:
            issue('model_id', '当前模型不支持文生图')
        return issues
    ratios = profiles if image_mode else capability.ratios
    if ratio and ratio not in ratios:
        issue('ratio' if card.type == 'model.video' else 'target_ratio', '当前模型不支持该画幅')
    if card.type == 'model.video' and not ratio:
        issue('ratio', '请选择视频画幅')
    seconds = config.get('seconds')
    if seconds is not None and ((capability.min_seconds is not None and seconds < capability.min_seconds)
                                or (capability.max_seconds is not None and seconds > capability.max_seconds)):
        issue('seconds', '时长超出模型允许范围')
    if config.get('seed') is not None and not capability.supports_seed:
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
