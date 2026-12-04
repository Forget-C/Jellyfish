"""Vidu 视频模型能力声明与覆盖注册。"""

from __future__ import annotations

from dataclasses import replace
from typing import TYPE_CHECKING

from app.core.contracts.video_generation import AudioCapability

from app.core.integrations.vidu.q3 import Q3_MODELS, SUBJECT_MODELS, official_modes
from app.core.integrations.video_capabilities import VideoModelCapability

if TYPE_CHECKING:
    from app.core.contracts.video_generation import VideoGenerationInput

_VIDU_COMMON_RATIOS = {"16:9", "9:16", "1:1"}
_VIDU_Q2_Q3_RATIOS = {"16:9", "9:16", "1:1", "3:4", "4:3"}

_VIDU_DEFAULT = VideoModelCapability(
    supports_seed=True,
    supports_watermark=False,
    allowed_ratios=_VIDU_COMMON_RATIOS,
    default_ratio="16:9",
    min_seconds=1,
    max_seconds=16,
)
_VIDU_Q2_Q3 = VideoModelCapability(
    supports_seed=True,
    supports_watermark=False,
    allowed_ratios=_VIDU_Q2_Q3_RATIOS,
    default_ratio="16:9",
    min_seconds=1,
    max_seconds=16,
    supports_subject_image_reference=True,
    max_subjects=7,
    max_images_per_subject=3,
    max_media_per_subject=3,
)
_VIDU_Q2 = VideoModelCapability(
    supports_seed=True,
    supports_watermark=False,
    allowed_ratios=_VIDU_Q2_Q3_RATIOS,
    default_ratio="16:9",
    min_seconds=1,
    max_seconds=10,
    supports_subject_image_reference=True,
    max_subjects=7,
    max_images_per_subject=3,
    max_media_per_subject=3,
)
_VIDU_Q1 = VideoModelCapability(
    supports_seed=True, supports_watermark=False, allowed_ratios=_VIDU_COMMON_RATIOS,
    default_ratio="16:9", min_seconds=5, max_seconds=5, supports_subject_image_reference=True,
    max_subjects=7, max_images_per_subject=3, max_media_per_subject=3,
)
_VIDU_2 = VideoModelCapability(
    supports_seed=True, supports_watermark=False, allowed_ratios=_VIDU_COMMON_RATIOS,
    default_ratio="16:9", min_seconds=4, max_seconds=4, supports_subject_image_reference=True,
    max_subjects=7, max_images_per_subject=3, max_media_per_subject=3,
)
_VIDU_Q2_PRO = VideoModelCapability(
    supports_seed=True,
    supports_watermark=False,
    allowed_ratios=_VIDU_Q2_Q3_RATIOS,
    default_ratio="16:9",
    min_seconds=0,
    max_seconds=10,
    supports_subject_image_reference=True,
    supports_subject_video_reference=True,
    max_subjects=4,
    max_images_per_subject=3,
    max_videos_per_subject=2,
    max_media_per_subject=3,
    max_total_subject_videos=2,
    default_output_by_mode={"subject_reference": ("720p", 5)},
)

_BUILTIN_MODELS: dict[str, VideoModelCapability] = {
    "viduq2-pro": _VIDU_Q2_PRO,
    "viduq2": _VIDU_Q2,
    "viduq1": _VIDU_Q1,
    "vidu2.0": _VIDU_2,
}


def _q3_capability(value: str) -> VideoModelCapability:
    modes = official_modes(value)
    named = value in SUBJECT_MODELS
    durations = [duration for mode in modes.values() for duration in mode.duration_by_resolution.values()]
    return replace(_VIDU_DEFAULT, allowed_ratios={ratio for mode in modes.values() for ratio in mode.ratios},
                   min_seconds=min(d.min_seconds for d in durations), max_seconds=max(d.max_seconds for d in durations),
                   supports_subject_image_reference=named, max_subjects=7 if named else None,
                   max_images_per_subject=3 if named else None, max_media_per_subject=3 if named else None,
                   native_audio_output=AudioCapability(declaration='supported'),
                   default_output_by_mode={m: ('1080p', 8) if value == 'viduq3-drama' else ('720p', 5) for m in modes})

_BUILTIN_MODELS.update({name: _q3_capability(name) for name in Q3_MODELS})
_VIDU_MODEL_OVERRIDES = dict(_BUILTIN_MODELS)


def register_vidu_video_capability(*, model_prefix: str, capability: VideoModelCapability) -> None:
    """注册按模型前缀匹配的 Vidu 视频能力覆盖。"""
    prefix = model_prefix.strip().lower()
    if not prefix:
        raise ValueError("model_prefix must not be empty")
    _VIDU_MODEL_OVERRIDES[prefix] = capability


def clear_vidu_video_capability_overrides() -> None:
    """清除测试或运行时新增的 Vidu 视频能力覆盖，保留内置模型规则。"""
    _VIDU_MODEL_OVERRIDES.clear()
    _VIDU_MODEL_OVERRIDES.update(_BUILTIN_MODELS)


def resolve_vidu_video_capability(model: str | None) -> VideoModelCapability:
    """Q3 按官方型号精确匹配；其他已注册前缀保留最长匹配规则。"""
    value = (model or "").strip().lower()
    if value in _VIDU_MODEL_OVERRIDES:
        return _VIDU_MODEL_OVERRIDES[value]
    return next((cap for prefix, cap in sorted(_VIDU_MODEL_OVERRIDES.items(), key=lambda item: -len(item[0]))
                 if prefix not in Q3_MODELS and value.startswith(prefix)), _VIDU_DEFAULT)


def validate_vidu_video_options(input_: VideoGenerationInput) -> None:
    """在请求 Vidu 前校验项目通用视频参数是否可映射。"""
    from app.core.integrations.video_capabilities import validate_video_options

    validate_video_options(provider="vidu", model=input_.model, input_=input_)
    if input_.model in Q3_MODELS:
        from app.core.integrations.video_capabilities import validate_video_declaration, video_reference_mode
        frames = input_.frame_references
        mode = "reference_images" if input_.reference_images else video_reference_mode(
            first=bool(frames.first_frame), last=bool(frames.last_frame), keys=bool(frames.key_frames),
            subjects=bool(input_.subject_references))
        modes = official_modes(input_.model)
        if mode not in modes or frames.last_frame and not frames.first_frame:
            raise ValueError(f"{mode} is unsupported for {input_.model} with these inputs")
        validate_video_declaration("vidu", input_, modes, canvas_submission=True)
