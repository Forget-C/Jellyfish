"""共享 HTTP 连接的单次媒体提交与单次观察契约。"""

import json

import httpx
import pytest

from app.core.contracts.provider import ProviderConfig
from app.core.contracts.provider_media import ProviderImageInput, ProviderImageReference, ProviderVideoInput, RemoteTaskReference
from app.core.integrations.media_provider import bind_media_provider, ProviderDataError


@pytest.mark.asyncio
async def test_create_error_is_not_retried_and_missing_id_is_failure():
    """创建失败不自动重提；接口成功但无 ID 也不能进入轮询状态。"""
    requests = []
    responses = [httpx.Response(503), httpx.Response(200, json={})]

    def handle(request):
        """按顺序给出一次 HTTP 失败和一次无 ID 的成功响应。"""
        requests.append(request)
        return responses.pop(0)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
        config = ProviderConfig(provider="vidu", api_key="test", base_url="https://provider.invalid")
        provider = bind_media_provider(config, client=client)
        inp = ProviderVideoInput(prompt="test", model="viduq2", ratio="16:9")
        with pytest.raises(httpx.HTTPStatusError):
            await provider.invoke(inp)
        assert len(requests) == 1
        with pytest.raises(ProviderDataError, match="provider_task_id_missing"):
            await provider.invoke(inp)
        assert len(requests) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("provider_key,kind,payload", [
    ("openai", "video_generation", {"status": "completed"}),
    ("volcengine", "video_generation", {"status": "succeeded", "content": {"video_url": "https://media.invalid/a.mp4"}}),
    ("vidu", "video_generation", {"state": "success", "creations": [{"url": "https://media.invalid/a.mp4"}]}),
    ("vidu", "image_generation", {"state": "success", "creations": [{"url": "https://media.invalid/a.png"}]}),
    ("kling", "video_generation", {"tasks": [{"status": "succeeded", "outputs": [{"type": "video", "url": "https://media.invalid/a.mp4"}]}]}),
    ("kling", "image_generation", {"data": [{"id": "remote-123", "status": "succeeded",
                                           "outputs": [{"type": "image", "url": "https://media.invalid/a.png"}]}]}),
])
async def test_each_poll_uses_one_request_and_preserves_remote_id(provider_key, kind, payload):
    """各供应商成功结果只返回执行期位置，轮询不会调用创建接口。"""
    requests = []

    def handle(request):
        """模拟成功的远端任务状态。"""
        requests.append(request)
        return httpx.Response(200, json=payload)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
        result = await bind_media_provider(
            ProviderConfig(provider=provider_key, api_key="test", base_url="https://provider.invalid"), client=client,
        ).poll(RemoteTaskReference(kind, "remote-123"))
        assert len(requests) == 1 and requests[0].method == "GET"
        assert "remote-123" in str(requests[0].url)
        assert result.status == "succeeded" and len(result.outputs) == 1
        if provider_key == "openai":
            assert result.outputs[0].url.endswith("/videos/remote-123/content")
            assert result.outputs[0].headers == {"Authorization": "Bearer test"}


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["image_generation", "video_generation"])
@pytest.mark.parametrize("state", ["created", "queueing"])
async def test_vidu_accepted_and_queued_tasks_remain_running(kind, state):
    """Vidu 已创建和排队均是合法中间态，只继续查询原 ID。"""
    requests = []

    def handle(request):
        """记录轮询方法，模拟尚无产物的 Vidu 中间态。"""
        requests.append(request)
        return httpx.Response(200, json={"state": state})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
        result = await bind_media_provider(
            ProviderConfig(provider="vidu", api_key="test"), client=client,
        ).poll(RemoteTaskReference(kind, "original-id"))
    assert result.status == "running" and not result.outputs
    assert len(requests) == 1 and requests[0].method == "GET"
    assert requests[0].url.path == "/ent/v2/tasks/original-id/creations"


@pytest.mark.asyncio
async def test_direct_image_uses_explicit_provider_reference_contract():
    """图片引用正常校验和序列化，不绕过 Pydantic 或修改对象私有字段。"""
    requests = []

    def handle(request):
        """捕获请求中只有执行期地址，无业务文件 ID。"""
        requests.append(request)
        return httpx.Response(200, json={"data": [{"b64_json": "aW1hZ2U="}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
        result = await bind_media_provider(
            ProviderConfig(provider="openai", api_key="test", base_url="https://provider.invalid"), client=client,
        ).invoke(
            ProviderImageInput(prompt="test", model="gpt-image-1", images=[ProviderImageReference(image_url="data:image/png;base64,aW1hZ2U=")]),
        )
        assert result[0].b64_json == "aW1hZ2U="
        assert json.loads(requests[0].content)["images"] == [{"image_url": "data:image/png;base64,aW1hZ2U="}]
        assert requests[0].url.path == "/images/edits"


@pytest.mark.asyncio
async def test_poll_http_failure_and_success_without_output_are_distinct():
    """可退避的查询错误保留 HTTP 类型；成功但无视频地址属于不可用数据。"""
    responses = [httpx.Response(429), httpx.Response(200, json={"status": "succeeded", "content": {}})]

    def handle(request):
        """同一远端 ID 的两次独立查询。"""
        return responses.pop(0)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
        config = ProviderConfig(provider="volcengine", api_key="test")
        provider = bind_media_provider(config, client=client)
        with pytest.raises(httpx.HTTPStatusError):
            await provider.poll(RemoteTaskReference("video_generation", "remote"))
        with pytest.raises(ProviderDataError):
            await provider.poll(RemoteTaskReference("video_generation", "remote"))


@pytest.mark.asyncio
async def test_kling_image_failure_requires_matching_remote_id():
    """错误任务的失败不能触发重试，原任务明确失败时应返回可识别的终态。"""
    ids = iter(("other", "original"))

    def handle(request):
        assert request.method == "GET"
        return httpx.Response(200, json={"data": [{"id": next(ids), "status": "failed"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
        provider = bind_media_provider(ProviderConfig(provider="kling", api_key="test"), client=client)
        reference = RemoteTaskReference("image_generation", "original")
        with pytest.raises(ProviderDataError):
            await provider.poll(reference)
        observed = await provider.poll(reference)
        assert observed.status == "failed" and observed.failure_message and not observed.outputs
