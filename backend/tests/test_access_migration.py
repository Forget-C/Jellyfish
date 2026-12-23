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
    task = db.execute("SELECT * FROM tasks").fetchone()
    approval = db.execute("SELECT * FROM approval_requests").fetchone()
    warnings = run(MIGRATE, CONFIRM)
    assert "old" in warnings
    assert "approval_subjects" in warnings
    run(MIGRATE)
    assert db.execute("SELECT * FROM tasks").fetchone() == (*task, "default", "admin", 1)
    assert db.execute("SELECT * FROM approval_requests").fetchone() == (*approval, "admin")
    assert db.execute("SELECT tenant_id FROM approval_subjects").fetchone() == ("default",)
    with db:
        db.execute("INSERT INTO model_settings (id,api_timeout,log_level) VALUES (1,30,'info')")
    run(MIGRATE)
    assert db.execute("SELECT tenant_id FROM model_settings").fetchone() == (None,)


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
