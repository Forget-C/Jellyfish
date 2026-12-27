"""正式空库迁移、重复初始化及首项创意任务的跨进程恢复。"""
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
    ctx = MigrationContext.configure(db, opts={"compare_server_default": True})
    changes = compare_metadata(ctx, Base.metadata)
    print("MySQL schema differences:", len(changes))
    for change in changes:
        assert isinstance(change, list) and len(change) == 1, change
        operation, _, table, column, _, actual, expected = change[0]
        assert operation == "modify_default", change
        values = column, str(actual.arg), str(expected.arg.compile(dialect=db.dialect))
        assert values in equivalent, (table, values)


def initialize(env):
    target = isolated_mysql_url(env["DATABASE_URL"]).set(drivername="mysql+pymysql")
    engine = sa.create_engine(target, poolclass=sa.pool.NullPool)
    with engine.connect() as db:
        schema = sa.inspect(db)
        if schema.get_table_names() or schema.get_view_names():
            raise ValueError("正式初始化验证要求隔离空库")
    head, = ScriptDirectory.from_config(Config(str(BACKEND / "alembic.ini"))).get_heads()
    for _ in range(2):
        for module in ("app.scripts.migrate_database", "app.scripts.seed_system_data"):
            subprocess.run([sys.executable, "-m", module], cwd=BACKEND, env=env, check=True)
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
            for table in sa.inspect(db).get_table_names():
                if table not in {"alembic_version", "model_settings", "prompt_templates"}:
                    assert db.exec_driver_sql(f'SELECT 1 FROM `{table}` LIMIT 1').first() is None, table


def test_first_idea_recovers_after_fresh_initialization():
    assert not (BACKEND / ".env").exists()
    replies = iter([('{"candidate":"夜色。"}', "stop")])
    with workload(replies, provider_handler=provider, mysql=True, initialize=initialize) as (client, _, calls, launch):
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
