import asyncio
import json
import pytest
from uuid import uuid4
from http.server import ThreadingHTTPServer
from threading import Event, Thread
from app.api.permissions import get_permission_policy
from app.core.permissions import PermissionUnavailable, ProjectAccess
from app.models.llm import Provider
from app.task_worker import TaskWorker
from tests.agent_validation.controlled import provider
from tests.chapter_save import save_chapter
from tests.test_chapter_one_shot_tasks import chapter_task_client
from tests.test_task_admission import Policy
from tests.test_task_worker_access import drain


@pytest.mark.parametrize("change", ["none", "tool", "final", "temporary", "temporary_revoke", "remove", "clue", "clue_before", "clue_after", "clue_changed", "recheck"])
async def test_story_fact_access_at_lookup_and_delivery(chapter_task_client, monkeypatch, change):
    monkeypatch.setenv("JELLYFISH_SOURCE_AGENT", "1")
    client, sessions = chapter_task_client
    path = client.chapter_path
    receipts = []
    unavailable = set()

    class DeliveryPolicy(Policy):
        checks = 0
        deny_story = False

        async def allows(self, principal, action, resource):
            if self.deny_story and resource.kind == "story":
                return False
            if change.startswith("temporary") and action == "execute" and len(receipts) == 5:
                # 权限服务间歇不可用，恢复期间只重查资格，不能重发模型请求。
                self.checks += 1
                # 每次重试均须连续通过任务和章节校验，各模拟一次故障后恢复。
                if resource.kind in {"task", "chapter"} and resource.kind not in unavailable:
                    unavailable.add(resource.kind)
                    raise PermissionUnavailable
                if change == "temporary_revoke":
                    self.level = ProjectAccess.READ
            return await super().allows(principal, action, resource)

    policy = DeliveryPolicy()
    raw = "林渡擦拭眼镜。" if change.startswith("clue") else "林渡拥有眼镜。"
    cases = [
        (json.dumps({"classifications": [{"excerpt": raw, "category": "剧情正文"}]}), "stop"),
        (
            json.dumps(
                {
                    "identities": [
                        dict(unit=1, excerpt=name, name=name, reason="直接出现", attributes={"kind": kind})
                        for name, kind in [("林渡", "person"), ("眼镜", "object")]
                    ]
                }
            ),
            "stop",
        ),
    ]
    with ThreadingHTTPServer(("127.0.0.1", 0), provider(receipts, iter(cases))) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        worker = TaskWorker(sessions, policy=policy)
        try:
            async with sessions.begin() as db:
                item = await db.get(Provider, client.provider_id)
                item.base_url = f"http://127.0.0.1:{server.server_port}/v1"
            (await save_chapter(client, path, json={"raw_text": raw})).raise_for_status()
            last = {}

            async def read():
                return (await client.get(path)).raise_for_status().json()["data"]

            async def analyze(scope):
                body = dict(
                    scope=scope,
                    request_id=str(uuid4()),
                    basis_version=(await read())["basis_version"],
                    **last,
                )
                accepted = (
                    (await client.post(path + "/analysis/tasks", json=body)).raise_for_status().json()["data"]
                )
                last["followup"] = dict(intent="reanalyze_with_new_budget", task_id=accepted["task_id"])
                await asyncio.wait_for(drain(worker), timeout=30)
                return (
                    (await client.get("/api/v1/film/tasks/" + accepted["task_id"] + "/result"))
                    .raise_for_status()
                    .json()["data"]
                )

            if change.startswith("clue"):
                from tests.agent_validation.test_identity_clues import lookup

                note = "林渡此前是钟表匠。"
                cases.insert(1, lookup(dict(name="林渡", project=True, summary_index=2)))
                body = dict(id=str(uuid4()), project_id=(await read())["project_id"],
                            index=2, title="前情", summary=note, raw_text="独立资料")
                (await client.post("/api/v1/studio/chapters", json=body)).raise_for_status()
            assert (await analyze("classification"))["status"] == "succeeded"
            people = (await analyze("identity_reading"))["result"]["identity_reading"]["identities"]
            ids = {i["name"]: i["id"] for i in people}
            if change.startswith("clue"):
                assert note in receipts[-1]["request"]["messages"][-1]["content"]
                event = dict(start=0, excerpt=raw, action="擦拭", nature="实际发生", layer="现实",
                             story_time="待定", audience="可见", participants=[
                                 dict(start=0, excerpt="林渡", role="主体", identity_id=ids["林渡"]),
                                 dict(start=4, excerpt="眼镜", role="物件", identity_id=ids["眼镜"])])
                def reply(_):
                    if change == "clue_after":
                        policy.deny_story = True
                    return json.dumps(dict(events=[event]))

                cases.append((reply, "stop"))
                if change != "clue":
                    before = await read()
                    policy.deny_story = change == "clue_before"
                    if change == "clue_changed":
                        other = "/api/v1/studio/chapters/" + body["id"]
                        (await save_chapter(client, other, json={"summary": "前情已改"})).raise_for_status()
                        # 引用变化已在受理阶段拒绝，无需等到 Worker 领取。
                        rejected = await client.post(path + "/analysis/tasks", json=dict(
                            scope="story_facts", request_id=str(uuid4()), basis_version=(await read())["basis_version"],
                            **last,
                        ))
                        assert rejected.status_code == 409 and "身份查证依据已变化" in rejected.text
                        assert len(receipts) == 3 and await read() == before
                        return
                    task = await analyze("story_facts")
                    assert task["status"] == "failed", task
                    assert len(receipts) == (4 if change == "clue_after" else 3)
                    assert await read() == before
                    return
                assert (await analyze("story_facts"))["status"] == "succeeded"
                (await save_chapter(client, path, json={})).raise_for_status()
                monkeypatch.setitem(client._transport.app.dependency_overrides, get_permission_policy, lambda: policy)
                route = path + "/fact-use?use=saved&event=0&purpose=action"
                saved = (await client.get(route)).raise_for_status().json()["data"]
                assert saved["action"] == "擦拭" and saved["revision"]
                policy.deny_story = True
                denied = await client.get(route)
                assert denied.status_code == 403 and "林渡" not in denied.text and "钟表匠" not in denied.text
                policy.deny_story = False
                assert (await client.get(route)).raise_for_status().json()["data"] == saved
                assert len(receipts) == 4
                return
            claim = dict(
                start=0, excerpt=raw, code="owns", source=ids["林渡"], target=ids["眼镜"], scope="现实"
            )

            def query(_):
                if change == "tool":
                    policy.level = ProjectAccess.READ
                return [
                    dict(
                        type="function",
                        id="lookup",
                        function=dict(name="search_source", arguments=json.dumps(dict(query="眼镜"))),
                    )
                ]

            def answer(_):
                if change == "final" or (change == "recheck" and len(receipts) == 7):
                    policy.level = ProjectAccess.READ
                return json.dumps(
                    dict(findings=[dict(claim=claim, kind="客观归属", reason="原文明示", counter=[])])
                )

            cases.extend(
                [(json.dumps(dict(relations=[claim])), "stop"), (query, "tool_calls"), (answer, "stop")]
            )
            before = await read()
            result = await analyze("story_facts")
            if change.startswith("temporary"):
                assert unavailable == ({"task", "chapter"} if change == "temporary" else {"task"})
                assert policy.checks >= 2 and len(receipts) == 5
            if change in ("none", "temporary", "remove", "recheck"):
                assert result["status"] == "succeeded", result
                delivered = await read()
                evidence = delivered["understanding"]["relations"]
                assert not evidence[0].get("pending_review")
                if change == "recheck":
                    cases.extend([(json.dumps(dict(relations=[claim])), "stop"), (answer, "stop")])
                    late = await analyze("story_facts")
                    assert late["error_code"] == "task_access_denied", late
                    assert await read() == delivered
                    assert len(receipts) == 7
                    return
                if change == "temporary":
                    assert len(evidence) == 1
                    return
                undo = dict(request_id=str(uuid4()), expected_basis_version=delivered["basis_version"],
                            undo_fact_task_id=result["task_id"])
                monkeypatch.setitem(client._transport.app.dependency_overrides, get_permission_policy, lambda: policy)
                policy.level = ProjectAccess.READ
                route = path + "/fact-use?use=saved&event=0&purpose=action"
                assert (await client.get(route)).status_code == 200
                policy.level = ProjectAccess.NONE
                denied = await client.get(route)
                assert denied.status_code == 403 and "林渡" not in denied.text
                policy.level = ProjectAccess.READ
                assert (await client.patch(path, json=undo)).status_code == 403
                assert await read() == delivered
                if change == "remove":
                    change_request = dict(action="核实不存在并移除", reason="作者核定仅借用，无所有权", evidence=evidence)
                    body = dict(relation_decisions=[change_request])
                    assert (await save_chapter(client, path, json=body)).status_code == 403
                    policy.level = ProjectAccess.OPERATE
                    removed = (await save_chapter(client, path, json=body)).raise_for_status().json()["data"]
                    assert not removed["understanding"].get("relations")
                    assert removed["manual_decisions"][-1]["evidence"] == evidence
                    assert (await save_chapter(client, path, json=body)).status_code == 409
                    cases.extend([(json.dumps(dict(relations=[claim])), "stop"), (answer, "stop")])
                    prior = await read()
                    repeated = await analyze("story_facts")
                    assert repeated["status"] == "succeeded"
                    assert not repeated["result"]["applied"]
                    assert repeated["result"]["goal"]["protected_relations"] == [0]
                    assert await read() == prior
                    assert not (await read())["understanding"].get("relations")
                    return
                policy.level = ProjectAccess.OPERATE
                assert (await client.patch(path, json=dict(undo, raw_text="改写"))).status_code == 422
                # 重新核对已进入末轮，人工决定先于迟到答复生效。
                reviewing, release = Event(), Event()

                def delayed(request):
                    reviewing.set()
                    release.wait(15)
                    return answer(request)

                cases.extend([(json.dumps(dict(relations=[claim])), "stop"), (delayed, "stop")])
                late = asyncio.create_task(analyze("story_facts"))
                try:
                    assert await asyncio.to_thread(reviewing.wait, 10)
                    choice = dict(action="确认当前判断", reason="已核对原文", evidence=evidence)
                    decided = (await save_chapter(client, path, json={"relation_decisions": [choice]})).raise_for_status()
                finally:
                    release.set()
                response = await late
                assert not (response.get("result") or {}).get("applied")
                assert len(receipts) == 7
                assert (await client.patch(path, json=undo)).status_code == 409
                assert (await read())["basis_version"] == decided.json()["data"]["basis_version"]
                selected = (await client.get(path + "/history")).raise_for_status().json()["data"][0]
                assert selected["initiated_by"] == ["admin"]
                assert selected["decided_by"] == selected["saved_by"] == "admin"
                await save_chapter(client, path, json={"title": "改后标题"})
                edited = await read()
                assert edited["title"] == "改后标题"
                restore = dict(restore_record_id=selected["id"])
                policy.level = ProjectAccess.READ
                assert (await save_chapter(client, path, json=restore)).status_code == 403
                assert await read() == edited
                policy.level = ProjectAccess.OPERATE
                (await save_chapter(client, path, json=restore)).raise_for_status()
                restored = await read()
                assert restored["understanding"]["relations"] == selected["understanding"]["relations"]
                assert restored["manual_decisions"] == selected["manual_decisions"]
                assert restored["title"] == selected["title"]
                latest = (await client.get(path + "/history")).raise_for_status().json()["data"][0]
                assert latest["initiated_by"] == [] and latest["decided_by"] is None
                assert latest["restored_from"] == selected["id"]
                assert len(receipts) == 7
            else:
                assert result["error_code"] == "task_access_denied", result
                assert (await read()) == before
                assert len(receipts) == (4 if change == "tool" else 5)
        finally:
            worker.text_pool.shutdown()
            server.shutdown()
            thread.join()
