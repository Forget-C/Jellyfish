from __future__ import annotations

from fastapi import HTTPException
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.db import Base
from app.core.contracts.model_capabilities import ModelCapabilityProfile, VideoModeDeclaration
from app.core.contracts.model_catalog import ProviderModelCandidate
from app.models.llm import LogLevel, Model, ModelCategoryKey, ModelSettings, Provider
from app.schemas.llm import ModelCreate, ModelSettingsUpdate, ModelUpdate, ProviderCreate
from app.services.llm.manage import (
    create_model,
    create_provider,
    get_image_generation_options,
    get_or_create_settings,
    list_models_paginated,
    import_provider_models,
    update_model,
    update_model_settings,
)


async def _build_session() -> tuple[AsyncSession, object]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    session_local = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    return session_local(), engine


@pytest.mark.asyncio
async def test_create_model_persists_without_config_revision() -> None:
    db, engine = await _build_session()
    async with db:
        await create_provider(
            db,
            body=ProviderCreate(
                id="p1",
                provider_key='openai',
                name="OpenAI",
                base_url="https://api.openai.com/v1",
                api_key="k",
            ),
        )
        created = await create_model(
            db,
            body=ModelCreate(
                id="m1",
                name="gpt-4o-mini",
                category=ModelCategoryKey.text,
                provider_id="p1",
            ),
        )
        assert created.id == "m1"
        assert "model_config_revisions" not in Base.metadata.tables
    await engine.dispose()


@pytest.mark.asyncio
async def test_update_model_allows_regular_field_updates() -> None:
    db, engine = await _build_session()
    async with db:
        provider = Provider(id="p1", provider_key='openai', name="OpenAI", base_url="https://api.openai.com/v1", api_key="k")
        db.add(provider)
        db.add(
            Model(
                id="m_text",
                name="gpt-4o-mini",
                category=ModelCategoryKey.text,
                provider_id="p1",
            )
        )
        await db.commit()

        updated = await update_model(
            db,
            model_id="m_text",
            body=ModelUpdate(description="updated"),
        )
        assert updated.description == "updated"
        assert "current_revision_id" not in Model.__table__.c
    await engine.dispose()


@pytest.mark.asyncio
async def test_get_or_create_settings_behaves_like_singleton() -> None:
    db, engine = await _build_session()
    async with db:
        first = await get_or_create_settings(db)
        second = await get_or_create_settings(db)

        rows = (await db.execute(select(ModelSettings))).scalars().all()

        assert first.id == 1
        assert second.id == 1
        assert len(rows) == 1
    await engine.dispose()


@pytest.mark.asyncio
async def test_update_model_settings_persists_latest_values() -> None:
    db, engine = await _build_session()
    async with db:
        updated = await update_model_settings(
            db,
            body=ModelSettingsUpdate(api_timeout=45, log_level=LogLevel.debug),
        )

        stored = await db.get(ModelSettings, 1)
        assert updated.id == 1
        assert updated.api_timeout == 45
        assert updated.log_level == LogLevel.debug
        assert stored is not None and stored.api_timeout == 45
    await engine.dispose()


@pytest.mark.asyncio
async def test_update_model_settings_preserves_other_modality_defaults() -> None:
    """分别设置三种模态时，部分更新不得清空先前已保存的默认模型。"""
    db, engine = await _build_session()
    async with db:
        await update_model_settings(
            db,
            body=ModelSettingsUpdate(default_text_model_id="m-text"),
        )
        await update_model_settings(
            db,
            body=ModelSettingsUpdate(default_image_model_id="m-image"),
        )
        updated = await update_model_settings(
            db,
            body=ModelSettingsUpdate(default_video_model_id="m-video"),
        )

        assert updated.default_text_model_id == "m-text"
        assert updated.default_image_model_id == "m-image"
        assert updated.default_video_model_id == "m-video"
    await engine.dispose()


@pytest.mark.asyncio
async def test_list_models_paginated_returns_filtered_items() -> None:
    db, engine = await _build_session()
    async with db:
        provider = Provider(id="p1", provider_key='openai', name="OpenAI", base_url="https://api.openai.com/v1", api_key="k")
        db.add(provider)
        db.add_all(
            [
                Model(id="m1", name="gpt-4o-mini", category=ModelCategoryKey.text, provider_id="p1"),
                Model(id="m2", name="seedream", category=ModelCategoryKey.image, provider_id="p1"),
            ]
        )
        await db.commit()

        resp = await list_models_paginated(
            db,
            provider_id="p1",
            category=ModelCategoryKey.image,
            q="seed",
            order="created_at",
            is_desc=False,
            page=1,
            page_size=10,
            allow_fields={"created_at", "name"},
        )

        assert resp.data is not None
        assert resp.data.pagination.total == 1
        assert [item.id for item in resp.data.items] == ["m2"]
    await engine.dispose()


@pytest.mark.asyncio
async def test_create_model_rejects_unsupported_category_for_provider() -> None:
    db, engine = await _build_session()
    async with db:
        await create_provider(
            db,
            body=ProviderCreate(
                id="p-bailian",
                provider_key='aliyun_bailian',
                name="阿里百炼",
                base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
                api_key="k",
            ),
        )

        with pytest.raises(HTTPException) as exc_info:
            await create_model(
                db,
                body=ModelCreate(
                    id="m-video-invalid",
                    name="qwen-vl-video",
                    category=ModelCategoryKey.video,
                    provider_id="p-bailian",
                ),
            )
        assert exc_info.value.status_code == 400
        assert "does not support category=video" in str(exc_info.value.detail)
    await engine.dispose()


@pytest.mark.asyncio
async def test_create_model_allows_atlascloud_text_provider() -> None:
    db, engine = await _build_session()
    async with db:
        await create_provider(
            db,
            body=ProviderCreate(
                id="p-atlascloud",
                name="Atlas Cloud",
                base_url="https://api.atlascloud.ai/v1",
                api_key="k",
            ),
        )

        created = await create_model(
            db,
            body=ModelCreate(
                id="m-atlascloud-text",
                name="deepseek-ai/deepseek-v4-pro",
                category=ModelCategoryKey.text,
                provider_id="p-atlascloud",
            ),
        )

        assert created.id == "m-atlascloud-text"
        assert created.provider_id == "p-atlascloud"
    await engine.dispose()


@pytest.mark.asyncio
async def test_update_model_rejects_switch_to_unsupported_provider_category_combo() -> None:
    db, engine = await _build_session()
    async with db:
        await create_provider(
            db,
            body=ProviderCreate(
                id="p-openai",
                provider_key='openai',
                name="OpenAI",
                base_url="https://api.openai.com/v1",
                api_key="k",
            ),
        )
        await create_provider(
            db,
            body=ProviderCreate(
                id="p-bailian",
                provider_key='aliyun_bailian',
                name="阿里百炼",
                base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
                api_key="k",
            ),
        )
        await create_model(
            db,
            body=ModelCreate(
                id="m-video-ok",
                name="sora",
                category=ModelCategoryKey.video,
                provider_id="p-openai",
            ),
        )

        with pytest.raises(HTTPException) as exc_info:
            await update_model(
                db,
                model_id="m-video-ok",
                body=ModelUpdate(provider_id="p-bailian"),
            )
        assert exc_info.value.status_code == 400
        assert "does not support category=video" in str(exc_info.value.detail)
    await engine.dispose()


@pytest.mark.asyncio
async def test_get_image_generation_options_uses_default_image_model_capability() -> None:
    db, engine = await _build_session()
    async with db:
        await create_provider(
            db,
            body=ProviderCreate(
                id="p-volc",
                provider_key='volcengine',
                name="火山引擎",
                base_url="https://ark.cn-beijing.volces.com/api/v3",
                api_key="k",
            ),
        )
        await create_model(
            db,
            body=ModelCreate(
                id="m-image-default",
                name="seedream-4.0",
                category=ModelCategoryKey.image,
                provider_id="p-volc",
            ),
        )
        await update_model_settings(
            db,
            body=ModelSettingsUpdate(default_image_model_id="m-image-default"),
        )

        options = await get_image_generation_options(db)

        assert options.provider == "volcengine"
        assert options.model_id == "m-image-default"
        assert options.default_resolution_profile == "standard"
        assert options.ratio_size_profiles["9:16"]["standard"] == "1600x2848"
        assert options.ratio_size_profiles["21:9"]["high"] == "4704x2016"
    await engine.dispose()


@pytest.mark.asyncio
async def test_import_provider_models_creates_and_skips_duplicates() -> None:
    """从供应商目录导入时，同一 Provider、名称、类别的重复模型应被跳过。"""
    db, engine = await _build_session()
    async with db:
        await create_provider(
            db,
            body=ProviderCreate(
                id="p-vidu",
                provider_key='vidu',
                name="Vidu",
                base_url="https://api.vidu.cn",
                api_key="k",
            ),
        )
        db.add(Model(id="existing", name="viduq2", category=ModelCategoryKey.video, provider_id="p-vidu"))
        await db.commit()

        result = await import_provider_models(
            db,
            provider_id="p-vidu",
            candidates=[
                ProviderModelCandidate(name="viduq2", category=ModelCategoryKey.video),
                ProviderModelCandidate(name="viduq2", category=ModelCategoryKey.image),
                ProviderModelCandidate(
                    name="viduq2-pro", category=ModelCategoryKey.video,
                    capability_profile=ModelCapabilityProfile(video_modes={
                        "subject_reference": VideoModeDeclaration(ratios=["9:16"]),
                    }),
                ),
            ],
        )

        assert [item.name for item in result.created] == ["viduq2", "viduq2-pro"]
        assert result.created[0].category == ModelCategoryKey.image
        subject = result.created[1].effective_video_modes["subject_reference"]
        assert subject.ratios == ["9:16"]
        assert subject.duration_by_resolution["720p"].max_seconds == 10
        assert [(item.name, item.category) for item in result.skipped] == [
            ("viduq2", ModelCategoryKey.video)
        ]
    await engine.dispose()


@pytest.mark.asyncio
async def test_renamed_configs_use_their_own_models_endpoints_and_credentials(monkeypatch):
    import httpx
    from app.schemas.llm import ProviderUpdate
    from app.services.llm.manage import get_provider_model_catalog, update_provider
    from app.services.llm.provider_resolver import resolve_provider_config_by_model

    requests = []
    client_factory = httpx.AsyncClient

    def serve(request):
        requests.append((str(request.url), request.headers['authorization']))
        return httpx.Response(200, json={'data': [{'id': 'test-model'}]})

    monkeypatch.setattr(httpx, 'AsyncClient', lambda **kw: client_factory(transport=httpx.MockTransport(serve), **kw))
    db, engine = await _build_session()
    try:
        async with db:
            for config in ('live', 'lab'):
                await create_provider(db, body=ProviderCreate(
                    id=config, provider_key='openai', name=config, base_url=f'https://{config}.test/v1',
                    api_key=f'key-{config}',
                ))
                await create_model(db, body=ModelCreate(
                    id=f'm-{config}', name='test-model', category=ModelCategoryKey.text, provider_id=config,
                ))
            await update_provider(db, provider_id='live', body=ProviderUpdate(name='主账号'))
            for config in ('live', 'lab'):
                catalog = await get_provider_model_catalog(db, provider_id=config)
                assert catalog.models[0].name == 'test-model'
                model = await db.get(Model, f'm-{config}')
                resolved = await resolve_provider_config_by_model(db, model=model)
                assert (resolved.provider_key, resolved.base_url, resolved.api_key) == (
                    'openai', f'https://{config}.test/v1', f'key-{config}',
                )
            assert requests == [('https://live.test/v1/models', 'Bearer key-live'),
                                ('https://lab.test/v1/models', 'Bearer key-lab')]
    finally:
        await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize(("name", "ordinary", "named"), [
    ("viduq3", True, True), ("viduq3-drama", True, True), ("viduq3-turbo", True, True),
    ("viduq3-mix", True, False), ("viduq3-ad", True, False), ("viduq3-pro", False, False),
])
async def test_vidu_q3_model_creation_reference_modes(name, ordinary, named):
    db, engine = await _build_session()
    async with db:
        await create_provider(db, body=ProviderCreate(id="vidu", provider_key="vidu", name="Vidu",
                              base_url="https://api.vidu.cn", api_key="test"))
        model = await create_model(db, body=ModelCreate(id="video", provider_id="vidu", name=name,
                                                       category=ModelCategoryKey.video))
        modes = model.capability_profile["video_modes"]
        assert modes["subject_reference"]["supported"] is named
        assert modes["reference_images"]["supported"] is ordinary
        if ordinary:
            assert modes["reference_images"]["max_references"] == 7
        if named:
            assert modes["subject_reference"]["reference_kinds"] == ["image"]
    await engine.dispose()
