"""供应商模型目录发现：实时 `/models` 与内置官方目录。"""

from __future__ import annotations

from typing import Any, get_args

from urllib.parse import urlsplit

import httpx
from pydantic import ValidationError

from app.core.contracts.model_capabilities import (
    ImageModeDeclaration, ImageOperationMode, ModelCapabilityProfile, VideoDurationRange, VideoModeDeclaration,
    VideoOperationMode,
)
from app.core.contracts.model_catalog import ProviderModelCandidate, ProviderModelCatalog
from app.core.contracts.model_provider import ModelProviderConfig, ModelProviderConfigurationError
from app.core.integrations.model_capabilities import model_profile
from app.models.llm import ModelCategoryKey


class OpenAICompatibleModelCatalog:
    """通过注入的客户端查询 OpenAI 兼容的模型目录。"""

    def __init__(self, config: ModelProviderConfig, client: httpx.AsyncClient) -> None:
        self._config = config
        self._client = client

    async def list_models(self) -> ProviderModelCatalog:
        cfg = self._config
        base_url = (cfg.base_url or "").rstrip("/")
        if not base_url:
            raise ModelProviderConfigurationError(f"Provider {cfg.provider} has no catalog base URL")
        host = urlsplit(base_url).hostname or ""
        if cfg.provider == "aliyun_bailian" and (host.endswith(".maas.aliyuncs.com") or host == "dashscope-us.aliyuncs.com") and base_url.endswith("/compatible-mode/v1"):
            native = base_url.removesuffix("/compatible-mode/v1") + "/api/v1/models"
            rows = []
            page = 1
            while True:
                response = await self._client.get(native, headers={"Authorization": f"Bearer {cfg.api_key}"},
                                                  params={"page_no": page, "page_size": 100})
                response.raise_for_status()
                output = response.json()["output"]
                rows.extend(output["models"])
                if not output["models"] or len(rows) >= output["total"]:
                    break
                page += 1
            return _parse_remote_catalog(cfg.provider, {"data": rows})
        response = await self._client.get(
            f"{base_url}/models", headers={"Authorization": f"Bearer {cfg.api_key}"}
        )
        response.raise_for_status()
        return _parse_remote_catalog(cfg.provider, response.json())


class BuiltinModelCatalog:
    """返回没有目录 API 的供应商所维护的内置目录。"""

    def __init__(self, provider: str, models: list[ProviderModelCandidate]) -> None:
        self._provider = provider
        self._models = models

    async def list_models(self) -> ProviderModelCatalog:
        return ProviderModelCatalog(
            provider_key=self._provider,
            source="provider_catalog",
            models=[model.model_copy(update={"capability_profile": model_profile(
                self._provider, model.name, model.category, model.capability_profile, for_creation=True)}) for model in self._models],
        )


def _parse_remote_catalog(provider: str, payload: dict[str, Any]) -> ProviderModelCatalog:
    candidates = {}
    for row in payload.get("data") or payload.get("models") or []:
        if not isinstance(row, dict):
            continue
        name = str(row.get("id") or row.get("model") or row.get("name") or "").strip()
        if not name or any(part in name.lower() for part in ("embedding", "whisper", "transcribe", "moderation", "tts-", "rerank")):
            continue
        values = _catalog_capabilities(provider, row)
        domain = {"ImageGeneration": "image", "VideoGeneration": "video", "LLM": "text", "VLM": "text"}.get(row.get("domain"))
        tags = row.get("capabilities") or []
        if not domain:
            domain = next((kind for tag, kind in (("VG", "video"), ("IG", "image"), ("TG", "text")) if tag in tags), None)
        image_modes = _published_media_modes(row.get("image_modes"), get_args(ImageOperationMode), ImageModeDeclaration)
        video_modes = _published_media_modes(row.get("video_modes"), get_args(VideoOperationMode), VideoModeDeclaration)
        declared_category = None
        if bool(image_modes) != bool(video_modes):
            declared_category = "image" if image_modes else "video"
        category = next((kind for kind in ("video", "image", "text") if values.get(kind + "_outputs")),
                        domain or declared_category or _infer_category(name))
        if row.get("domain") in {"Embedding", "Audio", "3DGeneration"} or (
            "text_outputs" in values and not any(values[k + "_outputs"] for k in ("text", "video", "image"))
        ):
            continue
        if (provider == "volcengine" and category == "text") or (provider == "aliyun_bailian" and category != "text"):
            continue
        if category == "image":
            values["image_modes"] = image_modes
        elif category == "video":
            values["video_modes"] = video_modes
        candidates[name, category] = ProviderModelCandidate(
            name=name, category=category, description=row.get("description") or "",
            capability_profile=model_profile(provider, name, category, ModelCapabilityProfile.model_validate(values), for_creation=True),
        )
    return ProviderModelCatalog(provider_key=provider, source="provider_api",
                                models=[candidates[key] for key in sorted(candidates)])


def _published_media_modes(
    values: object, modes: tuple[str, ...], declaration: type[ImageModeDeclaration | VideoModeDeclaration],
) -> dict:
    """Read known mode fields independently so malformed metadata leaves local defaults intact."""
    if not isinstance(values, dict):
        return {}
    result = {}
    for mode in modes:
        options = values.get(mode)
        if not isinstance(options, dict):
            continue
        fields = {}
        for key, value in options.items():
            if key not in declaration.model_fields or value is None:
                continue
            try:
                fields.update(declaration.model_validate({key: value}, strict=True).model_dump(exclude_unset=True))
            except ValidationError:
                continue
        if fields:
            result[mode] = fields
    return result



def _catalog_capabilities(provider: str, row: dict[str, Any]) -> dict:
    """Read only published fields and leave omissions for model defaults."""
    modality = row.get("modalities") or row.get("inference_metadata") or row
    values = {}
    for side, alias in (("input", "request"), ("output", "response")):
        kinds = modality.get(side + "_modalities", modality.get(alias + "_modality"))
        if isinstance(kinds, list) and kinds:
            kinds = {str(kind).lower() for kind in kinds}
            for kind in ("text", "image", "video", "audio"):
                values[f"{kind}_{side}s"] = kind in kinds
    features = row.get("features")
    if isinstance(features, dict):
        tools = features.get("tools") or {}
        structured = features.get("structured_outputs") or {}
        for key, flag in (("tool_calling", tools.get("function_calling")),
                          ("json_schema", structured.get("json_schema")), ("json_object", structured.get("json_object"))):
            if isinstance(flag, bool):
                values[key] = flag
    elif isinstance(features, list) and provider == "aliyun_bailian":
        values["tool_calling"] = "function-calling" in features
    limits = row.get("token_limits") or row.get("model_info") or row
    for key, alias in (("context_window", "context_window"), ("max_input_tokens", "max_input_token_length"),
                       ("max_output_tokens", "max_output_token_length")):
        value = limits.get(key, limits.get(alias, row.get(key)))
        if isinstance(value, int) and not isinstance(value, bool) and value > 0:
            values[key] = value
    return values


def _infer_category(model_name: str) -> ModelCategoryKey:
    """将兼容 API 未携带类别的模型名映射到 Jellyfish 的 text/image/video 三类。"""
    normalized = model_name.lower()
    if any(token in normalized for token in ("seedream", "image", "dall-e", "cogview")):
        return ModelCategoryKey.image
    if any(token in normalized for token in ("sora", "seedance", "video", "wanx")):
        return ModelCategoryKey.video
    # 方舟与兼容网关通常将聊天模型置于同一列表，未识别项按 text 处理。
    return ModelCategoryKey.text


VIDU_MODELS = [
    ProviderModelCandidate(name="viduq2", category="image", description="文生图、参考图生图和图片编辑"),
    ProviderModelCandidate(name="viduq1", category="image", description="参考图生图"),
    ProviderModelCandidate(name="viduq3", category="video", description="普通多图与命名主体参考视频"),
    ProviderModelCandidate(name="viduq3-pro-fast", category="video", description="快速单图和首尾帧视频"),
    ProviderModelCandidate(name="viduq3-pro", category="video", description="高质量文生、单图和首尾帧视频"),
    ProviderModelCandidate(name="viduq3-mix", category="video", description="多参考图一致性视频"),
    ProviderModelCandidate(name="viduq3-drama", category="video", description="短剧/漫画场景视频"),
    ProviderModelCandidate(name="viduq3-ad", category="video", description="广告场景视频"),
    ProviderModelCandidate(name="viduq3-turbo", category="video", description="快速视频生成"),
    ProviderModelCandidate(
        name="viduq2-pro", category="video", description="参考图与视频编辑",
        # https://platform.vidu.com/docs/api-reference/video-models/vidu-q2/reference-to-video
        capability_profile=ModelCapabilityProfile(video_modes={"subject_reference": VideoModeDeclaration(
            duration_by_resolution={
                resolution: VideoDurationRange(min_seconds=1, max_seconds=10)
                for resolution in ("540p", "720p", "1080p")
            },
        )}),
    ),
    ProviderModelCandidate(name="viduq2", category="video", description="文生与多参考图视频"),
    ProviderModelCandidate(name="viduq2-turbo", category="video", description="快速单图视频"),
    ProviderModelCandidate(name="viduq1", category="video", description="稳定镜头视频"),
    ProviderModelCandidate(name="viduq1-classic", category="video", description="丰富运镜视频"),
    ProviderModelCandidate(name="vidu2.0", category="video", description="Vidu 2.0 视频"),
]

# 可灵未提供适合管理端导入的标准模型列表接口。
# 因此保持为经过确认的官方模型白名单。
KLING_MODELS = [
    ProviderModelCandidate(
        name="kling-3.0-turbo",
        category="video",
        description="Kling 3.0 Turbo 文生和首帧图生视频",
    ),
    ProviderModelCandidate(
        name="kling-3.0",
        category="video",
        description="Kling 3.0 Omni 文生、首帧和首尾帧图生视频",
    ),
    ProviderModelCandidate(name="kling-4.0", category="video", description="Kling 4.0 全能参考生视频"),
    ProviderModelCandidate(name="kling-4.0-flash", category="video", description="Kling 4.0 Flash 全能参考生视频"),
    ProviderModelCandidate(
        name="kling-v3",
        category="image",
        description="Kling Image 3.0 Omni 图片生成",
    ),
]
