"""建议沿用目标范围与数据库比较规则，既不占名也不改名。"""
import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from app.models.studio import Actor, Project


@pytest.mark.asyncio
async def test_actor_name_suggestions(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def test_db():
        async with sessions() as session:
            yield session

    monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
    long_name = "江" * 255
    try:
        async with sessions() as db:
            db.add(Project(id="p", tenant_id="default", name="项目", style="真人都市"))
            for i, name in enumerate([long_name] + ["江" * 252 + f"（{n}）" for n in range(2, 10)]):
                db.add(Actor(id=str(i), tenant_id="default", name=name))
            db.add(Actor(id="name-suggestion", name="保留旧编号", tenant_id="default"))
            await db.commit()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            async def suggest(**params):
                return await client.get("/api/v1/studio/entities/actor/name/suggestion", params=params)

            actor = await client.get("/api/v1/studio/entities/actor/name-suggestion")
            assert actor.json()["data"]["name"] == "保留旧编号"
            for _ in range(2):
                result = await suggest(name=long_name)
                assert result.status_code == 200, result.text
                assert result.json()["data"] == {"suggestion": "江" * 251 + "（10）", "conflict_id": "0"}
            for scope in [{"project_id": "p"}, {"exclude_id": "0"}]:
                assert (await suggest(name=long_name, **scope)).json()["data"]["suggestion"] == long_name
            assert (await suggest(name=long_name, project_id="missing")).status_code == 404
            for invalid in [" ", long_name + "涛"]:
                assert (await suggest(name=invalid)).status_code == 422
    finally:
        await engine.dispose()
