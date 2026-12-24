"""正式租户会话与模型设置、默认模板切换的组合验证。"""

import asyncio
from datetime import datetime, UTC
from uuid import uuid4

from sqlalchemy import select

from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import PromptTemplate
from app.schemas.studio.prompts import PromptTemplateCreate
from app.services.studio.template_defaults import create_template
from app.schemas.llm import ModelSettingsUpdate
from app.services.llm.manage import get_model_settings, update_model_settings
from tests.test_tenant_access import engine, shared


async def test_settings_are_independent_per_tenant(engine):
    async with shared(engine) as (first, second):
        key = uuid4().hex
        for access, timeout in [(first, 91), (second, 73)]:
            async with access.session() as db:
                provider_id = f"{key}-{timeout}"
                db.add(Provider(id=provider_id, provider_key="openai", name=provider_id,
                                base_url="http://127.0.0.1", api_key="local"))
                await db.flush()
                for category in ["text", "image", "video"]:
                    db.add(Model(id=f"{provider_id}-{category}", category=category,
                                 name=category, provider_id=provider_id))
                await db.flush()
                await update_model_settings(db, body=ModelSettingsUpdate(
                    api_timeout=timeout, default_text_model_id=f"{provider_id}-text",
                    default_image_model_id=f"{provider_id}-image", default_video_model_id=f"{provider_id}-video",
                    default_check_model_id=f"{provider_id}-text",
                ))
                await db.commit()
        for access, timeout in [(first, 91), (second, 73)]:
            async with access.session() as db:
                settings = await get_model_settings(db)
                assert settings.api_timeout == timeout
                assert settings.default_text_model_id == settings.default_check_model_id == f"{key}-{timeout}-text"
                assert settings.default_image_model_id == f"{key}-{timeout}-image"
                assert settings.default_video_model_id == f"{key}-{timeout}-video"
                assert (await db.scalars(select(ModelSettings))).one() is settings


async def test_default_replacement_only_affects_own_category_and_tenant(engine):
    async with shared(engine) as (first, second):
        for access, name in [(first, "original"), (second, "other"), (first, "replacement")]:
            async with access.session() as db:
                await get_model_settings(db)
                await create_template(db, PromptTemplateCreate(
                    category="actor_image", name=name, content="body", is_default=True,
                ))
                await db.commit()
        for access, name in [(first, "replacement"), (second, "other")]:
            async with access.session() as db:
                selected = select(PromptTemplate.name).where(PromptTemplate.is_default.is_(True))
                assert (await db.scalars(selected)).all() == [name]
        if engine.name == "mysql":
            # 持有第一租户设置行的排他锁，第二租户仍能完成模板切换。
            async with first.session() as locked, second.session() as other:
                await locked.scalar(select(ModelSettings).with_for_update())
                await asyncio.wait_for(create_template(other, PromptTemplateCreate(
                    category="actor_image", name="unblocked", content="body", is_default=True,
                )), timeout=3)


async def test_reseed_preserves_provider_credentials_and_protects_system_content(tmp_path, monkeypatch):
    import pytest
    from fastapi import HTTPException
    from sqlalchemy.ext.asyncio import create_async_engine

    from app.config import settings
    from app.core.identity import SingleUserIdentityProvider
    from app.core.tenant_access import TenantAccess
    from app.scripts.migrate_database import migrate_database
    from app.scripts.seed_system_data import seed_system_data
    from app.services.studio.template_defaults import apply_template_changes

    url = f"sqlite+aiosqlite:///{tmp_path}/configured.db"
    monkeypatch.setattr(settings, "database_url", url)
    await asyncio.to_thread(migrate_database)
    await seed_system_data()
    bind = create_async_engine(url)
    try:
        access = TenantAccess(await SingleUserIdentityProvider().current(), bind)
        async with access.session() as db:
            historical = datetime(2024, 1, 1, tzinfo=UTC)
            db.add(Provider(created_at=historical, updated_at=historical, id="existing", provider_key="openai", name="old", base_url="http://127.0.0.1",
                            api_key="original-key", api_secret="original-secret"))
            await db.flush()
            db.add(Model(created_at=historical, updated_at=historical, id="old-model",
                         category="text", name="text", provider_id="existing"))
            await db.flush()
            await update_model_settings(db, body=ModelSettingsUpdate(default_text_model_id="old-model"))
            await db.commit()
        await seed_system_data()
        async with access.session() as db:
            provider = await db.get(Provider, "existing")
            assert (provider.api_key, provider.api_secret) == ("original-key", "original-secret")
            assert (await get_model_settings(db)).default_text_model_id == "old-model"
            with pytest.raises(HTTPException) as denied:
                await apply_template_changes(db, "system_prop_image", {"content": "overwrite"})
            assert denied.value.status_code == 403
    finally:
        await bind.dispose()


async def test_template_replacement_waits_for_rollback(engine):
    """同租户旧选择回滚前，另一个事务不能提交新的默认模板。"""
    import pytest
    from tests.test_tenant_access import access

    if engine.name != "mysql":
        await engine.dispose()
        pytest.skip("需要 MySQL 行锁")
    owner = access(engine, uuid4().hex)
    category = "actor_image"

    def body(name):
        return PromptTemplateCreate(category=category, name=name, content="body", is_default=True)

    try:
        async with owner.session() as first, owner.session() as second:
            await create_template(first, body("原始"))
            await first.commit()
            await create_template(first, body("放弃"))
            waiting = asyncio.create_task(create_template(second, body("后到")))
            try:
                done, _ = await asyncio.wait([waiting], timeout=.15)
                assert not done
            finally:
                await first.rollback()
            await asyncio.wait_for(waiting, timeout=5)
            await second.commit()
        async with owner.session() as db:
            rows = await db.scalars(select(PromptTemplate).where(PromptTemplate.category == category))
            assert {row.name: row.is_default for row in rows} == {"原始": False, "后到": True}
    finally:
        await engine.dispose()
