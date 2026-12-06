"""Vidu 视频生成请求体与端点选择。"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

from app.core.integrations.video_adapter_usage import ordered_video_frames, resolve_video_adapter_usage
from app.core.integrations.video_capabilities import video_reference_mode
from app.core.contracts.video_generation import VideoGenerationInput, _strip_optional_b64
from app.core.integrations.openai.video_payload import to_image_data_url
from app.core.integrations.vidu.video_capabilities import validate_vidu_video_options


def build_create_video_request(input_: VideoGenerationInput) -> tuple[str, dict[str, Any]]:
    """按主体或帧参考语义选择 Vidu 视频端点，二者不混用。"""
    model = (input_.model or "").strip()
    input_ = input_.model_copy(update={"model": model})
    if not resolve_video_adapter_usage(provider="vidu", model=model).model_supported:
        raise ValueError("Vidu video generation requires model")
    validate_vidu_video_options(input_)
    references = _ordered_references(input_)
    body: dict[str, Any] = {"model": model, "prompt": (input_.prompt or "").strip()}
    if input_.ratio is not None:
        body["aspect_ratio"] = input_.ratio
    if input_.seconds is not None:
        body["duration"] = int(input_.seconds)
    if input_.seed is not None:
        body["seed"] = int(input_.seed)
    if input_.resolution:
        body["resolution"] = input_.resolution
    if input_.audio is not None:
        if not model.startswith("viduq3"):
            raise ValueError("audio is not supported by this Vidu model")
        body["audio"] = input_.audio

    if input_.reference_images:
        _validate_subject_media(input_.reference_images, media_kind="image")
        body["images"] = input_.reference_images
        return "/ent/v2/reference2video", body
    if input_.subject_references:
        for subject in input_.subject_references:
            _validate_subject_media(subject.images, media_kind="image")
            _validate_subject_media(subject.videos, media_kind="video")
        from app.core.integrations.vidu.q3 import SUBJECT_MODELS
        if model in SUBJECT_MODELS:
            names = sorted((s.name for s in input_.subject_references), key=len, reverse=True)
            body["prompt"] = _subject_prompt(body["prompt"], names)
        body["subjects"] = [
            {
                "name": subject.name,
                **({"images": subject.images} if subject.images else {}),
                **({"videos": subject.videos} if subject.videos else {}),
            }
            for subject in input_.subject_references
        ]
        return "/ent/v2/reference2video", body

    frames = input_.frame_references
    mode = video_reference_mode(first=bool(_strip_optional_b64(frames.first_frame)),
                                last=bool(_strip_optional_b64(frames.last_frame)),
                                keys=any(_strip_optional_b64(value) for value in frames.key_frames), subjects=False)
    if mode == 'text_to_video':
        return "/ent/v2/text2video", body
    from app.core.integrations.vidu.q3 import FRAME_MODELS
    if model in FRAME_MODELS and mode in ("first_frame", "first_last_frames"):
        body.pop("aspect_ratio", None)
    body["images"] = references
    paths = {
        'first_frame': '/ent/v2/img2video',
        'first_last_frames': '/ent/v2/start-end2video',
        'key_frames': '/ent/v2/reference2video',
    }
    return paths[mode], body


def _subject_prompt(prompt: str, names: list[str]) -> str:
    """Compile adopted names once, preserving unrelated tokens and complete ASCII words."""
    words = "|".join(r"(?<![A-Za-z0-9_])" + re.escape(name) + r"(?![A-Za-z0-9_])"
                     if name.isascii() else re.escape(name) for name in names)
    known = set(names)
    literal = "|".join(map(re.escape, names))
    pattern = r"\[@([^\]]+)\]|@(" + literal + r")(?!\w)|(@\w+)|(" + words + ")"
    def render(match):
        name = match[1] or match[2] or match[4]
        return "[@" + name + "]" if name in known else match[0]
    return re.sub(pattern, render, prompt)


def _validate_subject_media(values: list[str], *, media_kind: str) -> None:
    """仅允许 Vidu 可访问 URL 或带正确 MIME 前缀的主体参考介质。"""
    for value in values:
        if value.startswith(f"data:{media_kind}/"):
            continue
        parsed = urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"Vidu subject {media_kind} references require an http(s) URL or data:{media_kind} URL")


def _ordered_references(input_: VideoGenerationInput) -> list[str]:
    """保持首帧、尾帧、关键帧的稳定顺序，并统一为 Vidu 要求的 data URL。"""
    usage = resolve_video_adapter_usage(provider="vidu", model=input_.model)
    return [to_image_data_url(value) for _, value in ordered_video_frames(input_.frame_references, roles=usage.frame_roles)]
