"""可灵视频模型的请求体构建与路径选择。"""

from __future__ import annotations

from typing import Any

from app.core.integrations.video_adapter_usage import ordered_video_frames, resolve_video_adapter_usage
from app.core.contracts.provider_media import ProviderVideoInput
from app.core.integrations.kling.omni import OMNI_PATH
from app.core.integrations.kling.video_capabilities import (
    KLING_4_MODELS, KLING_OMNI_SUBJECT_DEFAULT_OUTPUT, validate_kling_video_options,
)


def build_create_video_request(input_: ProviderVideoInput, *, connection_test: bool = False) -> tuple[str, dict[str, Any]]:
    """根据模型与参考帧构建可灵 3.0 视频创建请求。"""
    model = (input_.model or "").strip()
    if connection_test:
        if not model or model in {".", ".."} or any(char in model for char in "/\\?#%"):
            raise ValueError("可灵视频模型名称不能包含路径或查询参数")
    else:
        validate_kling_video_options(input_)
        model = model.lower()
    if model in KLING_4_MODELS:
        return f"/omni-video/{model}", _kling_4_body(input_, model)
    body: dict[str, Any]
    if input_.subject_references or input_.reference_images:
        if model != "kling-3.0":
            raise ValueError("主体图片参考需要可灵 3.0 Omni")
        images = []
        mapping = []
        for subject in input_.subject_references:
            markers = []
            for image in subject.images:
                image_id = f"image_{len(images) + 1}"
                images.append({"type": "refer_image", "url": _to_image_data_url(image), "id": image_id})
                markers.append(f"@{image_id}")
            mapping.append(f"{subject.name}：{'、'.join(markers)}")
        images.extend(_ordinary_image_contents(input_.reference_images))
        contents = _text_content(input_)
        if mapping:
            prompt = "角色外观参考：" + "；".join(mapping) + "\n" + (input_.prompt or "")
            contents = [{"type": "prompt", "text": prompt}]
        path = OMNI_PATH
        body = {"contents": contents + images}
        default_resolution, default_seconds = KLING_OMNI_SUBJECT_DEFAULT_OUTPUT
        settings: dict[str, Any] = {
            "aspect_ratio": input_.ratio or "16:9", "multi_shot": False,
            "resolution": input_.resolution if input_.resolution is not None else default_resolution,
            "duration": input_.seconds if input_.seconds is not None else default_seconds,
        }
    else:
        references = _frame_contents(input_, model)
        settings = {}
        if references:
            path = f"/image-to-video/{model}"
            body = {"contents": _text_content(input_) + references}
        else:
            path = f"/text-to-video/{model}"
            body = {"prompt": (input_.prompt or "").strip()}
            if input_.ratio is not None:
                settings["aspect_ratio"] = input_.ratio
        if input_.seconds is not None:
            settings["duration"] = int(input_.seconds)
        if input_.resolution is not None:
            settings["resolution"] = input_.resolution
    if input_.audio is not None:
        settings["audio"] = "native" if input_.audio else "off"
    body["settings"] = settings
    if input_.watermark is not None:
        body["options"] = {"watermark_info": {"enabled": input_.watermark}}
    return path, body


def _kling_4_body(input_: ProviderVideoInput, model: str) -> dict[str, Any]:
    contents = _text_content(input_)
    contents.extend({
        "type": "middle_frame" if item["type"] == "key_frame" else item["type"],
        "url": item["url"],
    } for item in _frame_contents(input_, model))
    contents.extend(_ordinary_image_contents(input_.reference_images))
    contents.extend({"type": "feature_video", "id": f"video_{i}", "url": url}
                    for i, url in enumerate(input_.reference_videos, 1))
    if input_.base_video:
        contents.append({"type": "base_video", "id": f"video_{len(input_.reference_videos) + 1}", "url": input_.base_video})
    settings = {key: value for key, value in (
        ("aspect_ratio", "adaptive" if input_.ratio == "auto" else input_.ratio),
        ("duration", input_.seconds), ("resolution", input_.resolution),
    ) if value is not None}
    body: dict[str, Any] = {"contents": contents, "settings": settings}
    if input_.watermark is not None:
        body["options"] = {"watermark_info": {"enabled": input_.watermark}}
    return body


def _ordinary_image_contents(images: list[str]) -> list[dict[str, str]]:
    """Assign the same ordered IDs used by the compiled prompt."""
    return [{"type": "refer_image", "id": f"image_{i}", "url": _to_image_data_url(url)}
            for i, url in enumerate(images, 1)]


def _text_content(input_: ProviderVideoInput) -> list[dict[str, Any]]:
    """将可选提示词映射为 Omni 图生视频的文本内容项。"""
    prompt = (input_.prompt or "").strip()
    return [{"type": "prompt", "text": prompt}] if prompt else []


def _frame_contents(input_: ProviderVideoInput, model: str) -> list[dict[str, Any]]:
    """按首帧、尾帧顺序生成可灵内容项。"""
    contents: list[dict[str, Any]] = []
    usage = resolve_video_adapter_usage(provider="kling", model=model)
    for name, value in ordered_video_frames(input_.frame_references, roles=usage.frame_roles):
        contents.append({"type": name, "url": _to_image_data_url(value)})
    return contents


def _to_image_data_url(value: str) -> str:
    """保留已有 data URL；纯 base64 默认标记为 PNG 数据。"""
    return value if value.startswith("data:") else f"data:image/png;base64,{value}"
