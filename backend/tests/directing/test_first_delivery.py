"""从已核对方案经真实 Worker 到首次画布的交付权限与回执。"""
import asyncio
import json
from uuid import uuid4

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from app.api.identity import get_identity_provider
from app.core.identity import InvalidMembership
from app.core.permissions import ProjectAccess
from app.models.llm import ModelSettings
from app.task_worker import TaskWorker
from tests.directing.test_access import BASE, DRAFTS, Team
from tests.directing.test_api import client_for
from tests.directing.test_canvas_deletion import scene_path
from tests.directing.test_store import database


class ExternalModel(BaseChatModel):
    @property
    def _llm_type(self):
        return "delivery"

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        args = json.loads(messages[1].content)
        result = {"issues": []}
        if "storyboard_draft" not in args:
            source = args["script_text"]
            result = {"shots": [{"id": "entry", "excerpt": source, "visible_result": {
                "state": "fact", "text": source, "excerpt": source}}]}
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content=json.dumps(result, ensure_ascii=False)))])


@pytest.mark.asyncio
@pytest.mark.parametrize("withdraw", ["permission", "member", None])
async def test_check_is_read_only_and_delivery_requires_original_operator(tmp_path, monkeypatch, withdraw):
    monkeypatch.setattr("app.task_worker.build_langchain_chat", lambda **_: ExternalModel())
    team = Team()
    overrides = {**team.overrides(), get_identity_provider: lambda: team}
    async with database(tmp_path) as sessions, client_for(sessions, overrides=overrides) as client:
        await scene_path(client, sessions)
        async with sessions.begin() as db:
            db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id="delete-model"))
        path = DRAFTS + f"/{uuid4()}"
        query = {"project_id": "p1"}
        chapter = (await client.get(BASE)).json()["data"]
        scenes = [{"id": "first", "title": "前场", "span": {"start": 0, "end": 7}}]
        draft = {"revision": 0, "stage": "configure", "scenes": scenes, "source_version": chapter["source_version"]}
        saved = await client.put(path, params=query, json=draft)
        assert saved.is_success, saved.text
        body = {"revision": saved.json()["data"]["revision"], "request_id": str(uuid4())}
        response = await client.post(path + "/generate", params=query, json=body)
        assert response.is_success, response.text
        worker = TaskWorker(sessions, identity_provider=team, policy=team)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            state = (await client.get(path, params=query)).json()["data"]
            run = state["runs"][0]
            assert run["review_status"] == "passed", run
            request = {"revision": state["revision"], "canvas_id": state["canvas_id"],
                       "task_ids": [run["task_id"]], "defer": True}

            async def post(action):
                return await client.post(path + "/" + action, params=query, json=request)

            checked = await post("delivery-check")
            assert checked.is_success, checked.text
            assert checked.json()["data"]["revision"] == request["revision"]
            assert not checked.json()["data"]["delivery_failed"]
            accepted = await post("deliver")
            assert accepted.is_success, accepted.text
            team.user = "colleague"
            assert (await post("delivery-check")).status_code == 409
            team.user = "creator"
            team.access = ProjectAccess.READ
            pending = (await post("delivery-check")).json()["data"]
            assert pending["delivering"] and not pending["verifying_delivery"]
            if withdraw != "permission":
                team.access = ProjectAccess.OPERATE
            if withdraw == "member":
                # 外部身份服务允许恢复，但在首次保存提交之前成员已失效。
                resolve = team.resolve

                async def invalid(**_):
                    raise InvalidMembership

                async def revoke(**keys):
                    principal = await resolve(**keys)
                    team.resolve = invalid
                    return principal

                team.resolve = revoke
            await worker.tick()
            team.access = ProjectAccess.OPERATE
            if withdraw == "member":
                team.resolve = resolve
            await worker.tick()
            state = (await post("delivery-check")).json()["data"]
            assert not state["delivering"]
            assert state["delivered"] == (not withdraw)
            listing = DRAFTS.rsplit("/", 1)[0] + "/canvases"
            result = (await client.get(listing, params=query)).json()["data"]
            assert result["pagination"]["total"] == int(not withdraw)
            if not withdraw:
                assert (await post("deliver")).json()["data"]["canvas_id"] == request["canvas_id"]
                team.access = ProjectAccess.READ
                assert (await post("delivery-check")).json()["data"]["delivered"]
                team.user = "colleague"
                assert (await post("delivery-check")).status_code == 409
        finally:
            worker.text_pool.shutdown(wait=True)
