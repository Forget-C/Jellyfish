"""Explicit process acceptance for the synthetic simplification workload."""

import asyncio
from contextlib import ExitStack, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from hashlib import sha256
from pathlib import Path
import os
import socket
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time
import unittest

import httpx
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url, isolated_storage_environment
from tests.worker_process import (
    BACKEND,
    sqlite_worker_environment,
    start_test_worker,
    validate_worker_environment,
)

TEXT = "下了一整晚的雨，终于停了。"
RESULT = {"simplified_script_text": "雨停了。", "simplification_summary": "保留天气转折。"}
USAGE = {"prompt_tokens": 120, "completion_tokens": 30, "total_tokens": 150}


RECEIPTS = {
    "success": USAGE,
    "cached": {**USAGE, "prompt_tokens_details": {"cached_tokens": 40}},
    "zero": {"prompt_tokens": 0, "prompt_tokens_details": {"cached_tokens": 0}},
    "missing": None,
    "invalid": {"total_tokens": "invalid"},
}


async def seed(url, port, *, initialized=False):
    from app.models import Base
    from app.models.studio import Project, Chapter
    from app.models.llm import Model, ModelSettings, Provider

    engine = create_async_engine(url)
    try:
        async with engine.begin() as connection:
            if engine.dialect.name == 'mysql' and not initialized:
                from sqlalchemy import inspect
                if await connection.run_sync(lambda conn: inspect(conn).get_table_names()):
                    raise ValueError('MySQL verification requires a fresh empty database')
            if not initialized:
                await connection.run_sync(Base.metadata.create_all)
        async with async_sessionmaker(engine).begin() as db:
            db.add(
                Provider(
                    tenant_id="default", id="provider",
                    provider_key="openai",
                    name="fixture",
                    api_key="synthetic",
                    base_url=f"http://127.0.0.1:{port}/v1",
                )
            )
            await db.flush()
            db.add(Project(tenant_id="default", id="project", name="项目", style="真人都市"))
            await db.flush()
            db.add(Chapter(id="chapter", project_id="project", index=1, title="章节", raw_text=""))
            db.add(Model(id="model", provider_id="provider", name="gpt-4o", category="text"))
            await db.flush()
            if initialized:
                settings = await db.get(ModelSettings, 1)
                settings.default_text_model_id = "model"
            else:
                db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id="model"))
    finally:
        await engine.dispose()


def handler(requests, case):
    class Provider(BaseHTTPRequestHandler):
        def do_POST(self):
            payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(payload)
            outcome = case(payload) if callable(case) else case
            if outcome is None:  # Worker terminated after sending the request.
                return
            if outcome == "truncated":
                time.sleep(0.3)
                self.send_response(200)
                self.send_header("Content-Length", "4096")
                self.end_headers()
                self.wfile.write(b'{"choices":[')
                return
            message = {"role": "assistant", "content": json.dumps(RESULT)}
            response = {
                "id": "chatcmpl-example",
                "object": "chat.completion",
                "model": "gpt-4o",
                "created": 1700000000,
                "usage": RECEIPTS.get(outcome),
                "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
            }
            if outcome == "fenced":
                message["content"] = "```json\n" + message["content"] + "\n```"
            if outcome == "broken_json":
                message["content"] = message["content"][:-1]
            if outcome == "blank":
                message["content"] = json.dumps({**RESULT, "simplified_script_text": "  "})
            if outcome == "no_summary":
                message["content"] = json.dumps({"simplified_script_text": "雨停了。"})
            if outcome == "invalid_structure":
                message["content"] = "[]"
            if outcome in ("length", "tool_calls", "cancelled"):
                response["choices"][0]["finish_reason"] = outcome
            if outcome == "tool_calls":
                message["tool_calls"] = [{"id": "x", "type": "function",
                                          "function": {"name": "unknown", "arguments": "{}"}}]
            if outcome == "refusal":
                message["refusal"] = "拒绝"
            if outcome == "missing":
                del response["usage"]
            if outcome == "failure":
                response = {"error": {"message": "synthetic rejection", "type": "invalid_request_error"}}
            if outcome in ("limited", "unavailable"):
                response = {"error": {"message": "synthetic", "type": "rate_limit_error" if outcome == "limited" else "server_error"}}
            self.send_response({"failure": 400, "limited": 429, "unavailable": 503}.get(outcome, 200))
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(response).encode())

    return Provider


def stop(process):
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
        raise


def wait_for(process, check):
    deadline = time.monotonic() + 35
    while process.poll() is None and time.monotonic() < deadline:
        try:
            if check():
                return
        except (httpx.ConnectError, httpx.ConnectTimeout):
            pass
        time.sleep(0.1)
    raise RuntimeError(f"Process exited or timed out (exit={process.poll()})")


@contextmanager
def workload(case, api_env=None, worker_env=None, *, diagnostics=None, reload_api=False, provider_handler=handler, mysql=False, candidate_requests=None, variant='', shared_drafts=False, shared_chapters=False, shared_images=False, isolated_images=False, revocable_access=False, competing_users=False, interrupt_delivery=None, initialize=None, legacy_env=None, without_otel=False):
    """Keep the API and disposable database alive across Worker launches."""
    api_module = ["uvicorn", "app.main:app"]
    # 原候选组条件只作历史对照。当前 API 只接收能收紧默认值的隔离约束。
    limits = (worker_env or {}).get("tighten")
    isolated_images = isolated_images or shared_images
    if variant or candidate_requests is not None:
        raise ValueError("旧候选组已退出，不能选择策略或固定候选额度")
    if competing_users:
        if limits or shared_drafts or shared_chapters or reload_api or isolated_images or revocable_access or (BACKEND / '.env').exists():
            raise ValueError('切换合成主体仅用于隔离受理测试')
        api_module = ['uvicorn', 'tests.agent_validation.test_submission_race:submission_api', '--factory']
    elif revocable_access:
        if mysql or limits or shared_drafts or shared_chapters or reload_api or isolated_images or (BACKEND / '.env').exists():
            raise ValueError('可撤销权限仅用于隔离 SQLite 受控任务')
        api_module = ['uvicorn', 'tests.agent_validation.test_card_expiry:revocable_api', '--factory']
    elif isolated_images:
        if limits or shared_drafts or shared_chapters or reload_api or (BACKEND / '.env').exists():
            raise ValueError('内存参考图仅供隔离受控任务使用')
        api_module = ['uvicorn', 'tests.agent_validation.image_api:image_api', '--factory']
        if shared_images:
            api_module[1] = "tests.agent_validation.image_api:shared_api"
    elif limits or shared_drafts or shared_chapters:
        if reload_api or (BACKEND / ".env").exists():
            raise ValueError("需要无 .env 的独立验证进程")
        api_module = ["tests.agent_validation.candidate_api"]
        if limits:
            api_module.extend(["--tighten", limits])
        if shared_drafts or shared_chapters:
            if not mysql or shared_drafts and shared_chapters:
                raise ValueError("共享操作只用于隔离 MySQL")
            api_module.append("--shared-drafts" if shared_drafts else "--shared-chapters")
    requests = []
    with ExitStack() as stack:
        root = Path(stack.enter_context(TemporaryDirectory())).resolve()
        database = root / "tasks.db"
        database.touch()
        env = {
            key: value
            for key, value in sqlite_worker_environment(database).items()
            if key in {"DATABASE_URL", "S3_BUCKET_NAME", "S3_ENDPOINT_URL", "S3_ORPHAN_CLEANUP_SCOPE", "PATH"}
        }
        env.update(PYTHONPATH=str(BACKEND), HOME=str(root), MCP_ENABLED="false", JELLYFISH_DEV_RUNTIME_DIR=str(root / "runtime"))
        if without_otel:
            # Hide only the optional packages in both child interpreters, preserving the transitive API.
            for name in ("sdk", "instrumentation", "exporter"):
                package = root / "opentelemetry" / name
                package.mkdir(parents=True)
                (package / "__init__.py").write_text("raise ModuleNotFoundError(__name__)")
            env["PYTHONPATH"] = os.pathsep.join((str(root), str(BACKEND)))
        if legacy_env:
            if mysql or (BACKEND / ".env").exists() or set(legacy_env) - {
                "JELLYFISH_SOURCE_AGENT", "JELLYFISH_SOURCE_LIMITS", "SOURCE_VARIANT",
            }:
                raise ValueError("旧开关对照仅允许隔离 SQLite 与指定变量")
            env.update(legacy_env)
        sqlite_root = None if mysql else root
        if mysql:
            target = isolated_mysql_url(os.environ.get(TARGET_ENV))
            if target.host != '127.0.0.1' or (BACKEND / '.env').exists():
                raise ValueError('MySQL verification requires loopback and no backend/.env')
            env.update(isolated_storage_environment(), DATABASE_URL=os.environ[TARGET_ENV])
            database = None
        if interrupt_delivery:
            if not mysql or api_module != ['uvicorn', 'app.main:app'] or interrupt_delivery not in ('before', 'after'):
                raise ValueError('交付断点需要独立 MySQL 验证进程')
            api_module = ['uvicorn', 'tests.agent_validation.test_mysql_formal:delivery_api', '--factory']
            env['INTERRUPT_DELIVERY'] = interrupt_delivery
        validate_worker_environment(env, sqlite_root=sqlite_root)
        server = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), provider_handler(requests, case)))
        Thread(target=server.serve_forever, daemon=True).start()
        stack.callback(server.shutdown)
        if initialize is not None:
            if not mysql:
                raise ValueError("正式初始化验证仅使用隔离 MySQL 空库")
            initialize(env)
        asyncio.run(seed(env["DATABASE_URL"], server.server_port, initialized=initialize is not None))
        sock = stack.enter_context(socket.socket())
        sock.bind(("127.0.0.1", 0))
        api = subprocess.Popen(
            [
                sys.executable,
                "-m",
                *api_module,
                "--fd",
                str(sock.fileno()),
                "--log-level",
                "warning",
                *(["--reload", "--reload-dir", str(root)] if reload_api else []),
            ],
            cwd=BACKEND,
            env={**env, **{k: v for k, v in (api_env or {}).items() if k.startswith("OTEL_")}},
            pass_fds=(sock.fileno(),),
            stderr=diagnostics,
        )
        stack.callback(stop, api)
        client = stack.enter_context(
            httpx.Client(base_url=f"http://127.0.0.1:{sock.getsockname()[1]}", trust_env=False)
        )
        wait_for(api, lambda: client.get("/health").is_success)

        def launch(*, interrupt=None):
            options = {k: v for k, v in (worker_env or {}).items() if k.startswith("OTEL_")}
            if shared_images or interrupt:
                isolated = {**env, **options}
                validate_worker_environment(isolated, sqlite_root=sqlite_root)
                command = ['tests.agent_validation.image_api'] if shared_images else ['tests.agent_validation.interrupt', interrupt]
                worker = subprocess.Popen([sys.executable, '-m', *command], cwd=BACKEND, env=isolated, stderr=diagnostics)
            else:
                worker = start_test_worker({**env, **options}, sqlite_root=sqlite_root, stderr=diagnostics)
            if interrupt in ('edits', 'shared-requests', 'shared-tools', 'shared-round', 'shared-retry', 'shared-split'):
                def verify_arrivals():
                    arrivals = (root / 'arrival').read_text(encoding='utf8').splitlines()
                    print('申请到达次序', arrivals)
                    assert len(arrivals) == 2 and len({row.split()[1] for row in arrivals}) == 2
                    if interrupt.startswith('shared-'):
                        assert len({row.split()[0] for row in arrivals}) == 1
                stack.callback(verify_arrivals)
            stack.callback(stop, worker)
            return worker

        launch.api_pid = api.pid
        launch.root = root
        yield client, database, requests, launch


def run_case(case, *, api_env=None, worker_env=None, headers=None, request_id=None, corrupt_context=False):
    """Submit before launching the Worker so the queue boundary is observable."""
    with workload(case, api_env, worker_env) as (client, database, requests, launch):
        path = "/api/v1/text/simplification/tasks"
        body = {"request_id": request_id or case, "script_text": TEXT}
        first = client.post(path, json=body, headers=headers).raise_for_status()
        task_id = first.json()["data"]["task_id"]
        replay = client.post(path, json=body).raise_for_status()
        conflict = client.post(path, json={**body, "script_text": "改文"})
        task = f"/api/v1/film/tasks/{task_id}"
        if corrupt_context:
            # Simulate a damaged legacy row only in this disposable SQLite fixture.
            with sqlite3.connect(database) as conn:
                conn.execute(
                    "UPDATE tasks SET input_snapshot=json_set(input_snapshot, '$._traceparent', ?) WHERE id=?",
                    ("!" * 55, task_id),
                )
            conn.close()
        worker = launch()

        def status():
            return client.get(task + "/status").raise_for_status().json()["data"]

        wait_for(worker, lambda: status()["status"] in {"failed", "succeeded"})
        result = client.get(task + "/result").raise_for_status().json()["data"]
        final = status()
        public = json.dumps([first.json(), replay.json(), conflict.json(), result, final, requests])
        if "traceparent" in public:
            raise AssertionError("Trace context leaked into task receipts or provider inputs")
        evidence = {key: result[key] for key in ("status", "result", "usage", "error", "error_code")}
        # Compare independent processes by business outcomes, excluding wall-clock durations.
        if usage := evidence["usage"]:
            for layer in (usage, usage["plan"], usage["stages"]["script_simplify"]):
                layer.pop("elapsed_ms")
        evidence.update(
            same_task=task_id == replay.json()["data"]["task_id"] == final["task_id"] == result["task_id"],
            http=[first.status_code, replay.status_code, conflict.status_code],
            task_status=final["status"],
            provider_usage=RECEIPTS.get(case),
            requests=[sha256(json.dumps(item, sort_keys=True).encode()).hexdigest() for item in requests],
        )
        print(json.dumps(evidence, ensure_ascii=False))
        return evidence


class Baseline(unittest.TestCase):
    def check_case(self, case):
        evidence = run_case(case)
        self.assertTrue(evidence["same_task"])
        self.assertEqual(evidence["http"], [201, 201, 409])
        self.assertEqual(evidence["task_status"], evidence["status"])
        self.assertEqual(evidence["requests"], [
            "783eb1f91b486aeab72bf43129aedb86743fed3330f337c9607d0528974aba05",
        ])
        usage = evidence["usage"]
        for layer in (usage["plan"], usage["stages"]["script_simplify"]):
            self.assertEqual(layer["requests"], 1)
            self.assertEqual(layer["input_tokens"], 120 if case == "success" else 0)
            self.assertEqual(layer["output_tokens"], 30 if case == "success" else 0)
            self.assertEqual(layer["unavailable"], 0 if case == "success" else 1)
        return evidence

    def test_failure(self):
        evidence = self.check_case("failure")
        self.assertEqual(evidence["status"], "failed")
        self.assertEqual(evidence["error_code"], "provider_failed")
        self.assertEqual(evidence["error"], "模型服务返回失败，请核对服务状态后重试")
        self.assertIsNone(evidence["result"])

    def test_success(self):
        evidence = self.check_case("success")
        self.assertEqual(evidence["status"], "succeeded")
        self.assertEqual(evidence["result"], RESULT)


if __name__ == "__main__":
    unittest.main()
