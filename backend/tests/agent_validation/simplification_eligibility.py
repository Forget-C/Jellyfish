"""用一次性数据库在精简受理和领取之间变更资格。"""

from contextlib import closing
from hashlib import sha256
from http.server import BaseHTTPRequestHandler
import json
import sqlite3
import sys

from tests.simplification_baseline import RESULT, TEXT, handler, wait_for, workload


def responses(requests, _):
    class Provider(BaseHTTPRequestHandler):
        def do_POST(self):
            assert self.path == "/v1/responses"
            assert self.headers["Authorization"] == "Bearer rotated"
            requests.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            response = {
                "id": "resp_example", "status": "completed",
                "functions": {"extra_body": {"functions": [{"name": "web_search"}]}},
    "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(RESULT)}]}],
                "usage": {"input_tokens": 120, "output_tokens": 30, "total_tokens": 150},
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(response).encode())

    return Provider


CHANGES = {
    "route": """UPDATE models SET params='{"use_responses_api":true}'""",
    "disabled": "UPDATE providers SET status='disabled'",
    "model": "UPDATE models SET name='other'",
    "endpoint": "UPDATE providers SET base_url=base_url||'/other'",
    "capability": """UPDATE models SET capability_profile='{"max_input_tokens":1}'""",
    "rotation": "UPDATE providers SET api_key='rotated'",
    "default": "UPDATE model_settings SET default_text_model_id=NULL",
}
PARAMS = {
    "rotation": {"use_responses_api": True},
    "input": {"extra_body": {"metadata": {"detail": "附件" * 500}}},
    "tools": {"extra_body": {"tools": [{"type": "web_search"}]}},
    "functions": {"extra_body": {"functions": [{"name": "web_search"}]}},
    "output": {"extra_body": {"max_tokens": 65537}},
}


def run(mode):
    provider = responses if mode == "rotation" else handler
    with workload("success", provider_handler=provider) as (client, database, requests, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        chapter = "/api/v1/studio/chapters/chapter"
        before = read(chapter), read(chapter + "/history")
        body = {"request_id": mode, "script_text": TEXT, "chapter_id": "chapter"}
        submit = "/api/v1/text/simplification/tasks"
        if mode in PARAMS:
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("UPDATE models SET params=?", (json.dumps(PARAMS[mode]),))
                if mode == "input":
                    db.execute("""UPDATE models SET capability_profile='{"max_input_tokens":2048}'""")
        task_id = client.post(submit, json=body).raise_for_status().json()["data"]["task_id"]
        if mode in CHANGES:
            with closing(sqlite3.connect(database)) as db, db:
                db.execute(CHANGES[mode])
        path = f"/api/v1/film/tasks/{task_id}"
        worker = launch()
        wait_for(worker, lambda: read(path + "/status")["status"] in {"succeeded", "failed"})
        result = read(path + "/result")
        assert result == read(path + "/result")
        assert before == (read(chapter), read(chapter + "/history"))
        with closing(sqlite3.connect(database)) as db:
            state = json.loads(db.execute("SELECT execution_progress FROM tasks WHERE id=?", (task_id,)).fetchone()[0])
        print(mode, task_id, result["status"], result["error_code"], len(requests), flush=True)
        if mode in ("rotation", "default", "tools"):
            assert len(requests) == 1 and result["result"] == RESULT
            assert not requests[0].get("tools")
            assert ("input" if mode == "rotation" else "messages") in requests[0]
            payload = json.dumps(requests[0], ensure_ascii=False, separators=(",", ":")).encode()
            record, = state["requests"].values()
            assert record["digest"] == sha256(payload).hexdigest() and record["input"] == len(payload)
            key = "max_output_tokens" if mode == "rotation" else "max_tokens"
            assert requests[0][key] == record["output"] == 65536
            assert state["layers"]["task"]["settled"]["requests"] == 1
        else:
            assert not requests and result["status"] == "failed" and result["usage"] is None
            assert not state.get("calls")


if __name__ == "__main__":
    for case in sys.argv[1:] or dict.fromkeys([*CHANGES, *PARAMS]):
        run(case)
