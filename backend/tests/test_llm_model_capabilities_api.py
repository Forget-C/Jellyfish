"""Model management exposes capability declarations separately from adapter support."""

from httpx import ASGITransport, AsyncClient
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.db import Base
from app.dependencies import get_db
from tests.support.llm_api_app import build_llm_only_app


@pytest.mark.asyncio
async def test_model_capabilities_follow_each_provider_config(tmp_path) -> None:
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'capabilities.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def db_session():
        async with sessions.begin() as session:
            yield session

    app = build_llm_only_app()
    app.dependency_overrides[get_db] = db_session
    path = "/api/v1/llm"
    supported = {"declaration": "supported", "source": "供应商说明"}
    model = {
        "name": "qwen3-vl-flash",
        "category": "text",
        "params": {"temperature": 0.3},
    }

    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            from app.bootstrap import bootstrap_all_registries
            bootstrap_all_registries()
            for provider_id in ("a", "b"):
                provider = await http.post(path + "/providers", json={
                    "id": provider_id, "name": provider_id, "provider_key": "aliyun_bailian",
                    "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
                })
                assert provider.status_code == 201, provider.text
                request = dict(model, id=provider_id, provider_id=provider_id)
                if provider_id == "a":
                    request["capability_profile"] = {
                        "image_inputs": supported, "video_inputs": supported, "max_input_tokens": 16384,
                        "max_prompt_chars": 500,
                    }
                response = await http.post(path + "/models", json=request)
                assert response.status_code == 201, response.text

            response = await http.get(path + "/models/a")
            configured = response.json()["data"]
            assert configured["capability_profile"]["video_inputs"] is True
            assert configured["capability_profile"]["max_input_tokens"] == 16384
            assert configured["capability_profile"]["max_prompt_chars"] == 500
            for invalid in (0, -1, True, "20"):
                rejected = await http.patch(path + "/models/a", json={"capability_profile": {"max_prompt_chars": invalid}})
                assert rejected.status_code == 422
            assert configured["params"] == {"temperature": 0.3}
            assert configured["storyboard_inspection_capabilities"]["image_inputs"]
            assert not configured["storyboard_inspection_capabilities"]["video_inputs"]
            assert not configured["effective_capabilities"]["video_inputs"]

            updated = await http.patch(path + "/models/a", json={"capability_profile": {
                **configured["capability_profile"],
                "tool_calling": supported,
                "tool_results": supported,
                "parallel_tool_calls": supported,
                "streaming_tool_arguments": supported,
                "native_streaming": supported,
                "image_outputs": supported,
                "max_output_tokens": 1024,
            }})
            assert updated.status_code == 200, updated.text
            effective = updated.json()["data"]["effective_capabilities"]
            assert effective["tool_calling"]
            assert effective["tool_results"]
            assert effective["parallel_tool_calls"]
            assert effective["streaming_tool_arguments"]
            assert effective["native_streaming"]
            assert not effective["image_outputs"]
            assert effective["max_output_tokens"] == 1024
            assert effective["non_streaming"]
            assert (await http.patch(path + "/providers/a", json={
                "base_url": "https://replacement.test/v1",
            })).status_code == 200
            listed = (await http.get(path + "/models")).json()["data"]["items"]
            by_id = {item["id"]: item for item in listed}
            assert by_id["a"]["capability_profile"] == updated.json()["data"]["capability_profile"]
            assert by_id["b"]["capability_profile"]["tool_calling"] is True
            assert by_id["b"]["effective_capabilities"]["tool_results"]
            assert by_id["b"]["effective_capabilities"]["native_streaming"]
            assert by_id["b"]["effective_capabilities"]["max_output_tokens"] is None

            assert (await http.patch(path + "/providers/a", json={"status": "disabled"})).status_code == 200
            disabled = (await http.get(path + "/models/a")).json()["data"]
            assert disabled["capability_profile"]["tool_calling"] is True
            assert not disabled["effective_capabilities"]["tool_calling"]
            assert not disabled["storyboard_inspection_capabilities"]["image_inputs"]
    finally:
        await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize('mode', ['subject_reference', 'reference_images'])
async def test_kling_omni_migration_updates_saved_model_capabilities(tmp_path, mode) -> None:
    from pathlib import Path

    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from alembic.script import ScriptDirectory

    from app.bootstrap import bootstrap_all_registries
    from app.models.llm import Model, Provider

    migration = ScriptDirectory(str(Path(__file__).resolve().parent.parent / "alembic")).get_revision("54af873a1f02").module
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'kling-capabilities.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    legacy = {key: {"min_seconds": 5, "max_seconds": 15} for key in ("720p", "1080p")}
    custom = {"720p": {"min_seconds": 6, "max_seconds": 10}}
    updated = {key: {"min_seconds": 3, "max_seconds": 15} for key in ("720p", "1080p", "4k")}

    async def db_session():
        async with sessions.begin() as session:
            yield session

    def upgrade(connection):
        with Operations.context(MigrationContext.configure(connection)):
            migration.downgrade()
            migration.upgrade()

    app = build_llm_only_app()
    app.dependency_overrides[get_db] = db_session
    bootstrap_all_registries()

    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with sessions.begin() as session:
            for name, durations, provider_key in (("legacy", legacy, "kling"), ("custom", custom, "kling"),
                                                  ("other", legacy, "vidu")):
                session.add(Provider(tenant_id="default", id=name, name=name, provider_key=provider_key, base_url="https://provider.test"))
                session.add(Model(id=name, name="kling-3.0", category="video", provider_id=name, capability_profile={
                    "video_modes": {mode: {"duration_by_resolution": durations, "ratios": ["9:16"], "audio_switch": False}}
                }))
        async with engine.begin() as connection:
            await connection.run_sync(upgrade)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            for model_id, expected in (("legacy", updated), ("custom", custom), ("other", legacy)):
                response = await http.get(f"/api/v1/llm/models/{model_id}")
                assert response.status_code == 200, response.text
                model = response.json()["data"]
                assert model["id"] == model_id and model["provider_id"] == model_id
                subject = model["capability_profile"]["video_modes"][mode]
                assert subject["duration_by_resolution"] == expected
                assert subject["ratios"] == ["9:16"]
                assert subject["audio_switch"] is False
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_kling_migration_updates_only_known_saved_model_descriptions(tmp_path) -> None:
    from pathlib import Path

    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from alembic.script import ScriptDirectory

    from app.bootstrap import bootstrap_all_registries
    from app.models.llm import Model, Provider

    migration = ScriptDirectory(str(Path(__file__).resolve().parent.parent / "alembic")).get_revision("54af873a1f02").module
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'kling-descriptions.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    image_old = "Kling Image 3.0 Omni 图片生成"
    turbo_old = "Kling 3.0 Turbo 文生视频"
    models = (
        ("image", "kling-v3", "image", "kling", image_old, "Kling Image 3.0 图片生成"),
        ("turbo", "kling-3.0-turbo", "video", "kling", turbo_old, "Kling 3.0 Turbo 文生和首帧图生视频"),
        ("custom", "kling-v3", "image", "kling", "自定义说明", "自定义说明"),
        ("other", "kling-v3", "image", "vidu", image_old, image_old),
        ("video", "kling-v3", "video", "kling", image_old, image_old),
    )
    turbo_capability = {"video_modes": {"first_frame": {"supported": True, "ratios": ["9:16"]}}}

    async def db_session():
        async with sessions.begin() as session:
            yield session

    def upgrade(connection):
        with Operations.context(MigrationContext.configure(connection)):
            migration.downgrade()
            migration.upgrade()

    app = build_llm_only_app()
    app.dependency_overrides[get_db] = db_session
    bootstrap_all_registries()
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with sessions.begin() as session:
            for key, name, category, provider_key, old, _ in models:
                session.add(Provider(tenant_id="default", id=key, name=key, provider_key=provider_key, status="active",
                                     api_key="test-key", base_url="https://provider.test"))
                session.add(Model(id=key, name=name, category=category, provider_id=key, description=old,
                                  capability_profile=turbo_capability if key == "turbo" else None))
        async with engine.begin() as connection:
            await connection.run_sync(upgrade)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            for key, name, _, _, _, expected in models:
                response = await http.get(f"/api/v1/llm/models/{key}")
                assert response.status_code == 200, response.text
                model = response.json()["data"]
                assert (model["id"], model["provider_id"], model["name"], model["description"]) == (key, key, name, expected)
                if key == "turbo":
                    assert model["capability_profile"]["video_modes"]["first_frame"]["ratios"] == ["9:16"]
                if key == "image":
                    assert model["effective_image_modes"]["reference_image"]["max_reference_images"] == 1
    finally:
        await engine.dispose()
