"""M-07 仅对显式空白的本机隔离 MySQL 执行一次。"""

import asyncio
import subprocess
import sys

from sqlalchemy import inspect, text
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.tenant_access import TenantAccess
from app.models.studio import Project
from app.models.task import Task
from app.services.task_queries import TaskQueries
from tests.isolated_mysql import BACKEND, isolated_mysql_url, test_environment
from tests.support.tenant import business_sessions


async def verify(url, step):
    engine = create_async_engine(url)
    try:
        async with engine.begin() as db:
            if step == "empty":
                if await db.run_sync(lambda conn: inspect(conn).get_table_names()):
                    raise ValueError("必须使用空库")
                return
            fields = await db.run_sync(lambda conn: {f['name']: f for f in inspect(conn).get_columns('tasks')})
            if step == "rollback":
                assert "execution_progress" not in fields
                return
            assert "execution_progress" in fields and fields["execution_progress"]["nullable"]
            if step == "seed":
                await db.execute(text(
                    "INSERT INTO tasks (id,created_at,updated_at,tenant_id,initiator_user_id,operation_source,"
                    "kind,title,status,stage,execution_mode,input_snapshot) VALUES "
                    "('old',NOW(),NOW(),'default','admin','user','text_chat','旧稿','queued','queued','direct','{}')"
                ))
        sessions = await business_sessions(engine)
        async with sessions.begin() as db:
            if step == "seed":
                db.add(Project(id="project", name="隔离项目", style="真人都市"))
                await db.flush()
            assert (await db.get(Project, "project")).name == "隔离项目"
            assert (await TaskQueries(db).status("old")).status == "queued"
            assert (await db.get(Task, "old")).execution_progress is None
            owner = db.access.principal
            other = owner.model_copy(update={"membership": owner.membership.model_copy(update={"tenant_id": "other"})})
        async with TenantAccess(other, engine).session() as db:
            assert await db.get(Project, "project") is None
            assert await db.get(Task, "old") is None
    finally:
        await engine.dispose()


def main():
    env = test_environment()
    url = isolated_mysql_url(env["DATABASE_URL"])
    if url.host != "127.0.0.1":
        raise ValueError("仅限本地隔离库")
    asyncio.run(verify(url, "empty"))
    for step, command in (
        ("seed", ["app.scripts.migrate_database"]),
        ("rollback", ["alembic", "downgrade", "c05a04070001"]),
        ("restore", ["app.scripts.migrate_database"]),
    ):
        subprocess.run([sys.executable, "-m", *command], cwd=BACKEND, env=env, check=True)
        asyncio.run(verify(url, step))
        print(step, "OK")


if __name__ == "__main__":
    main()
