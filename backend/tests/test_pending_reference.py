"""仅在独占 MySQL 和回环私有 MinIO 上验证过期的视频生成意图。"""

import os
import re

import boto3
import httpx
import pytest

from app.config import settings
from app.task_worker import TaskWorker
from tests.test_generation_canvas_runs import runtime
from tests.test_kling_canvas_recovery import tick, upload_reference


@pytest.mark.skipif(os.environ.get("S12B_PENDING_REFERENCE") != "1", reason="requires dedicated private MinIO")
@pytest.mark.asyncio
@pytest.mark.parametrize("runtime", ["mysql"], indirect=True)
async def test_pending_reference_cannot_sign_or_submit(runtime, tmp_path, monkeypatch):
    assert settings.s3_endpoint_url == "http://127.0.0.1:39331"
    assert settings.s3_bucket_name and re.fullmatch(r"jf31-[0-9]+", settings.s3_bucket_name)
    assert settings.s3_base_path.startswith("validation/")
    preview = await upload_reference(runtime, tmp_path, ordinary=True)
    clip = runtime.document["cards"][0]["file_id"]
    path = "/files/" + clip
    # 仅在独立测试桶中对照 SDK 限时读取，绝不把回环地址交给供应商。
    client = boto3.client("s3", endpoint_url=settings.s3_endpoint_url, region_name="us-east-1",
                          aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
    bucket = settings.s3_bucket_name + "-delivery"
    client.create_bucket(Bucket=bucket)
    content = (tmp_path / "input.mp4").read_bytes()
    client.put_object(Bucket=bucket, Key="clip.mp4", Body=content)
    url = client.generate_presigned_url("get_object", Params={"Bucket": bucket, "Key": "clip.mp4"}, ExpiresIn=60)
    # 保留生成卡与模型，仅撤下视频及关联，避免因生成卡消失而拒绝旧预检。
    model = runtime.document["cards"][1]
    standalone = {**model, "input_bindings": [], "prompt": {"segments": [model["prompt"]["segments"][0]]}}
    saved = await runtime.client.put(runtime.url, json={
        "request_id": "withdraw", "expected_revision": 2,
        "document": {**runtime.document, "cards": [standalone], "edges": [], "input_order": {}},
    })
    assert saved.status_code == 200, saved.text
    deleted = await runtime.client.delete(path, params={"project_id": runtime.project_id})
    assert deleted.status_code == 200, deleted.text
    assert (await runtime.client.get(path)).json()["data"]["deletion_status"] == "pending"
    async with httpx.AsyncClient(trust_env=False) as local:
        assert (await local.get(url)).content == content
    assert (await runtime.client.get(path + "/download")).status_code == 410

    async def unexpected_sign(**kwargs):
        pytest.fail("pending clip reached delivery")

    def unexpected_submit(request):
        pytest.fail("stale intent reached provider")

    monkeypatch.setattr("app.core.storage.prepare_provider_media_url", unexpected_sign)
    stale = await runtime.client.post(runtime.url + "/runs", json={
        "request_id": "stale-run", "preview_token": preview["preview_token"],
    })
    assert stale.status_code == 409, stale.text
    restored = await runtime.client.put(runtime.url, json={
        "request_id": "stale-reference", "expected_revision": 3, "document": runtime.document,
    })
    assert restored.status_code == 422, restored.text
    assert restored.json()["detail"]["code"] == "INVALID_MEDIA_FILE", restored.text
    async with httpx.AsyncClient(transport=httpx.MockTransport(unexpected_submit)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await tick(worker)
        finally:
            worker.text_pool.shutdown(wait=False)
    assert (await runtime.client.get(runtime.url + "/runtime")).json()["data"]["runs"] == []
