"""可灵视频恢复通过画布运行、公开任务结果及远端 HTTP 边界验证。"""

import asyncio
import json
import subprocess
from datetime import datetime, timedelta

import httpx
import pytest
import pytest_asyncio

from app.api.v1.routes.studio.files import router
from app.core.contracts.storage import StorageFailure
from app.models.llm import Model, Provider
from app.task_worker import TaskWorker, WorkerLimits
from tests.test_generation_canvas_runs import runtime
from tests.test_generation_canvas_images import image_storage


@pytest_asyncio.fixture
async def reference_preview(runtime, image_storage, request, tmp_path):
    return await upload_reference(runtime, tmp_path, getattr(request, "param", 5))


async def upload_reference(runtime, tmp_path, seconds=5, *, ordinary=False):
    video = tmp_path / "input.mp4"
    two_clips = seconds == "combined"
    seconds = 11 if two_clips else seconds
    subprocess.run([
        "ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"color=c=blue:s=32x24:r=10:d={seconds}",
        "-movflags", "+faststart", str(video),
    ], check=True)

    runtime.app.include_router(router, prefix="/files")
    uploaded = await runtime.client.post("/files/upload", files={"file": ("ref.mp4", video.read_bytes(), "video/mp4")},
        data={"project_id": runtime.project_id} if ordinary else
             {"project_id": runtime.project_id, "usage_kind": "canvas_upload", "source_ref": runtime.canvas_id})
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()["data"]["id"]
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = "video", "kling-4.0-flash", {}
        selected = await db.get(Provider, runtime.provider_id)
        selected.provider_key = "kling"
    source = {"canvas_id": runtime.canvas_id, "card_id": "clip", "port_id": "video", "position": 0}
    doc = runtime.document
    doc["cards"] = [
        {"id": "clip", "type": "content.video", "file_id": file_id},
        {"id": "v", "type": "model.video", "model_id": runtime.model_id,
         "config": {"ratio": "16:9", "seconds": 5, "resolution": "720p"},
         "prompt": {"segments": [{"kind": "text", "id": "prompt", "text": "参考 "},
                                 {"kind": "reference", "id": "mention", "binding_id": "ref", "source": source}]},
         "input_bindings": [{"id": "ref", "source": source, "input_port": "reference_video"}]},
    ]
    doc["edges"] = [{"id": "clip", "source_card": "clip", "source_port": "video",
                     "target_card": "v", "target_port": "reference_video"}]
    doc["input_order"] = {"v": {"reference_video": ["clip"]}}
    if two_clips:
        another = await runtime.client.post("/files/upload", files={"file": ("ref-2.mp4", video.read_bytes(), "video/mp4")},
            data={"project_id": runtime.project_id, "usage_kind": "canvas_upload", "source_ref": runtime.canvas_id})
        assert another.status_code == 201, another.text
        doc["cards"].append({"id": "clip-2", "type": "content.video", "file_id": another.json()["data"]["id"]})
        doc["cards"][1]["input_bindings"].append({"id": "ref-2", "source": {**source, "card_id": "clip-2"},
                                                  "input_port": "reference_video"})
        doc["edges"].append({**doc["edges"][0], "id": "clip-2", "source_card": "clip-2"})
        doc["input_order"]["v"]["reference_video"].append("clip-2")
    saved = await runtime.client.put(runtime.url, json={"request_id": "clip-run", "expected_revision": 1, "document": doc})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + "/precheck", json={"card_id": "v"})).json()["data"]
    assert preview["can_run"], preview
    return preview

async def submit(runtime, preview, request_id="clip-run"):
    response = await runtime.client.post(runtime.url + "/runs", json={
        "request_id": request_id, "preview_token": preview["preview_token"],
    })
    assert response.status_code == 200, response.text
    return response.json()["data"]["task_ids"][0]


async def tick(worker):
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    await asyncio.sleep(0)


async def result(runtime, task_id):
    response = await runtime.client.get(f"/api/v1/film/tasks/{task_id}/result")
    assert response.status_code == 200, response.text
    return response.json()["data"]


@pytest.mark.asyncio
async def test_recovers_kling_submission_after_invalid_receipt_and_worker_restart(runtime, reference_preview, monkeypatch):
    signed_url = "https://private.test/ref.mp4?X-Amz-Signature=do-not-leak"

    async def sign(*, key, content_type, membership, authorize, expected_hash):
        assert membership.tenant_id == "default"
        await authorize()
        return signed_url

    monkeypatch.setattr("app.core.storage.prepare_provider_media_url", sign)
    calls = []
    task_id = await submit(runtime, reference_preview)

    def remote(request):
        calls.append(request)
        if request.method == "POST":
            return httpx.Response(200, text="receipt unavailable")
        if request.url.host == "media.test":
            return httpx.Response(200, content=b"generated video", headers={"Content-Type": "video/mp4"})
        return httpx.Response(200, json={"code": 0, "data": [{
            "id": "different-id", "external_id": "different-local-task", "status": "failed",
        }, {
            "id": "remote-video", "external_id": task_id, "status": "succeeded",
            "outputs": [{"type": "video", "url": "https://media.test/out.mp4"}],
        }]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await tick(worker)
            body = json.loads(calls[0].content)
            assert body["options"]["external_task_id"] == task_id
        finally:
            worker.text_pool.shutdown(wait=False)

        resumed = TaskWorker(runtime.sessions, client=client)
        try:
            await tick(resumed)
            assert dict(calls[1].url.params) == {"external_task_ids": task_id}
            await tick(resumed)
            assert dict(calls[2].url.params) == {"task_ids": "remote-video"}
        finally:
            resumed.text_pool.shutdown(wait=False)

    assert [request.method for request in calls].count("POST") == 1
    assert (await result(runtime, task_id))["status"] == "succeeded"


@pytest.mark.asyncio
async def test_kling_reference_preparation_failure_preserves_input_without_submission(runtime, reference_preview, monkeypatch):
    async def sign(*, key, content_type, membership, authorize, expected_hash):
        assert membership.tenant_id == "default"
        await authorize()
        raise StorageFailure("外部 S3 素材交付失败（PutObject，HTTP 403）")

    def unexpected(request):
        pytest.fail(f"素材准备失败时不得提交 {request.method} {request.url.path}")

    monkeypatch.setattr("app.core.storage.prepare_provider_media_url", sign)
    task_id = await submit(runtime, reference_preview)
    async with httpx.AsyncClient(transport=httpx.MockTransport(unexpected)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await tick(worker)
        finally:
            worker.text_pool.shutdown(wait=False)
    observed = await result(runtime, task_id)
    assert observed["status"] == "failed"
    assert observed["error_code"] == "media_preparation_failed"
    assert all(token in observed["error"] for token in ("素材", "ref", "HTTP 403"))
    assert (await runtime.client.post(runtime.url + "/precheck", json={"card_id": "v"})).json()["data"]["can_run"]


@pytest.mark.asyncio
async def test_kling_query_timeout_never_resubmits_and_read_failure_allows_active_retry(runtime, reference_preview, monkeypatch):
    now = datetime.now()
    monkeypatch.setattr("app.task_worker.utcnow", lambda: now)
    monkeypatch.setattr("app.services.task_service.utcnow", lambda: now)
    issued = []

    async def sign(*, key, content_type, membership, authorize, expected_hash):
        assert membership.tenant_id == "default"
        await authorize()
        url = f"https://private.test/{key}?X-Amz-Signature=hidden-{len(issued)}"
        issued.append(url)
        return url

    monkeypatch.setattr("app.core.storage.prepare_provider_media_url", sign)
    calls = []
    bodies = []

    def remote(request):
        calls.append(request)
        if request.method == "POST":
            bodies.append(json.loads(request.content))
            return httpx.Response(200, json={"code": 0, "data": {"id": f"remote-{len(bodies)}"}})
        if len(calls) == 2:
            raise httpx.ReadTimeout("timeout", request=request)
        if len(calls) == 3:
            return httpx.Response(200, json={"code": 0, "data": [{"id": "other-task", "status": "failed"}]})
        return httpx.Response(200, json={"code": 0, "data": [{
            "id": "remote-1", "status": "failed",
            "message": f"下载参考视频失败：{issued[0]} private-secret",
        }]})

    task_id = await submit(runtime, reference_preview)
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as client:
        worker = TaskWorker(runtime.sessions, client=client, limits=WorkerLimits(tracking_seconds=1))
        try:
            await tick(worker)
            now += timedelta(seconds=2)
            await tick(worker)
            assert (await result(runtime, task_id))["status"] == "running"
            assert [request.method for request in calls] == ["POST", "GET"]

            now += timedelta(seconds=16)
            await tick(worker)
            assert (await result(runtime, task_id))["status"] == "running"

            now += timedelta(seconds=16)
            await tick(worker)
            failed = await result(runtime, task_id)
            assert failed["status"] == "failed"
            assert "下载参考视频失败" in failed["error"]
            assert "private-secret" not in failed["error"] and "X-Amz-" not in failed["error"]
            await tick(worker)
            assert [request.method for request in calls] == ["POST", "GET", "GET", "GET"]
            assert all(dict(call.url.params) == {"task_ids": "remote-1"} for call in calls[1:])

            response = await runtime.client.post(runtime.url + "/precheck", json={"card_id": "v"})
            retry_id = await submit(runtime, response.json()["data"], "manual-retry")
            await tick(worker)
        finally:
            worker.text_pool.shutdown(wait=False)

    assert retry_id != task_id
    assert [body["options"]["external_task_id"] for body in bodies] == [task_id, retry_id]
    assert [body["contents"][-1]["url"] for body in bodies] == issued
    assert issued[0].split("?")[0] == issued[1].split("?")[0]


@pytest.mark.asyncio
@pytest.mark.parametrize(("reference_preview", "reason"), [
    (1, "单段时长"), (25, "单段时长"), ("combined", "总时长"),
], indirect=["reference_preview"])
async def test_kling_probes_unmeasured_upload_before_signing(runtime, reference_preview, monkeypatch, reason):
    async def sign(*, key, content_type, membership, authorize, expected_hash):
        assert membership.tenant_id == "default"
        await authorize()
        pytest.fail("超出时长限制的视频不可签名")

    def unexpected(request):
        pytest.fail(f"时长无效时不得提交 {request.method} {request.url.path}")

    monkeypatch.setattr("app.core.storage.prepare_provider_media_url", sign)
    task_id = await submit(runtime, reference_preview)
    async with httpx.AsyncClient(transport=httpx.MockTransport(unexpected)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await tick(worker)
        finally:
            worker.text_pool.shutdown(wait=False)
    observed = await result(runtime, task_id)
    assert observed["status"] == "failed"
    assert observed["error_code"] == "media_preparation_failed"
    assert reason in observed["error"]
