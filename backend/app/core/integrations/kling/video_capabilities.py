"""可灵视频模型能力声明与覆盖注册。"""

from __future__ import annotations

from dataclasses import replace
from typing import TYPE_CHECKING

from app.core.contracts.video_generation import AudioCapability
from app.core.integrations.video_capabilities import (
    VideoModelCapability, supports_video_audio_switch, validate_video_options, video_reference_mode,
)

if TYPE_CHECKING:
    from app.core.contracts.video_generation import VideoGenerationInput

_KLING_VIDEO_RATIOS = {"16:9", "9:16", "1:1"}
KLING_OMNI_SUBJECT_DEFAULT_OUTPUT = ("720p", 5)

_KLING_SECONDS = tuple(range(3, 16))
_NATIVE_AUDIO = AudioCapability(declaration="supported", connected=True)

_KLING_DEFAULT = VideoModelCapability(
    supports_seed=False,
    supports_watermark=True,
    allowed_ratios=_KLING_VIDEO_RATIOS,
    default_ratio="16:9",
    min_seconds=3,
    max_seconds=15,
)
_KLING_TURBO = replace(
    _KLING_DEFAULT,
    native_audio_output=_NATIVE_AUDIO,
    seconds_by_resolution={resolution: _KLING_SECONDS for resolution in ("720p", "1080p")},
    default_output_by_mode={"text_to_video": ("720p", 5), "first_frame": ("720p", 5)},
)
_KLING_OMNI = replace(
    _KLING_DEFAULT,
    supports_subject_image_reference=True,
    native_audio_output=_NATIVE_AUDIO,
    seconds_by_resolution={resolution: _KLING_SECONDS for resolution in ("720p", "1080p", "4k")},
    default_output_by_mode={
        "text_to_video": ("720p", 5), "first_frame": ("720p", 5), "first_last_frames": ("720p", 5),
        "subject_reference": KLING_OMNI_SUBJECT_DEFAULT_OUTPUT,
        "reference_images": KLING_OMNI_SUBJECT_DEFAULT_OUTPUT,
    },
    default_audio=False,
)

KLING_4_MODELS = frozenset({"kling-4.0", "kling-4.0-flash"})


def _kling_4_capability(*, flash: bool) -> VideoModelCapability:
    resolutions = ("720p",) if flash else ("720p", "1080p", "4k")
    seconds = tuple(range(3, 21 if flash else 31))
    modes = ("text_to_video", "first_frame", "reference_images", "reference_videos", "edit_video")
    if not flash:
        modes += ("first_last_frames", "key_frames")
    output = ("720p" if flash else "1080p", 10)
    return replace(
        _KLING_DEFAULT, allowed_ratios={"21:9", "16:9", "9:16", "1:1", "4:3", "3:4", "auto"},
        max_seconds=seconds[-1], native_audio_output=_NATIVE_AUDIO,
        seconds_by_resolution={size: seconds for size in resolutions},
        default_output_by_mode=dict.fromkeys(modes, output),
    )


_KLING_4 = {name: _kling_4_capability(flash=name.endswith("-flash")) for name in KLING_4_MODELS}

_KLING_MODEL_OVERRIDES: dict[str, VideoModelCapability] = {
    **_KLING_4,
    "kling-3.0-turbo": _KLING_TURBO,
    "kling-3.0": _KLING_OMNI,
}


def register_kling_video_capability(*, model_prefix: str, capability: VideoModelCapability) -> None:
    """注册按模型前缀匹配的可灵视频能力覆盖。"""
    prefix = model_prefix.strip().lower()
    if not prefix:
        raise ValueError("model_prefix must not be empty")
    _KLING_MODEL_OVERRIDES[prefix] = capability


def clear_kling_video_capability_overrides() -> None:
    """清除运行时覆盖并恢复可灵内置模型规则。"""
    _KLING_MODEL_OVERRIDES.clear()
    _KLING_MODEL_OVERRIDES.update(
        {
            **_KLING_4,
            "kling-3.0-turbo": _KLING_TURBO,
            "kling-3.0": _KLING_OMNI,
        }
    )


def resolve_kling_video_capability(model: str | None) -> VideoModelCapability:
    """按最长模型前缀选择可灵视频能力，未知模型使用公共交集。"""
    value = (model or "").strip().lower()
    overrides = sorted(
        _KLING_MODEL_OVERRIDES.items(),
        key=lambda item: len(item[0]),
        reverse=True,
    )
    for prefix, capability in overrides:
        if value.startswith(prefix):
            return capability
    return _KLING_DEFAULT


def validate_kling_video_options(input_: VideoGenerationInput) -> None:
    """在请求可灵前校验项目通用视频参数是否可映射。"""
    from app.core.integrations.video_adapter_usage import resolve_video_adapter_usage

    name = (input_.model or "").strip().lower()
    if name in KLING_4_MODELS:
        _validate_kling_4_options(input_, _KLING_4[name])
        return
    validate_video_options(provider="kling", model=input_.model, input_=input_)
    usage = resolve_video_adapter_usage(provider="kling", model=input_.model)
    if not usage.model_supported:
        raise ValueError("Kling video model must be kling-3.0 or kling-3.0-turbo")
    frames = input_.frame_references
    if frames.key_frames:
        raise ValueError("Kling 3.0 Omni image-to-video does not support key_frame")
    references = (frames.first_frame, frames.last_frame)
    first, last = (bool(ref.strip()) if isinstance(ref, str) else bool(ref) for ref in references)
    if last and "last_frame" not in usage.frame_roles:
        raise ValueError("Kling 3.0 Turbo does not support last_frame")
    if last and not first:
        raise ValueError("Kling image-to-video requires first_frame")

    mode = "reference_images" if input_.reference_images else video_reference_mode(
        first=first, last=last, keys=False, subjects=bool(input_.subject_references),
    )
    capability = resolve_kling_video_capability(input_.model)
    if input_.resolution is not None and (
        mode not in capability.default_output_by_mode
        or (not input_._canvas_output_preferences and input_.resolution not in capability.seconds_by_resolution)
    ):
        raise ValueError("resolution is not supported in this Kling video mode")
    if input_.audio is not None and not supports_video_audio_switch("kling", input_.model, mode):
        raise ValueError("audio is not supported in this Kling video mode")


def _validate_kling_4_options(input_: VideoGenerationInput, capability: VideoModelCapability) -> None:
    """Verify the roles and hard limits of the modern video endpoint."""
    frames = input_.frame_references
    if input_.subject_references:
        raise ValueError("命名主体参考需要独立的可灵主体接入")
    if input_.seed is not None:
        raise ValueError("可灵 4.0 不支持 seed")
    if len(input_.reference_videos) + int(bool(input_.base_video)) > 5:
        raise ValueError("最多采用 5 段参考视频")
    if len(input_.reference_images) > 10:
        raise ValueError("最多采用 10 张参考图")
    frame_count = int(bool(frames.first_frame)) + int(bool(frames.last_frame)) + len(frames.key_frames)
    if frame_count + len(input_.reference_images) + len(input_.reference_videos) + int(bool(input_.base_video)) > 15:
        raise ValueError("最多采用 15 项参考素材")
    if not input_._canvas_output_preferences and input_.resolution is not None and input_.resolution not in capability.seconds_by_resolution:
        raise ValueError("resolution is not supported by this Kling model")
    if "key_frames" not in capability.default_output_by_mode and (frames.last_frame or frames.key_frames):
        raise ValueError("可灵 4.0 Flash 只支持首帧参考")
    if not (input_.prompt or "").strip():
        raise ValueError("可灵 4.0 需要提示词")
