"""用正式迁移与真实 Worker 验证合成旧单用户记录，不向生产入口添加兼容身份。"""

from datetime import UTC, datetime
import hashlib
import json

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.identity import SingleUserIdentityProvider
from app.core.permissions import SingleUserPermissionPolicy
from app.core.tenant_access import TenantAccess
from app.main import app
from app.task_worker import TaskWorker
from tests.test_access_migration import CONFIRM, MIGRATE, legacy
from tests.test_approved_canvas_generation import generation_sessions
from tests.test_task_worker_access import drain, enqueue, loopback
from tests.test_tenant_access import shared


def copy_legacy(db, source, tables):
    """只复制旧版实际具备的列，不带入本次新增的归属及授权信息。"""
    db.execute("ATTACH DATABASE ? AS sample", (str(source),))
    with db:
        for table in tables:
            columns = ",".join(f'"{r[1]}"' for r in db.execute(f"PRAGMA main.table_info({table})"))
            db.execute(f"INSERT INTO main.{table} ({columns}) SELECT {columns} FROM sample.{table}")
    db.execute("DETACH DATABASE sample")


@pytest.mark.parametrize("checkpoint", [False, True])
async def test_legacy_queue_without_execution_progress_never_sends(legacy, tmp_path, loopback, monkeypatch, checkpoint):
    db, run = legacy
    source = tmp_path / "sample.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{source}")
    async with shared(engine), AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        principal = await SingleUserIdentityProvider().current()
        actor = TenantAccess(principal, engine, policy=SingleUserPermissionPolicy())
        path = await enqueue(client, actor, monkeypatch, loopback[0])
    copy_legacy(db, source, ["providers", "models", "model_settings", "projects", "tasks", "task_events"])
    with db:
        db.execute("""INSERT INTO tasks
            (id,kind,title,status,stage,execution_mode,input_snapshot,created_at,updated_at,result)
            SELECT 'done',kind,title,'succeeded','finished',execution_mode,input_snapshot,
                   created_at,updated_at,'{"candidate":"原结果"}' FROM tasks""")
        if checkpoint:
            db.execute("""UPDATE tasks SET status='running',stage='executing',worker_instance_id='previous',
                storyboard_interaction='{"request_state":"ready","used_seconds":6}' WHERE id!='done'""")
        db.execute("""INSERT INTO tasks
            (id,kind,title,status,stage,execution_mode,input_snapshot,created_at,updated_at,target_id,target_type)
            SELECT 'missing',kind,title,'queued','queued',execution_mode,input_snapshot,
                   created_at,updated_at,target_id,target_type FROM tasks WHERE id!='done'""")
    run(MIGRATE, CONFIRM)
    upgraded = create_async_engine(f"sqlite+aiosqlite:///{tmp_path}/legacy.sqlite")
    sessions = async_sessionmaker(upgraded, expire_on_commit=False)
    if checkpoint:
        startup = TaskWorker(sessions)
        startup.stopping.set()
        await startup.run()
    worker = TaskWorker(sessions)
    try:
        await drain(worker)
        await drain(worker)
        # 旧库没有共享执行进展，不能据旧检查点推算预算或按零消耗重新发送。
        assert not loopback[1]
        assert db.execute("SELECT status, error_code FROM tasks WHERE id='missing'").fetchone() == (
            "failed", "task_access_denied")
        assert db.execute(
            "SELECT status, error_code, error_message, execution_progress FROM tasks WHERE id=?",
            (path.split("/")[-1],),
        ).fetchone() == ("failed", "submission_failed", "invalid_execution_context", None)
        assert db.execute("SELECT result FROM tasks WHERE id='done'").fetchone() == ('{"candidate":"原结果"}',)
    finally:
        worker.text_pool.shutdown()
        await upgraded.dispose()


async def test_legacy_approval_replays_original_decision_without_reattribution(legacy, tmp_path):
    from app.services.approval import ApprovalAccess, ApprovalError, ApprovalScope, ApprovalService

    def old_digest(*fields):
        return hashlib.sha256(json.dumps(fields, separators=(",", ":")).encode()).hexdigest()

    db, run = legacy
    scope = old_digest("canvas", "canvas-id")
    subject = old_digest(scope, "canvas-generation", "card")
    decision = old_digest(subject, "approve-key")
    intent = old_digest("canvas-operator", "human", "request", "v1", "approve", ["generate"])
    with db:
        db.execute("""INSERT INTO approval_subjects VALUES
                    (?,?,'canvas','canvas-id','canvas-generation','card','request')""", (subject, scope))
        db.execute("""INSERT INTO approval_requests VALUES
            ('request',?,'v1','key','digest','canvas-assistant','ref','["generate"]','{"generate":"approved"}',NULL)""",
            (subject,))
        db.execute("""INSERT INTO approval_decisions
            (id,request_id,intent_hash,actor_id,action,source,group_ids,decided_at)
            VALUES (?,'request',?,'canvas-operator','approve','human','["generate"]','2024-01-01')""",
            (decision, intent))
    before = db.execute("SELECT * FROM approval_decisions").fetchall()
    run(MIGRATE, CONFIRM)
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path}/legacy.sqlite")
    try:
        actor = TenantAccess(await SingleUserIdentityProvider().current(), engine, policy=SingleUserPermissionPolicy())
        access = ApprovalAccess(scope=ApprovalScope(kind="canvas", id="canvas-id"), actor_id="canvas-operator",
                                permissions={"decide"})
        async with actor.session() as session, session.begin():
            service = ApprovalService(session)
            receipt = await service.decide(access, "request", version="v1", group_ids=("generate",),
                                           action="approve", idempotency_key="approve-key")
            assert (receipt.id, receipt.actor_id) == (decision, "canvas-operator")
            with pytest.raises(ApprovalError) as conflict:
                await service.decide(access, "request", version="v2", group_ids=("generate",),
                                     action="approve", idempotency_key="approve-key")
            assert conflict.value.code == "idempotency_conflict"
        assert db.execute("SELECT * FROM approval_decisions").fetchall() == before
    finally:
        await engine.dispose()


def test_old_waits_require_their_original_basis_and_exact_turn(legacy):
    db, run = legacy
    with db:
        db.execute("""INSERT INTO projects
            (id,name,description,style,visual_style,seed,unify_style,progress,stats,created_at,updated_at)
            VALUES ('p','Old','','真人都市','',1,0,0,'{}','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO chapters
            (id,project_id,"index",title,summary,raw_text,condensed_text,status,created_at,updated_at)
            VALUES ('ch','p',1,'Chapter','','text','','draft','2024-01-01','2024-01-02')""")
        model = {"model_id": "m", "model_name": "text", "provider_id": "provider", "provider_key": "openai",
                 "base_url": "http://127.0.0.1", "model_params": {}}
        waiting = {"basis": "hash", "model_execution_basis": model, "shooting_notes": [], "source_explanations": []}
        db.execute("""INSERT INTO storyboard_drafts
            (id,chapter_id,revision,stage,name,raw_text,scenes,waiting_authorizations,authorization_receipts)
            VALUES ('draft','ch',1,'configure','Plan','text','[{"id":"a"},{"id":"b"}]',?,'{"sync:x":"hash:1"}')""",
            (json.dumps({"a": waiting, "b": {"basis": "hash"}, "removed": waiting}),))
        db.execute("""INSERT INTO storyboard_drafts
            (id,chapter_id,revision,stage,name,raw_text,scenes,task_ids,canvas_id,delivery_request)
            VALUES ('d2','ch',3,'delivering','Plan','text','[{"id":"s"}]','{"s":"task"}','canvas',
                    '{"revision":3,"task_ids":["task"],"canvas_id":"canvas"}')""")
        db.execute("""INSERT INTO generation_canvases
            (id,kind,revision,document,card_types,created_at,updated_at)
            VALUES ('canvas','free',1,'{}','{}','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO canvas_assistant_sessions (canvas_id,sequence,pending_request)
            VALUES ('canvas',0,'{"command":{"request_id":"q"},"model_id":"m","approval_protocol":2,
                "execution_budget":{"used_seconds":3}}')""")
        for key in ("valid", "missing"):
            db.execute("""INSERT INTO experiment_sessions
                (id,lab_type,title,active_turn,chat_execution,created_at,updated_at)
                VALUES (?,'text','lab','turn','{"owner":"worker","steps":[]}', '2024-01-01','2024-01-02')""", (key,))
        db.execute("""INSERT INTO experiment_messages
            (id,session_id,sequence,role,content,payload,created_at,updated_at)
            VALUES ('msg','valid',1,'user','test','{"turn_id":"turn","models":{"text":"m"},"file_ids":[]}',
                '2024-01-01','2024-01-02')""")
    run(MIGRATE, CONFIRM)
    owners = dict(db.execute("SELECT id,receipt_initiators FROM storyboard_drafts"))
    assert json.loads(owners["draft"]) == {"waiting:a": "admin", "sync:x": "admin"}
    assert json.loads(owners["d2"]) == {"delivery": "admin"}
    pending = json.loads(db.execute("SELECT pending_request FROM canvas_assistant_sessions").fetchone()[0])
    assert (pending["initiator_user_id"], pending["history_ids"], pending["execution_budget"]) == (
        "admin", [], {"used_seconds": 3})
    turns = dict(db.execute("SELECT id,chat_execution FROM experiment_sessions"))
    assert json.loads(turns["valid"]) == {"owner": "worker", "steps": [], "initiator": "admin"}
    assert "initiator" not in json.loads(turns["missing"])


@pytest.mark.parametrize("state", ["approved", "unknown", "remote", "changed"])
async def test_worker_continues_original_video_approval(legacy, tmp_path, generation_sessions, state):
    import httpx
    from app.services.approval import ApprovalAccess
    from app.services.generation_canvas.approved_generation import CanvasGenerationApprovals
    from tests.support.tenant import business_sessions
    from tests.test_approved_canvas_generation import change_prompt, decide, observe_receipt, submit_video_approval

    db, run = legacy
    canvas, access, request = await submit_video_approval(generation_sessions)
    decision = await decide(generation_sessions, access, request)
    calls = []

    def remote(req):
        calls.append((req.method, req.url.path))
        if req.method == "POST":
            raise httpx.ReadTimeout("accepted, no response", request=req)
        if req.url.path.endswith("/content"):
            return httpx.Response(200, headers={"content-type": "video/mp4"}, content=b"controlled-video")
        return httpx.Response(200, json={"status": "completed"})

    async with AsyncClient(transport=httpx.MockTransport(remote)) as client:
        trusted = ApprovalAccess(scope=access.scope, actor_id="provider-reconciler",
                                 permissions={"read"}, source="service")
        if state in ("unknown", "remote"):
            first = await observe_receipt(generation_sessions, client, access, decision.id, state="unknown")
            if state == "remote":
                async with generation_sessions.begin() as session:
                    await CanvasGenerationApprovals(session).record_provider_id(trusted, decision.id, "original-video")
        elif state == "changed":
            async with generation_sessions.begin() as session:
                await change_prompt(session, canvas)
        tables = ["providers", "models", "generation_canvases", "approval_subjects", "approval_requests",
                  "approval_decisions", "canvas_generation_approvals", "tasks", "task_events"]
        tables.extend(row[0] for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'generation_canvas_%'"
        ) if row[0] != "generation_canvases")
        copy_legacy(db, tmp_path / "directing.sqlite", tables)
        before = db.execute("SELECT * FROM approval_decisions").fetchall()
        run(MIGRATE, CONFIRM)
        engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path}/legacy.sqlite")
        # 正式基线的 MySQL now() 在 SQLite 没有同名函数，保留迁移定义并提供等价数据库时间。
        @event.listens_for(engine.sync_engine, "connect")
        def clock(connection, _):
            connection.create_function("now", 0, lambda: datetime.now(UTC).replace(tzinfo=None).isoformat(" "))

        sessions = await business_sessions(engine)
        try:
            if state == "changed":
                receipt = await observe_receipt(sessions, client, access, decision.id, state="conflict")
                assert not calls and not receipt.admission
            else:
                if state == "remote":
                    admission = first.admission
                else:
                    receipt = await observe_receipt(sessions, client, access, decision.id, state="unknown")
                    admission = receipt.admission
                    if state == "unknown":
                        assert admission == first.admission
                    assert calls == [("POST", "/videos")]
                    async with sessions.begin() as session:
                        await CanvasGenerationApprovals(session).record_provider_id(trusted, decision.id, "original-video")
                done = await observe_receipt(sessions, client, access, decision.id, state="succeeded")
                assert done.admission == admission
                assert calls == [("POST", "/videos"), ("GET", "/videos/original-video"),
                                 ("GET", "/videos/original-video/content")]
            assert db.execute("SELECT * FROM approval_decisions").fetchall() == before
        finally:
            await engine.dispose()


async def test_legacy_waiting_and_inflight_budget_are_not_reissued(legacy, tmp_path):
    """收到待答或待追加的任务不自动决定；在途占用不能变成新的可用额度。"""
    db, run = legacy
    with db:
        db.execute("""INSERT INTO projects
            (id,name,description,style,visual_style,seed,unify_style,progress,stats,created_at,updated_at)
            VALUES ('p','Old','','真人都市','',1,0,0,'{}','2024-01-01','2024-01-02')""")
        for index, key in enumerate(("answer", "extend", "inflight"), 1):
            db.execute("""INSERT INTO chapters
                (id,project_id,"index",title,summary,raw_text,condensed_text,status,created_at,updated_at)
                VALUES (?,'p',?,'Chapter','','text','','draft','2024-01-01','2024-01-02')""", (key, index))
            pending = {"id": key, "question": "继续？"}
            if key == "extend":
                pending["resource"] = "requests"
            interaction = {"source_pending": pending, "used_seconds": 11}
            if key == "inflight":
                interaction = {"request_state": "pending", "dispatch_budget": {"reserved": {"requests": 1}}}
            db.execute("""INSERT INTO tasks
                (id,kind,title,status,stage,execution_mode,input_snapshot,created_at,updated_at,target_id,
                 target_type,project_id,storyboard_interaction)
                VALUES (?,'chapter_analysis','旧任务','running',?,'direct','{}','2024-01-03','2024-01-04',?,
                        'chapter_analysis','p',?)""",
                (key, "executing" if key == "inflight" else "awaiting_source_answer", key, json.dumps(interaction)))
        db.execute("""INSERT INTO tasks
            (id,kind,title,status,stage,execution_mode,input_snapshot,created_at,updated_at,target_id,target_type,project_id)
            VALUES ('wait','directing_object_extract','等待前置','queued','waiting_chapter_clues','direct',
                    '{"clue_task":"clue"}','2024-01-03','2024-01-04','draft','storyboard_objects','p')""")
    run(MIGRATE, CONFIRM)
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path}/legacy.sqlite")
    worker = TaskWorker(async_sessionmaker(engine, expire_on_commit=False))
    try:
        await drain(worker)
        await drain(worker)
        worker.stopping.set()
        await worker.run()
        assert db.execute("SELECT id,stage FROM tasks WHERE status='running' ORDER BY id").fetchall() == [
            ("answer", "awaiting_source_answer"), ("extend", "awaiting_source_answer")]
        assert db.execute("SELECT stage FROM tasks WHERE id='wait'").fetchone() == ("waiting_chapter_clues",)
        error, result = db.execute("SELECT error_code,result FROM tasks WHERE id='inflight'").fetchone()
        assert error == "chapter_request_unknown"
        assert json.loads(result)["budget"]["reserved"] == {"requests": 1}
    finally:
        await engine.dispose()
