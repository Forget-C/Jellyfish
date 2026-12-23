import json
import pytest
from uuid import uuid4
from http.server import ThreadingHTTPServer
from threading import Thread
from app.core.permissions import ProjectAccess
from app.models.llm import Provider
from app.task_worker import TaskWorker
from tests.agent_validation.controlled import provider
from tests.chapter_save import save_chapter
from tests.test_chapter_one_shot_tasks import chapter_task_client
from tests.test_task_admission import Policy
from tests.test_task_worker_access import drain


@pytest.mark.parametrize("change", ["none", "tool", "final"])
async def test_story_fact_access_at_lookup_and_delivery(chapter_task_client, monkeypatch, change):
    monkeypatch.setenv("JELLYFISH_SOURCE_AGENT", "1")
    client, sessions = chapter_task_client
    path = client.chapter_path
    policy = Policy()
    raw = "林渡拥有眼镜。"
    receipts = []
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
                await drain(worker)
                return (
                    (await client.get("/api/v1/film/tasks/" + accepted["task_id"] + "/result"))
                    .raise_for_status()
                    .json()["data"]
                )

            assert (await analyze("classification"))["status"] == "succeeded"
            people = (await analyze("identity_reading"))["result"]["identity_reading"]["identities"]
            ids = {i["name"]: i["id"] for i in people}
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
                if change == "final":
                    policy.level = ProjectAccess.READ
                return json.dumps(
                    dict(findings=[dict(claim=claim, kind="客观归属", reason="原文明示", counter=[])])
                )

            cases.extend(
                [(json.dumps(dict(relations=[claim])), "stop"), (query, "tool_calls"), (answer, "stop")]
            )
            before = await read()
            result = await analyze("story_facts")
            if change == "none":
                assert result["status"] == "succeeded", result
                assert not (await read())["understanding"]["relations"][0].get("pending_review")
            else:
                assert result["error_code"] == "task_access_denied", result
                assert (await read()) == before
            assert len(receipts) == (4 if change == "tool" else 5)
        finally:
            worker.text_pool.shutdown()
            server.shutdown()
            thread.join()
