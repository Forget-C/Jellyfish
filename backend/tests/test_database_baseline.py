"""Verify the new database entrypoints against a disposable empty database."""

import os
from pathlib import Path
import subprocess
import sys

import sqlalchemy as sa
from alembic.config import Config
from alembic.script import ScriptDirectory


BACKEND = Path(__file__).resolve().parents[1]


def test_initial_revision_is_a_frozen_root():
    scripts = ScriptDirectory.from_config(Config(str(BACKEND / "alembic.ini")))
    assert scripts.get_bases() == ["68e14fd0c209"]
    assert len(scripts.get_heads()) == 1
    assert scripts.get_revision("a9d237cc18e1").down_revision == "174afba8895d"
    assert [step.revision for step in scripts.iterate_revisions("54af873a1f02", "a9d237cc18e1")] == ["54af873a1f02"]


def test_v110_database_upgrades_to_final_schema(tmp_path):
    path = tmp_path / "v110.sqlite"
    env = {**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{path}"}

    def run(*args):
        result = subprocess.run(
            [sys.executable, "-m", *args], cwd=BACKEND, env=env, check=False, capture_output=True, text=True,
        )
        assert result.returncode == 0, result.stderr

    head = ScriptDirectory.from_config(Config(str(BACKEND / "alembic.ini"))).get_current_head()
    run("alembic", "upgrade", "a9d237cc18e1")
    engine = sa.create_engine(f"sqlite:///{path}")
    try:
        with engine.begin() as db:
            db.exec_driver_sql(
                "INSERT INTO tasks (id, created_at, updated_at, kind, title, status, stage, execution_mode, input_snapshot) "
                "VALUES ('existing', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 'test', 'Old task', 'queued', 'queued', 'direct', '{}')"
            )
            db.exec_driver_sql("INSERT INTO model_settings (id, api_timeout, log_level) VALUES (1, 45, 'info')")
        run("app.scripts.migrate_database", "--confirm-single-user")
        run("app.scripts.seed_system_data")
        run("app.scripts.seed_system_data")
        with engine.connect() as db:
            assert db.exec_driver_sql("SELECT tenant_id, api_timeout FROM model_settings").one() == ("default", 45)
            assert db.exec_driver_sql("SELECT version_num FROM alembic_version").scalars().all() == [head]
            assert db.exec_driver_sql(
                "SELECT title, event_cursor, public_text_field, storyboard_interaction FROM tasks WHERE id='existing'"
            ).one() == ("Old task", 0, None, None)
            assert db.exec_driver_sql("SELECT default_check_model_id, api_timeout FROM model_settings WHERE id=1").one() == (None, 45)
            schema = sa.inspect(db)
            for table, fields in {
                "generation_canvases": {"frame_selections"},
                "generation_canvas_previews": {"capability_hashes"},
                "canvas_assistant_turns": {"tool_results"},
                "canvas_assistant_sessions": {"compaction"},
                "experiment_sessions": {"compaction"},
            }.items():
                columns = {col["name"]: col for col in schema.get_columns(table)}
                assert all(columns[field]["nullable"] and isinstance(columns[field]["type"], sa.JSON) for field in fields)
            for table in ("canvas_assistant_sessions", "experiment_sessions"):
                generation = next(col for col in schema.get_columns(table) if col["name"] == "conversation_generation")
                assert not generation["nullable"] and generation["default"].strip("'") == "0"
            assert schema.get_pk_constraint("task_events")["constrained_columns"] == ["task_id", "cursor"]
            foreign_key, = schema.get_foreign_keys("task_events")
            assert (foreign_key["referred_table"], foreign_key["referred_columns"]) == ("tasks", ["id"])
            assert foreign_key["options"]["ondelete"] == "CASCADE"
    finally:
        engine.dispose()


def test_empty_database_is_migrated_and_seeded_without_replacing_user_data(tmp_path):
    path = tmp_path / "baseline.sqlite"
    env = {**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{path}"}

    def run(module, *, success=True):
        result = subprocess.run(
            [sys.executable, "-m", f"app.scripts.{module}"],
            cwd=BACKEND, env=env, check=False, capture_output=True, text=True,
        )
        assert (result.returncode == 0) == success, result.stderr
        return result.stderr

    engine = sa.create_engine(f"sqlite:///{path}")
    try:
        with engine.begin() as connection:
            connection.exec_driver_sql("CREATE TABLE manually_created (id INTEGER PRIMARY KEY)")
        assert "non-empty but has no Alembic version" in run("migrate_database", success=False)
        with engine.begin() as connection:
            assert sa.inspect(connection).get_table_names() == ["manually_created"]
            connection.exec_driver_sql("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL PRIMARY KEY)")
        assert "non-empty but has no Alembic version" in run("migrate_database", success=False)
        with engine.begin() as connection:
            assert sa.inspect(connection).get_table_names() == ["alembic_version", "manually_created"]
            connection.exec_driver_sql("DROP TABLE manually_created")
            connection.exec_driver_sql("DROP TABLE alembic_version")

        run("migrate_database")
        run("seed_system_data")
        with engine.begin() as connection:
            assert "directing_chapter_transitions" not in sa.inspect(connection).get_table_names()
            assert connection.exec_driver_sql(
                "SELECT id, api_timeout, log_level FROM model_settings"
            ).all() == [(1, 30, "info")]
            assert connection.exec_driver_sql("SELECT tenant_id FROM model_settings").scalar_one() == "default"
            assert connection.exec_driver_sql(
                "SELECT tenant_id, count(*) FROM prompt_templates GROUP BY tenant_id"
            ).all() == [("default", 4)]
            connection.exec_driver_sql("UPDATE model_settings SET api_timeout = 45 WHERE id = 1")
            connection.exec_driver_sql(
                "INSERT INTO prompt_templates "
                "(tenant_id, id, name, category, preview, content, variables, variable_defaults, created_at, updated_at, is_system, is_default, version) "
                "VALUES ('default', 'user-template', 'User template', 'actor_image', '', 'Custom content', '[]', '{}', "
                "CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 0, 0, 1)"
            )

        run("migrate_database")
        run("seed_system_data")
        with engine.begin() as connection:
            assert connection.exec_driver_sql(
                "SELECT id, api_timeout, log_level FROM model_settings"
            ).all() == [(1, 45, "info")]
            assert connection.exec_driver_sql(
                "SELECT id FROM prompt_templates WHERE is_system ORDER BY id"
            ).scalars().all() == [
                "system_actor_image", "system_character_image", "system_costume_image", "system_prop_image",
            ]
            assert connection.exec_driver_sql(
                "SELECT content FROM prompt_templates WHERE id = 'user-template'"
            ).scalar_one() == "Custom content"
    finally:
        engine.dispose()


def test_reseed_preserves_system_template_selection_and_version(tmp_path):
    path = tmp_path / "prompts.db"
    env = {**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{path}"}

    def run(module):
        subprocess.run([sys.executable, "-m", f"app.scripts.{module}"], cwd=BACKEND, env=env, check=True)

    run("migrate_database")
    run("seed_system_data")
    engine = sa.create_engine(f"sqlite:///{path}")
    try:
        with engine.begin() as db:
            db.exec_driver_sql("UPDATE prompt_templates SET is_default=0, version=3 WHERE id='system_actor_image'")
        run("seed_system_data")
        with engine.connect() as db:
            assert db.exec_driver_sql(
                "SELECT is_default, version FROM prompt_templates WHERE id='system_actor_image'"
            ).one() == (0, 3)
        with engine.begin() as db:
            db.exec_driver_sql("UPDATE prompt_templates SET is_system=0 WHERE id='system_actor_image'")
        attempt = subprocess.run(
            [sys.executable, "-m", "app.scripts.seed_system_data"], cwd=BACKEND, env=env,
            check=False, capture_output=True, text=True,
        )
        assert attempt.returncode != 0
        assert "reserved template conflict: system_actor_image" in attempt.stderr
    finally:
        engine.dispose()
