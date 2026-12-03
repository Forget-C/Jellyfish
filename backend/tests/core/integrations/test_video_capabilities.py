"""视频能力映射单测。"""

from __future__ import annotations

import pytest

from app.core.contracts.generation import FrozenGenerationConfig, VideoGenerationOperationInput
from app.core.contracts.provider_media import ProviderVideoInput, ProviderVideoSubject, ProviderVideoFrames
from app.core.contracts.video_generation import VideoFrameReferences, VideoGenerationInput, VideoSubjectReference
from app.core.contracts.media import MediaReference, VideoMediaInput
from app.core.integrations.media_validation import validate_media_parameters
from app.core.integrations.video_capabilities import (
    VideoModelCapability,
    clear_video_model_capability_overrides,
    infer_ratio_from_size,
    register_video_model_capability,
    resolve_video_capability,
    validate_video_options,
)


def test_infer_ratio_from_size_supports_ratio_and_resolution() -> None:
    assert infer_ratio_from_size("16:9") == "16:9"
    assert infer_ratio_from_size("1920x1080") == "16:9"
    assert infer_ratio_from_size("720x1280") == "9:16"
    assert infer_ratio_from_size("abc") is None


def test_unconnected_resolution_declaration_does_not_disable_video_generation() -> None:
    config = FrozenGenerationConfig(
        model_name="sora-2", provider_id="provider", provider_key="openai", runtime_model_id="model", base_url=None,
        capability_profile={"video_modes": {"text_to_video": {
            "supported": True, "duration_by_resolution": {"720p": [5, 10]},
        }}},
    )
    operation = VideoGenerationOperationInput(ratio="16:9", seconds=5)
    validate_media_parameters(config, operation, None, "a coastal landscape")
    with pytest.raises(ValueError, match="resolution is not supported"):
        validate_media_parameters(config, operation.model_copy(update={"resolution": "720p"}), None, "a coastal landscape")


def test_vidu_subject_declared_rules_accept_known_implicit_output_parameters() -> None:
    config = FrozenGenerationConfig(
        model_name="viduq2-pro", provider_id="provider", provider_key="vidu", runtime_model_id="model", base_url=None,
        capability_profile={"video_modes": {"subject_reference": {
            "supported": True, "duration_by_resolution": {"720p": [5, 8], "1080p": [5]},
        }}},
    )
    media = VideoMediaInput.model_validate({"subjects": [
        {"name": "hero", "media": [{"file_id": "reference", "media_kind": "image"}]},
    ]})
    operation = VideoGenerationOperationInput(ratio="16:9")
    validate_media_parameters(config, operation, media, "@hero on a coast")
    validate_media_parameters(config, operation.model_copy(update={"seconds": 8}), media, "@hero on a coast")
    with pytest.raises(ValueError, match="seconds are outside"):
        validate_media_parameters(
            config, operation.model_copy(update={"resolution": "1080p", "seconds": 8}), media, "@hero on a coast",
        )


def test_resolve_video_capability_prefers_longest_prefix() -> None:
    clear_video_model_capability_overrides(provider="openai")
    register_video_model_capability(
        provider="openai",
        model_prefix="gpt-video",
        capability=VideoModelCapability(supports_seed=False),
    )
    register_video_model_capability(
        provider="openai",
        model_prefix="gpt-video-pro",
        capability=VideoModelCapability(supports_seed=True, supports_watermark=False),
    )
    try:
        cap = resolve_video_capability(provider="openai", model="gpt-video-pro-1")
        assert cap.supports_seed is True
        assert cap.supports_watermark is False
    finally:
        clear_video_model_capability_overrides(provider="openai")


def test_validate_video_options_rejects_capability_mismatch() -> None:
    clear_video_model_capability_overrides(provider="volcengine")
    register_video_model_capability(
        provider="volcengine",
        model_prefix="seedream-video",
        capability=VideoModelCapability(supports_seed=False),
    )
    try:
        inp = VideoGenerationInput(prompt="test", model="seedream-video-v1", ratio="16:9", seed=7)
        with pytest.raises(ValueError) as exc_info:
            validate_video_options(provider="volcengine", model=inp.model, input_=inp)
        assert "seed is not supported" in str(exc_info.value)
    finally:
        clear_video_model_capability_overrides(provider="volcengine")


@pytest.mark.parametrize("execution_input", [False, True])
def test_vidu_subject_video_is_limited_to_q2_pro_and_conflicts_with_frames(execution_input) -> None:
    """Vidu 主体视频仅 q2-pro 支持，且主体与构图帧不可混用。"""
    subject = VideoSubjectReference(
        name="hero",
        media=[MediaReference(file_id="hero-video", media_kind="video")],
    )
    if execution_input:
        subject = ProviderVideoSubject(name="hero", videos=["https://example.invalid/hero.mp4"])
    input_type = ProviderVideoInput if execution_input else VideoGenerationInput
    q2_pro = input_type(
        prompt="@hero walks into the room",
        model="viduq2-pro",
        ratio="16:9",
        subject_references=[subject],
    )
    validate_video_options(provider="vidu", model=q2_pro.model, input_=q2_pro)

    q2 = q2_pro.model_copy(update={"model": "viduq2"})
    with pytest.raises(ValueError, match="subject video references are not supported"):
        validate_video_options(provider="vidu", model=q2.model, input_=q2)

    frames = (ProviderVideoFrames(first_frame="https://example.invalid/frame.png") if execution_input else
              VideoFrameReferences(first_frame=MediaReference(file_id="frame", media_kind="image")))
    conflict = q2_pro.model_copy(
        update={"frame_references": frames}
    )
    with pytest.raises(ValueError, match="cannot be combined with frame references"):
        validate_video_options(provider="vidu", model=conflict.model, input_=conflict)
