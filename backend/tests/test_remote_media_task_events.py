"""Remote media tasks retain their original identity across Worker lifecycles."""

import asyncio
import json
from datetime import timedelta

import httpx
import pytest
from botocore.exceptions import ClientError

from app.dependencies import get_db
from app.models.experiment_sessions import ExperimentSession
from app.models.llm import Model, Provider
from app.services.task_service import utcnow
from app.task_worker import TaskWorker
from tests.directing.test_api import client_for
from tests.directing.test_store import database


async def tick(worker):
    await worker.tick()
    await asyncio.gather(*tuple(worker.jobs.values()))


def frames(response):
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    return [json.loads(line.removeprefix("data: ")) for line in response.text.splitlines() if line.startswith("data: ")]


@pytest.mark.asyncio
@pytest.mark.parametrize("outcome", ["archived", "address", "account", "cancel", "cancel_denied", "unknown"])
async def test_remote_media_task_recovery_reports_committed_facts(tmp_path, monkeypatch, outcome):
    requests, uploads = [], {}
    payload = {"model_id": "model", "execution_prompt": "镜头慢慢推进",
               "operation_input": {"kind": "video_generation", "ratio": "16:9", "resolution": "720p", "seconds": 5}}

    def provider(request):
        method, path = request.method, request.url.path
        requests.append((method, path, request.headers.get("Authorization")))
        assert request.url.host == "videos.invalid"
        if path == "/ent/v2/text2video":
            assert method == "POST"
            if outcome == "unknown":
                raise httpx.ReadTimeout("the provider may have received the request", request=request)
            return httpx.Response(200, json={"task_id": "original-video"})
        if path == "/ent/v2/tasks/original-video/cancel":
            assert method == "POST" and json.loads(request.content) == {"id": "original-video"}
            return httpx.Response(403 if outcome == "cancel_denied" else 202, json={})
        assert method == "GET" and path == "/ent/v2/tasks/original-video/creations"
        if outcome == "account":
            return httpx.Response(404, json={"secret": "provider-response-body"})
        if outcome == "cancel":
            return httpx.Response(200, json={"state": "cancelled"})
        return httpx.Response(200, json={"state": "success", "creations": [{"b64_json": "dmlkZW8="}]})

    async def head(**_):
        raise ClientError({"Error": {"Code": "NoSuchKey"}}, "HeadObject")

    async def upload(**kwargs):
        result = (await client.get(task_path + "/result")).json()["data"]
        assert result["status"] == "running" and result["stage"] == "saving"
        assert result["outputs"] == []
        uploads[kwargs["key"]] = kwargs["data"].read()

    async def download(*, key):
        return uploads[key]

    monkeypatch.setattr("app.core.storage.get_file_info", head)
    monkeypatch.setattr("app.core.storage.upload_file", upload)
    monkeypatch.setattr("app.core.storage.download_file", download)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async def scoped_db():
            async with sessions() as db:
                yield db
                await db.commit()

        client._transport.app.dependency_overrides[get_db] = scoped_db
        async with sessions.begin() as db:
            db.add(Provider(tenant_id="default", id="provider", provider_key="vidu", name="Vidu", api_key="original", base_url="https://common.invalid",
                            video_base_url="https://videos.invalid"))
            db.add(ExperimentSession(tenant_id="default", owner_user_id="admin", id="video", lab_type="video"))
            await db.flush()
            db.add(Model(id="model", name="viduq3-turbo", category="video", provider_id="provider"))

        receipt = await client.post("/api/v1/studio/chat/sessions/video/video/turns", json=payload,
                                    headers={"Idempotency-Key": "video-intent"})
        assert receipt.status_code == 202, receipt.text
        listing = await client.get("/api/v1/film/tasks", params={"task_kind": "video_generation", "target_id": "video"})
        found, = listing.json()["data"]["items"]
        task_path = f"/api/v1/film/tasks/{found['task_id']}"
        assert (await client.get(task_path + "/status")).json()["data"]["supported_events"] == ["task.status", "media.output"]

        async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
            original_worker = TaskWorker(sessions, client=transport)
            recovered = TaskWorker(sessions, client=transport)
            try:
                await tick(original_worker)
                async with sessions.begin() as db:
                    config = await db.get(Provider, "provider")
                    config.api_key = "rotated"
                    if outcome == "address":
                        config.video_base_url = "https://changed.invalid"
                    (await db.get(Model, "model")).name = "changed-after-submission"

                if outcome in {"cancel", "cancel_denied"}:
                    cancel = await client.post(task_path + "/cancel", json={})
                    assert cancel.json()["data"]["remote_cancellation"] == "requested"

                runner = asyncio.create_task(recovered.run())

                async def wait_for_status(predicate):
                    async with asyncio.timeout(4):
                        while True:
                            status = (await client.get(task_path + "/status")).json()["data"]
                            if predicate(status):
                                return status
                            await asyncio.sleep(0.02)

                try:
                    if outcome == "cancel":
                        waiting = await wait_for_status(lambda status: status["remote_cancellation"] == "accepted")
                        assert waiting["status"] == "running"
                        next_tick = utcnow() + timedelta(seconds=6)
                        monkeypatch.setattr("app.task_worker.utcnow", lambda: next_tick)
                    if outcome == "unknown":
                        # Keep the restarted scheduler alive through another polling interval.
                        await asyncio.sleep(1.1)
                    else:
                        await wait_for_status(lambda status: status["status"] not in {"queued", "running"})
                finally:
                    recovered.stopping.set()
                    await runner

                result = (await client.get(task_path + "/result")).json()["data"]
                assert requests[0] == ("POST", "/ent/v2/text2video", "Token original")
                assert sum(path == "/ent/v2/text2video" for _, path, _ in requests) == 1
                assert all(auth == "Token rotated" for _, _, auth in requests[1:])
                if outcome == "unknown":
                    assert result["status"] == "running" and result["stage"] == "submission_unknown"
                    assert len(requests) == 1
                    return
                assert result["generation_delivery"]["provider_task_id"] == "original-video"
                outgoing = frames(await client.get(task_path + "/events"))
                assert [event["cursor"] for event in outgoing] == list(range(1, len(outgoing) + 1))
                assert outgoing[-1]["type"] == "task.status"
                assert outgoing[-1]["payload"]["status"] == result["status"]
                artifacts = [event["payload"] for event in outgoing if event["type"] == "media.output"]
                if outcome == "archived":
                    assert result["status"] == "succeeded", result
                    output, = result["outputs"]
                    assert artifacts == [{"ordinal": 0, "file_id": output["file_id"], "media_type": "video"}]
                    downloadable = await client.get(f"/api/v1/studio/files/{output['file_id']}/download")
                    assert downloadable.content == b"video"
                elif outcome == "cancel":
                    assert result["status"] == "cancelled" and result["remote_cancellation"] == "confirmed"
                    assert not artifacts
                else:
                    assert result["status"] == ("cancelled" if outcome == "cancel_denied" else "failed")
                    assert result["error_code"] == "tracking_interrupted"
                    assert "远端任务可能仍在执行" in result["error"]
                    assert "provider-response-body" not in result["error"]
                    assert not artifacts
                    if outcome == "address":
                        assert len(requests) == 1
                    if outcome == "cancel_denied":
                        assert result["remote_cancellation"] == "unconfirmed"
            finally:
                original_worker.text_pool.shutdown(wait=True)
                recovered.text_pool.shutdown(wait=True)
