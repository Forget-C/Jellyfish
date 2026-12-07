"""供应商模型目录发现测试。"""

from __future__ import annotations

import httpx
import pytest

from app.core.contracts.model_provider import ModelProviderConfig
from app.core.integrations.model_provider_registry import list_provider_models


def _unexpected_http_client() -> httpx.AsyncClient:
    pytest.fail("The built-in catalog must not open an HTTP client")


@pytest.mark.asyncio
async def test_openai_compatible_catalog_reads_models_endpoint() -> None:
    """OpenAI 兼容供应商应在后端使用 Bearer 密钥读取 `/models`。"""

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/v1/models")
        assert request.headers.get("authorization") == "Bearer secret"
        return httpx.Response(200, json={"data": [{"id": "gpt-4o-mini"}, {"id": "gpt-image-1"}]})

    result = await list_provider_models(
        ModelProviderConfig(provider="openai", api_key="secret", base_url="https://api.example/v1"),
        client_factory=lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    assert result.models[0].capability_profile.native_streaming is True
    assert result.models[0].capability_profile.tool_results is True
    assert result.source == "provider_api"
    assert [(item.name, item.category.value) for item in result.models] == [
        ("gpt-4o-mini", "text"),
        ("gpt-image-1", "image"),
    ]


@pytest.mark.asyncio
async def test_vidu_catalog_uses_official_model_map_without_network() -> None:
    """Vidu 尚未提供模型列表 API 时，刷新应返回内置的官方模型目录。"""
    result = await list_provider_models(
        ModelProviderConfig(provider="vidu", api_key="secret"),
        client_factory=_unexpected_http_client,
    )
    assert result.source == "provider_catalog"
    assert ("viduq2", "image") in {(item.name, item.category.value) for item in result.models}
    assert ("viduq3-turbo", "video") in {(item.name, item.category.value) for item in result.models}
    q2_pro = next(item for item in result.models if item.name == "viduq2-pro").capability_profile
    reference = q2_pro.video_modes["subject_reference"]
    assert reference.reference_kinds == ["image", "video"]
    assert {resolution: bounds.model_dump() for resolution, bounds in reference.duration_by_resolution.items()} == {
        resolution: {"min_seconds": 1, "max_seconds": 10} for resolution in ("540p", "720p", "1080p")
    }


@pytest.mark.asyncio
async def test_kling_catalog_uses_static_model_map_without_network() -> None:
    """可灵仅暴露项目确认的静态模型目录，刷新时不请求 `/models`。"""
    result = await list_provider_models(
        ModelProviderConfig(provider="kling", api_key="secret"),
        client_factory=_unexpected_http_client,
    )
    assert result.source == "provider_catalog"
    assert {(item.name, item.category.value) for item in result.models} == {
        ("kling-3.0-turbo", "video"),
        ("kling-3.0", "video"),
        ("kling-4.0", "video"),
        ("kling-4.0-flash", "video"),
        ("kling-v3", "image"),
    }
    assert next(item.description for item in result.models if item.name == "kling-v3") == "Kling Image 3.0 图片生成"
    profiles = {item.name: item.capability_profile for item in result.models if item.category == "video"}
    turbo = profiles["kling-3.0-turbo"].video_modes
    assert turbo["first_frame"].supported and turbo["first_frame"].native_audio_output
    assert not turbo["first_frame"].audio_switch and not turbo["first_last_frames"].supported
    assert {resolution: bounds.model_dump() for resolution, bounds in turbo["first_frame"].duration_by_resolution.items()} == {
        resolution: {"min_seconds": 3, "max_seconds": 15} for resolution in ("720p", "1080p")
    }
    standard = profiles["kling-3.0"].video_modes
    assert standard["text_to_video"].audio_switch and standard["first_last_frames"].supported
    assert set(standard["text_to_video"].duration_by_resolution) == {"720p", "1080p", "4k"}
    assert not standard["key_frames"].supported
    assert {resolution: bounds.model_dump() for resolution, bounds in standard["subject_reference"].duration_by_resolution.items()} == {
        resolution: {"min_seconds": 3, "max_seconds": 15} for resolution in ("720p", "1080p", "4k")
    }


@pytest.mark.asyncio
async def test_catalog_preserves_explicit_provider_values_and_fills_gaps():
    async def handler(request):
        return httpx.Response(200, json={"data": [{"id": "custom-chat", "input_modalities": ["text", "image"],
            "max_output_tokens": 4096, "context_window": 8192, "token_limits": {"max_input_token_length": 7000}, "features": {"tools": {"function_calling": False}}}]})
    catalog = await list_provider_models(
        ModelProviderConfig(provider="openai", api_key="test", base_url="https://gateway.test/v1"),
        client_factory=lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    profile = catalog.models[0].capability_profile
    assert profile.image_inputs and profile.native_streaming
    assert not profile.tool_calling and not profile.video_inputs
    assert (profile.context_window, profile.max_output_tokens) == (8192, 4096)


@pytest.mark.asyncio
async def test_media_catalog_combines_published_options_with_local_model_defaults():
    async def handler(_request):
        return httpx.Response(200, json={"data": [
            {"id": "gpt-image-1", "image_modes": {"edit": {"supported": False, "max_reference_images": 2}}},
            {"id": "sora-2", "video_modes": {"text_to_video": {
                "ratios": ["9:16"], "native_audio_output": False,
                "duration_by_resolution": {"720p": [5, 10]},
            }, "first_frame": {"supported": True, "max_references": -1}}},
            {"id": "studio-custom", "video_modes": {"text_to_video": {"ratios": ["1:1"]}, "subject_reference": {"supported": False}}},
        ]})

    catalog = await list_provider_models(
        ModelProviderConfig(provider="openai", api_key="test", base_url="https://gateway.test/v1"),
        client_factory=lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    image, video, custom = (entry.capability_profile for entry in catalog.models)
    assert image.image_modes["text_to_image"].supported is True
    assert image.image_modes["edit"].supported is False
    assert image.image_modes["edit"].max_reference_images == 2
    assert video.video_modes["text_to_video"].supported is True
    assert video.video_modes["text_to_video"].ratios == ["9:16"]
    assert video.video_modes["text_to_video"].duration_by_resolution == {"720p": [5, 10]}
    assert video.video_modes["text_to_video"].native_audio_output is False
    assert video.video_modes["first_frame"].supported is True
    assert video.video_modes["first_frame"].max_references is None
    assert catalog.models[2].category == "video"
    assert custom.video_modes["text_to_video"].ratios == ["1:1"]
    assert custom.video_modes["subject_reference"].supported is False
    assert custom.video_modes["key_frames"].supported is True
    assert custom.video_modes["key_frames"].native_audio_output is True


@pytest.mark.asyncio
async def test_bailian_native_catalog_follows_pages_and_reads_features():
    async def handler(request):
        page = int(request.url.params["page_no"])
        assert request.url.path == "/api/v1/models"
        return httpx.Response(200, json={"output": {"total": 2, "models": [{
            "model": f"chat-{page}", "features": ["function-calling"] if page == 1 else [],
            "inference_metadata": {"request_modality": ["Text"], "response_modality": ["Text"]},
            "model_info": {"max_input_tokens": 1024}}]}})
    catalog = await list_provider_models(
        ModelProviderConfig(provider="aliyun_bailian", api_key="test",
                            base_url="https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"),
        client_factory=lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    assert [row.capability_profile.tool_calling for row in catalog.models] == [True, False]
    assert catalog.models[1].capability_profile.max_input_tokens == 1024


@pytest.mark.asyncio
async def test_unknown_image_alias_uses_only_text_generation_mode():
    catalog = await list_provider_models(
        ModelProviderConfig(provider="openai", api_key="test", base_url="https://gateway.test/v1"),
        client_factory=lambda: httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(
            200, json={"data": [{"id": "private-image-alias"}]}))))
    profile = catalog.models[0].capability_profile
    assert profile.image_modes["text_to_image"].supported
    assert not profile.image_modes["edit"].supported
    assert not profile.image_inputs
