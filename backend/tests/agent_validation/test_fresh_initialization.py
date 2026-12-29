"""正式空库初始化、旧库升级及首项创意任务的跨进程恢复。"""
import hashlib
import os
import subprocess
import sys

from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.config import Config
from alembic.script import ScriptDirectory
import pytest
import sqlalchemy as sa

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import BACKEND, workload
from .controlled import provider
from .test_admission import execute


pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason="requires fresh isolated MySQL")


def check_models(db):
    from app.models import Base

    # 仅承认 MySQL 反射中可逐项解释的同义默认值，其他结构差异一律失败。
    equivalent = {
        ("created_at", "(now())", "now()"),
        ("updated_at", "(now())", "now()"),
        ("is_project_cover", "'0'", "false"),
        ("source_text", "(_utf8mb4'')", "('')"),
    }
    file_defaults = {("delete_storage_failed", "x270x27", "false")}
    ctx = MigrationContext.configure(db, opts={"compare_server_default": True})
    changes = compare_metadata(ctx, Base.metadata)
    print("MySQL schema differences:", len(changes))
    for change in changes:
        assert isinstance(change, list) and len(change) == 1, change
        operation, _, table, column, _, actual, expected = change[0]
        assert operation == "modify_default", change
        values = column, str(actual.arg), str(expected.arg.compile(dialect=db.dialect))
        print("default", table, values, flush=True)
        assert values in equivalent or (table == "files" and values in file_defaults), (table, values)


def initialize(env, start=None):
    target = isolated_mysql_url(env["DATABASE_URL"]).set(drivername="mysql+pymysql")
    engine = sa.create_engine(target, poolclass=sa.pool.NullPool)
    with engine.connect() as db:
        schema = sa.inspect(db)
        if schema.get_table_names() or schema.get_view_names():
            raise ValueError("正式初始化验证要求隔离空库")
    scripts = ScriptDirectory.from_config(Config(str(BACKEND / "alembic.ini")))
    head, = scripts.get_heads()
    if start:
        revision = scripts.get_revision(start)
        assert revision and revision.revision == start
        subprocess.run([sys.executable, "-m", "alembic", "upgrade", start], cwd=BACKEND, env=env, check=True)
        with engine.begin() as db:
            assert db.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one() == start
            projects = sa.Table("projects", sa.MetaData(), autoload_with=db)
            tenant = {"tenant_id": "default"} if "tenant_id" in projects.c else {}
            db.execute(projects.insert().values(id="legacy", name="旧项目", description="", style="真人都市",
                                                visual_style="现实", seed=1, unify_style=False, progress=0,
                                                stats={}, **tenant))
    for _ in range(1 if start else 2):
        for module in ("app.scripts.migrate_database", "app.scripts.seed_system_data"):
            options = ["--confirm-single-user"] if start and module.endswith("migrate_database") else []
            subprocess.run([sys.executable, "-m", module, *options], cwd=BACKEND, env=env, check=True)
        with engine.connect() as db:
            check_models(db)
            assert db.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one() == head
            assert db.exec_driver_sql("SELECT tenant_id, api_timeout, log_level FROM model_settings").all() == [
                ("default", 30, "info")
            ]
            assert db.exec_driver_sql("SELECT count(*) FROM prompt_templates").scalar_one() == 4
            assert db.exec_driver_sql(
                "SELECT id FROM prompt_templates WHERE tenant_id='default' AND is_system AND is_default ORDER BY id"
            ).scalars().all() == [
                "system_actor_image", "system_character_image", "system_costume_image", "system_prop_image",
            ]
            schema = hashlib.sha256()
            for table in sorted(sa.inspect(db).get_table_names()):
                ddl = db.exec_driver_sql(f"SHOW CREATE TABLE `{table}`").one()[1]
                # MySQL 可改变索引列举顺序。保留字段顺序和每条索引内的列顺序。
                lines = ddl.splitlines()
                indexes = sorted(line for line in lines if line.startswith(("  KEY ", "  UNIQUE KEY ")))
                schema.update("\n".join([line for line in lines if line not in indexes] + indexes).encode())
                if start and table == "projects":
                    assert db.exec_driver_sql("SELECT id, tenant_id FROM projects").all() == [("legacy", "default")]
                    continue
                if table not in {"alembic_version", "model_settings", "prompt_templates"}:
                    assert db.exec_driver_sql(f'SELECT 1 FROM `{table}` LIMIT 1').first() is None, table
            print("schema", start, head, schema.hexdigest())


@pytest.mark.skipif(bool(os.getenv("JELLYFISH_TEST_START")), reason="database reserved for upgrade")
def test_first_idea_recovers_after_fresh_initialization():
    assert not (BACKEND / ".env").exists()
    replies = iter([('{"candidate":"夜色。"}', "stop")])
    with workload(replies, provider_handler=provider, mysql=True, initialize=initialize) as (client, _, calls, launch):
        run_first_idea(client, calls, launch)


def run_first_idea(client, calls, launch):
    path = "/api/v1/text/idea/tasks"
    payload = dict(project_id="project", draft_id="draft", idea="夜航", draft="旧稿", request_id="first")
    accepted = client.post(path, json=payload).raise_for_status()
    task = accepted.json()["data"]["task_id"]
    assert launch(interrupt="editor-received").wait(timeout=45) == 81
    assert len(calls) == 1 and calls[0]["http"] == 200
    print("accepted", accepted.status_code, task)
    result = execute(client, launch(), accepted)
    assert result["task_id"] == task
    assert result["status"] == "succeeded"
    assert result["result"]["candidate"] == "夜色。"
    assert result["usage"]["stages"][result["operation_key"]]["requests"] == 1
    assert client.post(path, json=payload).raise_for_status().json()["data"]["task_id"] == task
    assert client.get(f"/api/v1/film/tasks/{task}/result").raise_for_status().json()["data"] == result
    assert len(calls) == 1


@pytest.mark.skipif(not os.getenv("JELLYFISH_TEST_START"), reason="requires explicit migration starting point")
def test_upgrade_preserves_project_and_accepts_new_idea():
    start = os.environ["JELLYFISH_TEST_START"]
    assert not (BACKEND / ".env").exists()
    replies = iter([('{"candidate":"夜色。"}', "stop")])
    with workload(replies, provider_handler=provider, mysql=True,
                  initialize=lambda env: initialize(env, start)) as (client, _, calls, launch):
        run_first_idea(client, calls, launch)
        project = client.get("/api/v1/studio/projects/legacy").raise_for_status().json()["data"]
        assert project["name"] == "旧项目"
