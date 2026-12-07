"""可灵 Omni 的请求身份、受理回执和安全错误摘要。"""
import base64
import hashlib
import json
import re

from app.core.contracts.provider import ProviderConfig
from app.core.contracts.provider_media import RemoteTaskReference

OMNI_PATH = "/omni-video/kling-3.0-omni"
OMNI_IMAGE_LIMIT = 7


def uses_omni(provider: str, model: str | None, subjects, *, has_reference_images: bool = False) -> bool:
    """The 3.0 Omni route accepts named subjects or ordinary reference images."""
    return (provider == "kling" and (model or "").strip().lower() == "kling-3.0"
            and (bool(subjects) or has_reference_images))


def receipt(response, task_id: str, request_id) -> RemoteTaskReference:
    contents = json.loads(response.request.content)["contents"]
    hashes = tuple(hashlib.sha256(base64.b64decode(item["url"].split(",", 1)[-1], validate=True)).hexdigest()
                   for item in contents if item["type"] == "refer_image")
    safe_id = request_id if isinstance(request_id, str) and re.fullmatch(r"[\w-]{1,128}", request_id) else None
    return RemoteTaskReference("video_generation", task_id, True, hashes, safe_id)


def failure_reason(config: ProviderConfig, code, message, *, operation: str = "Omni") -> str:
    detail = str(message or "供应商未提供详情")
    for secret in (config.api_key, config.api_secret):
        if secret:
            detail = detail.replace(secret, "[已隐藏]")
    detail = re.sub(r"https?://\S+|[A-Za-z0-9+/=_-]{32,}", "[已隐藏]", detail)
    label = str(code) if str(code).isdigit() else "failed"
    return f"可灵 {operation} ({label}) {detail[:240]}"
