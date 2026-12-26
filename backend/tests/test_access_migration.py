"""Exercise the public upgrade path only on synthetic single-user databases."""

import os
from pathlib import Path
import sqlite3
import subprocess
import sys

import pytest


@pytest.fixture
def legacy(tmp_path):
    path = tmp_path / "legacy.sqlite"

    def run(*args, success=True):
        result = subprocess.run(
            [sys.executable, "-m", *args], cwd=Path(__file__).resolve().parents[1],
            env={**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{path}"},
            capture_output=True, text=True, check=False,
        )
        assert (result.returncode == 0) == success, result.stderr
        return result.stderr

    run("alembic", "upgrade", "ea8a7c8ad015")
    db = sqlite3.connect(path)
    try:
        yield db, run
    finally:
        db.close()


MIGRATE = "app.scripts.migrate_database"
CONFIRM = "--confirm-single-user"


def test_upgrade_requires_known_origin_and_preserves_original_records(legacy):
    db, run = legacy
    with db:
        db.execute("""INSERT INTO tasks
            (id,kind,title,status,stage,execution_mode,input_snapshot,created_at,updated_at,provider_task_id)
            VALUES ('old','unknown','Old','running','waiting','remote','{"budget":1}',
                    '2023-01-01','2024-01-01','external')""")
        db.execute("INSERT INTO approval_subjects VALUES ('s','key','kind','scope','type','object','r')")
        db.execute("""INSERT INTO approval_requests VALUES
            ('r','s','v','key','digest','canvas-operator','ref','[]','{}',NULL)""")
    assert CONFIRM in run(MIGRATE, success=False)
    cursor = db.execute("SELECT * FROM tasks")
    original_columns = ", ".join(column[0] for column in cursor.description)
    task = cursor.fetchone()
    approval = db.execute("SELECT * FROM approval_requests").fetchone()
    warnings = run(MIGRATE, CONFIRM)
    assert "old" in warnings
    assert "approval_subjects" in warnings
    run(MIGRATE)
    assert db.execute(f"SELECT {original_columns} FROM tasks").fetchone() == task
    assert db.execute("SELECT tenant_id, initiator_user_id, is_legacy, operation_source, target_removed "
                      "FROM tasks").fetchone() == ("default", "admin", 1, None, 0)
    assert db.execute("SELECT execution_progress IS NULL FROM tasks").fetchone() == (1,)
    assert db.execute("SELECT * FROM approval_requests").fetchone() == (*approval, "admin")
    assert db.execute("SELECT tenant_id FROM approval_subjects").fetchone() == ("default",)
    with pytest.raises(sqlite3.IntegrityError, match="tenant_id"), db:
        db.execute("INSERT INTO model_settings (id,api_timeout,log_level) VALUES (1,30,'info')")
    run(MIGRATE)
    assert db.execute("SELECT tenant_id FROM model_settings").fetchone() is None


@pytest.mark.parametrize(("statement", "diagnostic"), [
    ("INSERT INTO task_events(task_id,cursor,type,payload) VALUES ('missing',1,'event','{}')", "task_events"),
    ("INSERT INTO approval_subjects VALUES ('s','key','kind','scope','type','object','wrong')", "approval_subjects"),
    ("INSERT INTO model_settings (id,api_timeout,log_level) VALUES (1,30,'info'),(2,60,'info')", "model_settings"),
    ("ALTER TABLE files ADD COLUMN tenant_id VARCHAR(64)", "files.tenant_id"),
    ("UPDATE alembic_version SET version_num='not_supported'", "not_supported"),
])
def test_unsafe_upgrade_stops_before_ownership_ddl(legacy, statement, diagnostic):
    db, run = legacy
    with db:
        db.execute(statement)
    assert diagnostic in run(MIGRATE, CONFIRM, success=False)
    assert "tenant_id" not in {row[1] for row in db.execute("PRAGMA table_info(projects)")}


def test_workbench_receipts_keep_original_content(legacy):
    db, run = legacy
    with db:
        db.execute("""INSERT INTO projects
            (id,name,description,style,visual_style,seed,unify_style,progress,stats,created_at,updated_at)
            VALUES ('p','Old','','真人都市','',1,0,0,'{}','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO chapters
            (id,project_id,"index",title,summary,raw_text,condensed_text,status,created_at,updated_at)
            VALUES ('ch','p',1,'Chapter','','text','','draft','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO directing_division_commits
            (chapter_id,request_id,request_hash,response,created_at,updated_at)
            VALUES ('ch','saved','hash','{"scenes":[]}', '2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO directing_chapter_shooting_explanations
            (chapter_id,source_version,raw_text,version,preparation,last_request_id,last_request_hash,created_at,updated_at)
            VALUES ('ch','v1','text',1,'{}','saved','notes','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO storyboard_drafts
            (id,chapter_id,revision,stage,name,raw_text,scenes,authorization_receipts,adoption_receipt)
            VALUES ('draft','ch',1,'division','Plan','text','[]','{"sync:x":"hash:1"}','digest')""")
    tables = ["directing_division_commits", "directing_chapter_shooting_explanations"]
    before = [db.execute(f"SELECT * FROM {name}").fetchone() for name in tables]
    run(MIGRATE, CONFIRM)
    assert db.execute("""SELECT authorization_receipts,adoption_receipt,
                       json_extract(receipt_initiators, '$."sync:x"'),json_extract(receipt_initiators,'$.adoption')
                       FROM storyboard_drafts""").fetchone() == ('{"sync:x":"hash:1"}', "digest", "admin", "admin")
    for name, old in zip(tables, before):
        assert db.execute(f"SELECT * FROM {name}").fetchone() == (*old, "admin")


def test_canvas_receipt_keeps_saved_document_and_request(legacy):
    db, run = legacy
    with db:
        db.execute("""INSERT INTO generation_canvases
            (id,kind,revision,document,card_types,created_at,updated_at)
            VALUES ('canvas','free',1,'{}','{}','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO generation_canvas_save_receipts
            (canvas_id,request_id,request_hash,response)
            VALUES ('canvas','save','digest','{"revision":1}')""")
    run(MIGRATE, CONFIRM)
    assert db.execute("SELECT * FROM generation_canvas_save_receipts").fetchone() == (
        "canvas", "save", "digest", '{"revision":1}', "admin")


def test_final_upgrade_rejects_incomplete_ownership_before_changing_tables(legacy):
    db, run = legacy
    run("alembic", "upgrade", "66b703b1c9f4")
    with db:
        db.execute("INSERT INTO model_settings (id, api_timeout, log_level) VALUES (1, 45, 'info')")
    assert "model_settings.tenant_id: missing ownership" in run(MIGRATE, success=False)
    assert db.execute("SELECT version_num FROM alembic_version").fetchone() == ("66b703b1c9f4",)
    assert not next(row[3] for row in db.execute("PRAGMA table_info(projects)") if row[1] == "tenant_id")
    with db:
        db.execute("UPDATE model_settings SET tenant_id='test' WHERE id=1")
    run(MIGRATE)
    assert db.execute("SELECT tenant_id FROM model_settings").fetchone() == ("test",)
    with pytest.raises(sqlite3.IntegrityError, match="tasks.initiator_user_id"), db:
        db.execute("""INSERT INTO tasks
            (tenant_id,id,kind,title,status,stage,execution_mode,input_snapshot,created_at,updated_at)
            VALUES ('test','orphan','unknown','New','queued','queued','direct','{}',
                    '2026-01-01','2026-01-01')""")


def test_upgrade_preserves_saved_chapter_request_and_history(legacy):
    """A replacement receipt key must preserve historical IDs and the response exactly."""
    db, run = legacy
    with db:
        db.execute("""INSERT INTO projects
            (id,name,description,style,visual_style,seed,unify_style,progress,stats,created_at,updated_at)
            VALUES ('p','Old','','真人都市','',1,0,0,'{}','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO chapters
            (id,project_id,"index",title,summary,raw_text,condensed_text,status,created_at,updated_at)
            VALUES ('ch','p',1,'Chapter','渡口旧事','text','浓缩','draft','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO chapter_history (id,chapter_id,content,created_at,updated_at)
            VALUES (8,'ch','{"author":"writer","text":"text"}','2024-01-01','2024-01-02')""")
        db.execute("""INSERT INTO chapter_save_receipts
            (request_id,chapter_id,fingerprint,result,created_at,updated_at)
            VALUES ('save','ch','digest','{"history":8}','2024-01-01','2024-01-02')""")
    history = db.execute("SELECT * FROM chapter_history").fetchall()
    receipt = db.execute("SELECT * FROM chapter_save_receipts").fetchone()
    run(MIGRATE, CONFIRM)
    assert db.execute("SELECT summary,raw_text,condensed_text,understanding FROM chapters").fetchall() == [
        ("渡口旧事", "text", "浓缩", None)
    ]
    assert db.execute("SELECT count(*) FROM tasks").fetchone() == (0,)
    assert db.execute("SELECT * FROM chapter_history").fetchall() == history
    assert db.execute("""SELECT request_id,chapter_id,fingerprint,result,created_at,updated_at,
                         tenant_id,initiator_user_id FROM chapter_save_receipts""").fetchall() == [
        (*receipt, "default", "admin")
    ]
