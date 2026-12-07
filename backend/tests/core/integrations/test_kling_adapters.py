"""可灵图片与视频适配器的 HTTP 映射及任务轮询测试。"""

from __future__ import annotations

import json

import httpx
import pytest

from app.core.contracts.provider_media import ProviderImageInput as ImageGenerationInput, ProviderImageReference as InputImageRef
from app.core.integrations.media_provider import bind_media_provider
from app.core.contracts.provider import ProviderConfig
from app.core.contracts.provider_media import RemoteTaskReference
from app.core.contracts.provider_media import ProviderVideoInput as VideoGenerationInput, ProviderVideoFrames, ProviderVideoSubject
from app.core.integrations.image_capabilities import validate_image_options
from app.core.integrations.kling.video_payload import build_create_video_request
from app.core.integrations.video_capabilities import validate_video_options


def _projected_video_input(
    *,
    prompt: str,
    model: str,
    ratio: str,
    first_frame: str | None = None,
) -> VideoGenerationInput:
    """构造仅在 Provider 调用期间存在的帧 Data URL 投影。"""
    return VideoGenerationInput(
        prompt=prompt,
        model=model,
        ratio=ratio,
        seconds=None,
        seed=None,
        watermark=None,
        frame_references=ProviderVideoFrames(
            first_frame=first_frame,
            last_frame=None,
            key_frames=[],
        ),
        subject_references=[],
    )


def _projected_image_reference(image_url: str) -> InputImageRef:
    """使用经过校验的执行期图片引用。"""
    return InputImageRef(image_url=image_url)



def _with_projected_images(
    input_: ImageGenerationInput, references: list[InputImageRef]
) -> ImageGenerationInput:
    """把执行期 Data URL 投影附加到已通过公共契约校验的图片输入。"""
    return input_.model_copy(update={"images": references})


def _patch_httpx_client(monkeypatch: pytest.MonkeyPatch, transport: httpx.MockTransport) -> None:
    """让可灵适配器使用 MockTransport，避免测试访问真实供应商。"""
    real_client = httpx.AsyncClient

    def factory(**kwargs: object) -> httpx.AsyncClient:
        return real_client(transport=transport, timeout=kwargs.get("timeout", 60.0))  # type: ignore[arg-type]

    monkeypatch.setattr(httpx, "AsyncClient", factory)


@pytest.mark.asyncio
async def test_kling_turbo_video_create_and_query(monkeypatch: pytest.MonkeyPatch) -> None:
    """Turbo 文生视频应使用模型专属创建路径和统一视频查询路径。"""

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("authorization") == "Bearer kling-key"
        if request.method == "POST":
            assert request.url.path == "/text-to-video/kling-3.0-turbo"
            body = json.loads(request.content.decode())
            assert body["prompt"] == "城市夜景"
            assert body["settings"] == {"aspect_ratio": "16:9", "duration": 5}
            assert body["options"]["watermark_info"]["enabled"] is False
            return httpx.Response(200, json={"code": 0, "data": {"id": "video-1"}})
        assert request.url.path == "/tasks"
        assert request.url.params["task_ids"] == "video-1"
        return httpx.Response(200, json={"code": 0, "data": [{"id": "video-1", "status": "succeeded", "outputs": [{"type": "video", "url": "https://example/video.mp4"}]}]})

    _patch_httpx_client(monkeypatch, httpx.MockTransport(handler))
    cfg = ProviderConfig(provider="kling", api_key="kling-key")
    inp = VideoGenerationInput(
        prompt="城市夜景", model="kling-3.0-turbo", ratio="16:9", seconds=5, watermark=False
    )
    task_id = await _submit(cfg=cfg, input_=inp)
    assert task_id == "video-1"
    creation = await _poll(cfg=cfg, task_id=task_id)
    assert creation.status == "succeeded"


@pytest.mark.asyncio
async def test_kling_omni_image_to_video_uses_contents(monkeypatch: pytest.MonkeyPatch) -> None:
    """Omni 图生视频应使用首帧 contents 项，不能混入项目关键帧。"""

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/image-to-video/kling-3.0"
        body = json.loads(request.content.decode())
        assert body["contents"] == [
            {"type": "prompt", "text": "人物回头"},
            {"type": "first_frame", "url": "data:image/png;base64,frame"},
        ]
        return httpx.Response(200, json={"code": 0, "data": {"id": "video-2"}})

    _patch_httpx_client(monkeypatch, httpx.MockTransport(handler))
    task_id = await _submit(
        cfg=ProviderConfig(provider="kling", api_key="kling-key"),
        input_=_projected_video_input(
            prompt="人物回头", model="kling-3.0", ratio="9:16", first_frame="frame"
        ),
    )
    assert task_id == "video-2"


@pytest.mark.asyncio
async def test_kling_image_create_and_query(monkeypatch: pytest.MonkeyPatch) -> None:
    """图片生成应使用新版素材、输出设置和统一任务查询。"""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            assert request.url.path == "/image-generation/kling-3.0"
            body = json.loads(request.content)
            assert body["contents"] == [{"type": "prompt", "text": "一只猫"}, {"type": "refer_image", "url": "raw-image"}]
            assert body["settings"] == {"n": 1, "resolution": "2k"}
            assert body["options"] == {"watermark_info": {"enabled": True}}
            return httpx.Response(200, json={"code": 0, "data": {"id": "image-1"}})
        assert request.url.path == "/tasks" and request.url.params["task_ids"] == "image-1"
        return httpx.Response(200, json={"data": [{"id": "image-1", "status": "succeeded",
            "outputs": [{"type": "image", "url": "https://example/image.png"}]}]})

    _patch_httpx_client(monkeypatch, httpx.MockTransport(handler))
    cfg = ProviderConfig(provider="kling", api_key="kling-key")
    inp = ImageGenerationInput(
        prompt="一只猫",
        model="kling-v3",
        resolution_profile="high",
        watermark=True,
    )
    inp = _with_projected_images(inp, [_projected_image_reference("data:image/png;base64,raw-image")])
    task_id = await _submit(cfg=cfg, input_=inp)
    assert task_id == "image-1"
    creation = await _poll(cfg=cfg, task_id=task_id, kind="image_generation")
    assert creation.status == "succeeded"


@pytest.mark.asyncio
async def test_kling_video_poll_normalizes_successful_output(monkeypatch) -> None:
    """新供应商入口直接归一化可灵查询结果。"""
    def handler(request):
        """返回可灵的嵌套结果结构。"""
        assert request.method == "GET"
        return httpx.Response(200, json={"data": [{"status": "succeeded", "outputs": [{"type": "video", "url": "https://example/video.mp4"}]}]})
    _patch_httpx_client(monkeypatch, httpx.MockTransport(handler))
    result = await _poll(cfg=ProviderConfig(provider="kling", api_key="key"), task_id="result-1", kind="video_generation")
    assert result.status == "succeeded"
    assert result.outputs[0].url == "https://example/video.mp4"



@pytest.mark.asyncio
async def test_kling_image_poll_normalizes_successful_output(monkeypatch) -> None:
    """新供应商入口直接归一化可灵查询结果。"""
    def handler(request):
        """返回可灵的嵌套结果结构。"""
        assert request.method == "GET"
        return httpx.Response(200, json={"data": [{"id": "result-1", "status": "succeeded",
            "outputs": [{"type": "image", "url": "https://example/image.png"}]}]})
    _patch_httpx_client(monkeypatch, httpx.MockTransport(handler))
    result = await _poll(cfg=ProviderConfig(provider="kling", api_key="key"), task_id="result-1", kind="image_generation")
    assert result.status == "succeeded"
    assert result.outputs[0].url == "https://example/image.png"



def test_kling_capabilities_reject_unmapped_common_options() -> None:
    """能力矩阵应拒绝可灵当前接口未映射的 seed 与无效时长。"""
    with pytest.raises(ValueError, match="seed"):
        validate_video_options(
            provider="kling",
            model="kling-3.0-turbo",
            input_=VideoGenerationInput(prompt="城市", ratio="16:9", seed=1),
        )
    with pytest.raises(ValueError, match="seconds"):
        validate_video_options(
            provider="kling",
            model="kling-3.0",
            input_=VideoGenerationInput(prompt="城市", ratio="16:9", seconds=16),
        )
    validate_image_options(
        provider="kling",
        model="kling-v3",
        input_=ImageGenerationInput(prompt="猫", n=9, size="2k"),
    )


@pytest.mark.parametrize(("model", "first", "resolution", "audio", "path", "settings"), [
    ("kling-3.0", None, "4k", True, "/text-to-video/kling-3.0",
     {"aspect_ratio": "16:9", "duration": 15, "resolution": "4k", "audio": "native"}),
    ("kling-3.0", "frame", "1080p", False, "/image-to-video/kling-3.0",
     {"duration": 15, "resolution": "1080p", "audio": "off"}),
    ("kling-3.0-turbo", "frame", "1080p", None, "/image-to-video/kling-3.0-turbo",
     {"duration": 15, "resolution": "1080p"}),
])
def test_kling_video_output_settings(model, first, resolution, audio, path, settings):
    endpoint, body = build_create_video_request(VideoGenerationInput(
        model=model, prompt="test", ratio="16:9", seconds=15, resolution=resolution, audio=audio,
        frame_references=ProviderVideoFrames(first_frame=first),
    ))
    assert endpoint == path
    assert body["settings"] == settings
    if first:
        assert body["contents"][-1] == {"type": "first_frame", "url": "data:image/png;base64,frame"}


@pytest.mark.parametrize(("resolution", "audio", "error"), [
    ("4k", None, "resolution"),
    ("1080p", False, "audio"),
])
def test_kling_turbo_rejects_unmapped_output_settings(resolution, audio, error):
    with pytest.raises(ValueError, match=error):
        build_create_video_request(VideoGenerationInput(
            model="kling-3.0-turbo", prompt="test", ratio="16:9", resolution=resolution, audio=audio,
        ))


async def _submit(*, cfg, input_):
    """通过新供应商入口验证单次提交协议。"""
    async with httpx.AsyncClient() as client:
        result = await bind_media_provider(cfg, client=client).invoke(input_)
        return result.task_id if isinstance(result, RemoteTaskReference) else result


async def _poll(*, cfg, task_id, kind="video_generation"):
    """通过新供应商入口验证一次状态观察及结果归一化。"""
    async with httpx.AsyncClient() as client:
        return await bind_media_provider(cfg, client=client).poll(RemoteTaskReference(kind, task_id))



def test_kling_4_omni_distinguishes_edit_base_and_feature_reference_ids():
    input_ = VideoGenerationInput(
        model="kling-4.0", prompt="参考 @video_1 编辑 @video_2", ratio="16:9",
        reference_videos=["https://storage.test/source.mp4"], base_video="https://storage.test/original.mp4",
    )
    _, request = build_create_video_request(input_)
    assert [(item["type"], item["id"]) for item in request["contents"] if "id" in item] == [
        ("feature_video", "video_1"), ("base_video", "video_2"),
    ]


def test_kling_4_limits_combined_reference_materials():
    input_ = VideoGenerationInput(
        model="kling-4.0", prompt="采用多种参考", ratio="16:9",
        frame_references=ProviderVideoFrames(first_frame="image"),
        reference_images=[f"image-{i}" for i in range(10)],
        reference_videos=[f"https://storage.test/{i}.mp4" for i in range(5)],
    )
    with pytest.raises(ValueError, match="15 项参考素材"):
        build_create_video_request(input_)
