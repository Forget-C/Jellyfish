"""Kling 图片请求体。"""

from typing import Any

from app.core.contracts.image_generation import ImageGenerationInput

_IMAGE_MODEL = "kling-v3"


def build_create_image_request(
    inp: ImageGenerationInput, *, connection_test: bool = False
) -> tuple[str, dict[str, Any]]:
    """选择 Image 3.0 入口并将提示词、单张参考图和输出选项编码为新版请求。"""
    model = (inp.model or "").strip()
    if model.lower() == _IMAGE_MODEL:
        endpoint_model = "kling-3.0"
    elif connection_test and model and model not in {".", ".."} and not any(char in model for char in "/\\?#%"):
        endpoint_model = model
    else:
        raise ValueError("Kling image model must be kling-v3")

    contents = [{"type": "prompt", "text": inp.prompt}]
    if inp.images:
        contents.append({"type": "refer_image", "url": _reference_image(inp)})
    settings: dict[str, Any] = {"n": inp.n}
    if inp.target_ratio:
        settings["aspect_ratio"] = inp.target_ratio
    if inp.size:
        settings["resolution"] = inp.size
    elif inp.resolution_profile:
        settings["resolution"] = "2k" if inp.resolution_profile == "high" else "1k"
    body: dict[str, Any] = {"contents": contents, "settings": settings}
    if inp.watermark is not None:
        body["options"] = {"watermark_info": {"enabled": inp.watermark}}
    return f"/image-generation/{endpoint_model}", body


def _reference_image(inp: ImageGenerationInput) -> str:
    """提取单张可灵参考图，并规范化 Base64 表示。"""
    if len(inp.images) != 1:
        raise ValueError("Kling Image 3.0 supports exactly one reference image")
    value = inp.images[0].image_url
    if not value:
        raise ValueError("Kling image references require image_url; file_id is not supported")
    marker = ";base64,"
    if value.startswith("data:") and marker in value:
        return value.split(marker, 1)[1]
    return value
