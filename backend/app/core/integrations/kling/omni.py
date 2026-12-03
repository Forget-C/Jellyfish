"""可灵 Omni 的请求身份、受理回执和安全错误摘要。"""
import base64
import hashlib
import json
import re
import time

import jwt

from app.core.contracts.provider import ProviderConfig
from app.core.contracts.provider_media import RemoteTaskReference

OMNI_PATH = "/v1/videos/omni-video"
OMNI_IMAGE_LIMIT = 7


def uses_omni(provider: str, model: str | None, subjects) -> bool:
    return provider == "kling" and (model or "").strip().lower() == "kling-3.0" and bool(subjects)


def bearer_token(config: ProviderConfig) -> str:
    if not config.api_secret:
        return config.api_key
    now = int(time.time())
    return jwt.encode({"iss": config.api_key, "nbf": now - 5, "exp": now + 1800}, config.api_secret, algorithm="HS256")


def receipt(response, task_id: str, request_id) -> RemoteTaskReference:
    images = json.loads(response.request.content)["image_list"]
    hashes = tuple(hashlib.sha256(base64.b64decode(item["image_url"], validate=True)).hexdigest() for item in images)
    safe_id = request_id if isinstance(request_id, str) and re.fullmatch(r"[\w-]{1,128}", request_id) else None
    return RemoteTaskReference("video_generation", task_id, True, hashes, safe_id)


def failure_reason(config: ProviderConfig, code, message) -> str:
    detail = str(message or "供应商未提供详情")
    for secret in (config.api_key, config.api_secret):
        if secret:
            detail = detail.replace(secret, "[已隐藏]")
    detail = re.sub(r"https?://\S+|[A-Za-z0-9+/=_-]{32,}", "[已隐藏]", detail)
    label = str(code) if str(code).isdigit() else "failed"
    return f"可灵 Omni ({label}) {detail[:240]}"
