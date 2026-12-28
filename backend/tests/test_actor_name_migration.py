"""旧头允许项目重名，升级必须留给用户明确解决冲突。"""
import os
from pathlib import Path
import sqlite3
import subprocess
import sys

import pytest


def test_actor_name_upgrade_preserves_conflicts_and_restores_scope(tmp_path):
    path = tmp_path / "actors.sqlite"
    old = "c05b09000001"

    def migrate(direction, target, success=True):
        result = subprocess.run(
            [sys.executable, "-m", "alembic", direction, target],
            cwd=Path(__file__).resolve().parents[1],
            env={**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{path}"},
            capture_output=True, text=True, check=False,
        )
        assert (result.returncode == 0) == success, result.stderr
        return result.stderr

    migrate("upgrade", old)
    with sqlite3.connect(path) as db:
        def add(key, project, tenant="tenant"):
            db.execute("""INSERT INTO actors
                (id, project_id, tenant_id, name, view_count, tags, "references", supplementary_info,
                 created_at, updated_at)
                VALUES (?, ?, ?, '江涛', 0, '[]', '[]', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)""",
                       (key, project, tenant))

        add("a", "project")
        add("b", "project")
        add("c", "other")
        add("d", None)
        add("e", None, "other")
        db.commit()
        rows = "SELECT * FROM actors ORDER BY id"
        before = db.execute(rows).fetchall()
        assert "同名演员" in migrate("upgrade", "head", success=False)
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (old,)
        assert db.execute(rows).fetchall() == before
        db.execute("UPDATE actors SET name='江涛（2）' WHERE id='b'")
        db.commit()
        migrate("upgrade", "head")
        for project in ("project", None):
            with pytest.raises(sqlite3.IntegrityError, match="UNIQUE"), db:
                add("conflict", project)
        migrate("downgrade", old)
        add("again", "project")
        with pytest.raises(sqlite3.IntegrityError, match="UNIQUE"):
            add("library", None)
