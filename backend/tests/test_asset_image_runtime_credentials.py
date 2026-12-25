"""资产图片通过业务 API 受理，Worker 使用当前凭据和原执行依据。"""

import asyncio
import base64
import json

import httpx
import pytest
from botocore.exceptions import ClientError

from app.api.v1.routes.studio.generation_tasks import router
from app.models.llm import Model, Provider
from app.models.task import Task
from app.task_worker import TaskWorker
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.directing.test_api import client_for
from tests.directing.test_store import database


@pytest.mark.asyncio
@pytest.mark.parametrize(("change", "error"), [
    ("credentials", None),
    ("address", "服务地址"),
    ("model", "型号"),
    ("ownership", "归属"),
    ("deleted", "模型"),
])
async def test_queued_asset_image_validates_runtime_config(tmp_path, monkeypatch, change, error):
    originals = [solid_png((255, 0, 0)), solid_png((0, 0, 255))]
    calls = []
    uploads = {}

    def provider(request):
        calls.append((request.url, request.headers["Authorization"], json.loads(request.content)))
        return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(png).decode()} for png in originals]})

    async def head(**kwargs):
        raise ClientError({"Error": {"Code": "NoSuchKey"}}, "HeadObject")

    async def upload(**kwargs):
        result = (await client.get(f"/api/v1/film/tasks/{task_id}/result")).json()["data"]
        assert result["status"] == "running" and result["stage"] == "saving"
        assert len(result["outputs"]) == len(uploads)
        uploads[kwargs["key"]] = kwargs["data"].read()

    async def download(*, key, max_bytes=None):
        return uploads[key][:max_bytes]

    monkeypatch.setattr("app.core.storage.get_file_info", head)
    monkeypatch.setattr("app.core.storage.upload_file", upload)
    monkeypatch.setattr("app.core.storage.download_file", download)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        client._transport.app.include_router(router, prefix="/api/v1/studio/generation-tasks")
        async with sessions.begin() as db:
            db.add(Provider(tenant_id="default", id="provider", provider_key="openai", name="Images", api_key="original-key",
                            base_url="https://common.invalid", image_base_url="https://images.invalid"))
            await db.flush()
            db.add(Model(id="model", name="gpt-image-1", category="image", provider_id="provider",
                         params={"size": "1024x1024", "default_headers": {"aUtHoRiZaTiOn": "Bearer private-header"}}))
        props = "/api/v1/studio/entities/prop"
        assert (await client.post(props, json={"id": "subject", "name": "道具"})).status_code == 201
        images = f"{props}/subject/images"
        slot = (await client.post(images, json={})).json()["data"]["id"]
        path = f"/api/v1/studio/generation-tasks/assets/prop/subject/slots/{slot}/tasks"
        body = {
            "model_id": "model", "execution_prompt": "酒红围巾",
            "operation_input": {"kind": "image_generation", "size": "1024x1024", "count": 2},
        }
        headers = {"Idempotency-Key": "first-submission"} if change == "credentials" else {}
        accepted = await client.post(path, json=body, headers=headers)
        assert accepted.status_code == 201, accepted.text
        task_id = accepted.json()["data"]["task_id"]
        assert accepted.json()["data"] == {"task_id": task_id, "status": "queued", "reused": False}
        if headers:
            replay = await client.post(path, json=body, headers=headers)
            assert replay.json()["data"] == {"task_id": task_id, "status": "queued", "reused": True}
            assert (await client.post(path, json={**body, "execution_prompt": "其他围巾"}, headers=headers)).status_code == 409
        assert (await client.post(path, json=body)).status_code == 409
        async with sessions.begin() as db:
            provider_row = await db.get(Provider, "provider")
            model = await db.get(Model, "model")
            if change == "credentials":
                provider_row.api_key = "rotated-key"
                model.params = {"size": "1536x1024"}
            elif change == "address":
                provider_row.image_base_url = "https://changed.invalid"
            elif change == "model":
                model.name = "gpt-image-2"
            elif change == "ownership":
                db.add(Provider(tenant_id="default", id="other-provider", provider_key="openai", name="Other", api_key="other-key",
                                base_url="https://common.invalid", image_base_url="https://images.invalid"))
                await db.flush()
                model.provider_id = "other-provider"
            else:
                await db.delete(model)
        async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as handler:
            worker = TaskWorker(sessions, client=handler)
            try:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=True)
        result = await client.get(f"/api/v1/film/tasks/{task_id}/result")
        assert result.status_code == 200, result.text
        if error:
            assert result.json()["data"]["status"] == "failed", result.text
            assert error in result.json()["data"]["error"], result.text
            assert not calls and not uploads
            return
        assert result.json()["data"]["status"] == "succeeded", result.text
        assert calls == [(httpx.URL("https://images.invalid/images/generations"), "Bearer rotated-key", {
            "prompt": "酒红围巾", "model": "gpt-image-1", "size": "1024x1024", "n": 2, "response_format": "url",
        })]
        from tests.test_remote_media_task_events import frames
        output_files = result.json()["data"]["outputs"]
        events = await client.get(f"/api/v1/film/tasks/{task_id}/events")
        archived = [event["payload"] for event in frames(events) if event["type"] == "media.output"]
        assert archived == [{"ordinal": ordinal, "file_id": item["file_id"], "media_type": "image"}
                            for ordinal, item in enumerate(output_files)]
        assert len(archived) == 2
        for item, expected in zip(archived, originals, strict=True):
            asset = await client.get(f"/api/v1/studio/files/{item['file_id']}/download")
            assert asset.status_code == 200, asset.text
            assert asset.content == expected
        async with sessions() as db:
            task = await db.get(Task, task_id)
            persisted = json.dumps(task.input_snapshot)
        for secret in ("original-key", "private-header", "rotated-key"):
            assert secret not in accepted.text + result.text + persisted
