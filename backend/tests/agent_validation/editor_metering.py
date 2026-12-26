"""ED-05 单答复编辑通过原任务核对实收、预占、结算及回执。"""

from contextlib import closing
from functools import partial
from hashlib import sha256
import json
import sqlite3

from tests.simplification_baseline import BACKEND, wait_for, workload
from .chapter_consistency import ISSUE, SOURCE
from .controlled import provider


def run(output_cap=None):
    if (BACKEND / ".env").exists():
        raise RuntimeError("需要无 .env 的隔离工作树")
    replies = []
    arrivals = []

    def responses():
        for reply in replies:
            with closing(sqlite3.connect(database)) as db:
                row, = db.execute("SELECT id, execution_progress FROM tasks WHERE status='running'")
            arrivals.append((row[0], json.loads(row[1])))
            yield reply

    handler = partial(provider, usage={"completion_tokens": 21})
    with workload(responses(), provider_handler=handler) as (client, database, receipts, launch):
        if output_cap is not None:
            client.patch("/api/v1/llm/models/model", json={
                "capability_profile": {"max_output_tokens": output_cap}
            }).raise_for_status()
        worker = launch()

        def check(path, body, candidate, delivery):
            url = f"/api/v1/text/{path}/tasks"
            count = len(receipts)
            payload = dict(body, request_id=f"meter-{count}")
            replies.append((json.dumps(candidate), delivery))
            task = client.post(url, json=payload).raise_for_status().json()["data"]["task_id"]
            endpoint = f"/api/v1/film/tasks/{task}/result"

            def result():
                return client.get(endpoint).raise_for_status().json()["data"]

            wait_for(worker, lambda: result()["status"] in ("failed", "succeeded"))
            answer = result()
            assert client.post(url, json=payload).raise_for_status().json()["data"]["task_id"] == task
            assert answer == result()
            arrival, = receipts[count:]
            raw = json.dumps(arrival["request"], ensure_ascii=False, separators=(",", ":")).encode()
            with closing(sqlite3.connect(database)) as db:
                state = json.loads(db.execute("SELECT execution_progress FROM tasks WHERE id=?", (task,)).fetchone()[0])
            call_id, = state["calls"]
            owner, initial = arrivals[count]
            assert owner == task
            original = initial["calls"][call_id]
            assert original["status"] == "reserved" and original["reserved"]["requests"] == 1
            assert original["reserved"]["input"] == len(raw)
            assert original["reserved"]["output"] == arrival["request"]["max_tokens"]
            if output_cap is not None:
                assert arrival["request"]["max_tokens"] == output_cap
            assert initial["requests"][call_id]["operation"] == task
            call = state["calls"][call_id]
            assert state["requests"][call_id]["digest"] == sha256(raw).hexdigest()
            print(path, delivery, task[:8], call_id[:8], call["status"], answer["status"], answer["usage"], flush=True)
            for layer in state["layers"].values():
                assert layer["settled"] == call["settled"]
                assert {k: v for k, v in layer["reserved"].items() if v} == call["reserved"]
            if delivery == "unknown":
                assert call["status"] == "unknown" and call["reserved"]["requests"] == 1
                assert answer["usage"] is None and answer["error_code"] == "dispatch_unknown"
            else:
                stage = answer["usage"]["stages"][answer["operation_key"]]
                assert stage == answer["usage"]["plan"]
                assert stage["requests"] == stage["unavailable"] == 1
                assert stage["tools"] == stage["corrections"] == 0
                if delivery in ("stop", "failed"):
                    assert stage["estimated_input"] == len(raw) and stage["output_tokens"] == 21
                    assert call["settled"] == dict(requests=1, input=len(raw), output=21)
                else:
                    assert call["status"] == "failed" and call["settled"] == dict(requests=1)
            assert answer["status"] == ("succeeded" if delivery == "stop" and candidate else "failed")
            return task, answer["result"]

        chapter = dict(chapter_id="chapter", script_text=SOURCE)
        report = dict(checked_lines=[1, 2], issues=[ISSUE], has_issues=True)
        check_id, basis = check("consistency-check", chapter, report, "stop")
        selected = dict(basis, issues=[dict(basis["issues"][0], resolution="repair")])
        for path, body, valid in [
            ("idea", dict(project_id="project", draft_id="draft", idea="夜航", draft="旧稿"), dict(candidate="夜色。")),
            ("optimization", dict(chapter, consistency=selected, check_task_id=check_id),
             dict(optimized_script_text="  🌙灯亮。\n灯灭。 ", change_summary="第二处")),
            ("consistency-check", chapter, report),
        ]:
            if path != "consistency-check":
                check(path, body, valid, "stop")
            if path == "idea":
                check(path, body, valid, "failed")
            for delivery in ("stop", 503, "unknown"):
                check(path, body, [], delivery)


if __name__ == "__main__":
    run()
