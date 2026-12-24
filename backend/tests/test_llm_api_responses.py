"""LLM 接口响应壳测试：聚焦 Provider CRUD 与生成能力选项。"""

from __future__ import annotations

from collections.abc import AsyncGenerator, Iterator
from datetime import UTC, datetime

import pytest
import httpx
from fastapi.testclient import TestClient

from app.dependencies import get_db
from app.api.tenant import get_tenant_db
from app.core.identity import SingleUserIdentityProvider
from app.core.tenant_access import TenantAccess
from app.models.llm import Model, ModelCategoryKey, ModelSettings, Provider, ProviderStatus
from tests.support.llm_api_app import build_llm_only_app

# 仅挂载 /api/v1/llm，避免导入 app.main 时连带加载 film 路由与 Celery。
llm_app = build_llm_only_app()


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(llm_app) as c:
        yield c


class _FakeLlmDB:
    """最小 DB 替身：仅覆盖 Provider 路由测试所需行为。"""

    def __init__(self) -> None:
        self.providers: dict[str, Provider] = {}
        self.models: dict[str, Model] = {}
        self.model_settings: dict[int, ModelSettings] = {}

    async def get(self, model: type, entity_id: str) -> Provider | None:  # noqa: ANN401
        if model is Provider:
            return self.providers.get(entity_id)
        if model is Model:
            return self.models.get(entity_id)
        return None

    async def scalar(self, statement):
        assert statement.column_descriptions[0]["entity"] is ModelSettings
        return next(iter(self.model_settings.values()), None)

    def add(self, obj: Provider | Model | ModelSettings) -> None:
        if isinstance(obj, Provider):
            self.providers[obj.id] = obj
            return
        if isinstance(obj, Model):
            self.models[obj.id] = obj
            return
        if isinstance(obj, ModelSettings):
            self.model_settings[obj.id] = obj
            return
        raise TypeError(f"Unsupported object type: {type(obj)!r}")

    async def rollback(self) -> None:
        return None

    async def flush(self) -> None:
        return None

    async def refresh(self, obj: Provider) -> None:
        now = datetime.now(UTC)
        if getattr(obj, "created_at", None) is None:
            obj.created_at = now
        obj.updated_at = now

    async def delete(self, obj: Provider) -> None:
        self.providers.pop(obj.id, None)


def _seed_provider(db: _FakeLlmDB, provider_id: str = "p-1") -> Provider:
    now = datetime.now(UTC)
    obj = Provider(
        id=provider_id,
        provider_key='openai',
        name="OpenAI",
        base_url="https://api.openai.com/v1",
        api_key="secret",
        api_secret="",
        description="说明",
        status=ProviderStatus.testing,
        created_by="tester",
    )
    obj.created_at = now
    obj.updated_at = now
    db.providers[obj.id] = obj
    return obj


def _seed_video_model(db: _FakeLlmDB, *, provider_id: str = "p-video", model_id: str = "m-video") -> None:
    provider = _seed_provider(db, provider_id)
    provider.provider_key = 'openai'
    db.models[model_id] = Model(
        id=model_id,
        name="sora-mini",
        category=ModelCategoryKey.video,
        provider_id=provider.id,
    )
    db.model_settings[1] = ModelSettings(id=1, default_video_model_id=model_id)


def _seed_image_model(db: _FakeLlmDB, *, provider_id: str = "p-image", model_id: str = "m-image") -> None:
    provider = _seed_provider(db, provider_id)
    provider.provider_key = 'volcengine'
    db.models[model_id] = Model(
        id=model_id,
        name="seedream-4.0",
        category=ModelCategoryKey.image,
        provider_id=provider.id,
    )
    db.model_settings[1] = ModelSettings(id=1, default_image_model_id=model_id)


def _override_db(db: _FakeLlmDB):
    async def _get_db() -> AsyncGenerator[_FakeLlmDB, None]:
        db.access = TenantAccess(await SingleUserIdentityProvider().current())
        yield db

    return _get_db


def test_create_provider_returns_created_envelope(client: TestClient) -> None:
    db = _FakeLlmDB()
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.post(
            "/api/v1/llm/providers",
            json={
                "id": "p-create",
                "provider_key": "openai",
                "name": " Studio ",
                "base_url": "https://api.openai.com/v1",
                "api_key": "secret",
                "api_secret": "",
                "description": "说明",
                "status": "testing",
                "created_by": "tester",
            },
        )
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 201
    body = response.json()
    assert body["code"] == 201
    assert body["message"] == "success"
    assert body["data"]["id"] == "p-create"
    assert body["data"]["name"] == "Studio"
    assert body["data"]["provider_key"] == "openai"
    assert body["data"]["base_url"] == "https://api.openai.com/v1"
    assert "api_key" not in body["data"]


def test_get_provider_not_found_returns_api_response(client: TestClient) -> None:
    db = _FakeLlmDB()
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.get("/api/v1/llm/providers/missing")
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 404
    assert response.json() == {
        "code": 404,
        "message": "Provider not found",
        "data": None,
        "meta": None,
    }


def test_get_provider_credentials_returns_values_only_from_explicit_endpoint(client: TestClient) -> None:
    """编辑凭据接口返回原值，而常规供应商接口持续保持脱敏。"""
    db = _FakeLlmDB()
    _seed_provider(db)
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.get("/api/v1/llm/providers/p-1/credentials")
        standard_response = client.get("/api/v1/llm/providers/p-1")
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json()["data"] == {"api_key": "secret", "api_secret": ""}
    assert "api_key" not in standard_response.json()["data"]
    assert "api_secret" not in standard_response.json()["data"]


def test_delete_provider_returns_empty_envelope(client: TestClient) -> None:
    db = _FakeLlmDB()
    _seed_provider(db, "p-delete")
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.delete("/api/v1/llm/providers/p-delete")
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json() == {"code": 200, "message": "success", "data": None, "meta": None}
    assert "p-delete" not in db.providers


def test_create_provider_validation_error_returns_api_response(client: TestClient) -> None:
    db = _FakeLlmDB()
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.post(
            "/api/v1/llm/providers",
            json={
                "id": "p-invalid",
                "name": "OpenAI",
            },
        )
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 422
    body = response.json()
    assert body["code"] == 422
    assert body["data"] is None
    assert "base_url" in body["message"]


def test_list_supported_providers_returns_capability_matrix(client: TestClient) -> None:
    response = client.get("/api/v1/llm/providers/supported")
    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 200
    assert isinstance(body["data"], list)
    keys = {item["key"] for item in body["data"]}
    assert "openai" in keys
    assert "volcengine" in keys
    assert "vidu" in keys
    assert "kling" in keys
    assert "aliyun_bailian" in keys


def test_list_supported_providers_text_contains_aliyun_bailian(client: TestClient) -> None:
    response = client.get("/api/v1/llm/providers/supported", params={"category": "text"})
    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 200
    keys = {item["key"] for item in (body["data"] or [])}
    assert "aliyun_bailian" in keys


def test_list_supported_providers_can_filter_by_category(client: TestClient) -> None:
    response = client.get("/api/v1/llm/providers/supported", params={"category": "video"})
    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 200
    assert isinstance(body["data"], list)
    for item in body["data"]:
        assert "video" in item["supported_categories"]


def test_get_vidu_model_catalog_returns_importable_official_models(client: TestClient) -> None:
    """Vidu 目录端点应返回无需浏览器持有密钥的官方可导入模型清单。"""
    db = _FakeLlmDB()
    provider = _seed_provider(db, "p-vidu-catalog")
    provider.provider_key = 'vidu'
    provider.base_url = "https://api.vidu.cn"
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.get("/api/v1/llm/providers/p-vidu-catalog/models/catalog")
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["data"]["provider_key"] == "vidu"
    assert body["data"]["source"] == "provider_catalog"
    assert {item["name"] for item in body["data"]["models"]} >= {"viduq2", "viduq3-turbo"}


def test_catalog_uses_default_endpoint_when_base_url_is_blank(client: TestClient, monkeypatch) -> None:
    db = _FakeLlmDB()
    provider = _seed_provider(db, "p-openai-catalog")
    provider.base_url = "   "
    requests = []
    async_client = httpx.AsyncClient

    def get_models(request: httpx.Request) -> httpx.Response:
        requests.append((str(request.url), request.headers["Authorization"]))
        return httpx.Response(200, json={"data": [{"id": "gateway-text"}]})

    transport = httpx.MockTransport(get_models)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: async_client(transport=transport, **kwargs))
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.get("/api/v1/llm/providers/p-openai-catalog/models/catalog")
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 200
    data = response.json()["data"]
    assert data["source"] == "provider_api"
    assert [model["name"] for model in data["models"]] == ["gateway-text"]
    assert requests == [("https://api.openai.com/v1/models", "Bearer secret")]


def test_media_defaults_resolve_named_model_and_adapter_without_remote_catalog(client: TestClient, monkeypatch) -> None:
    db = _FakeLlmDB()
    provider = _seed_provider(db, "p-local")
    provider.api_key = ""
    monkeypatch.setattr(httpx, "AsyncClient", lambda **_: pytest.fail("Local defaults must not call the provider"))
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.get("/api/v1/llm/providers/p-local/models/catalog/defaults", params={
            "category": "video", "name": "sora-2",
        })
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 200
    data = response.json()["data"]
    modes = data["capability_profile"]["video_modes"]
    for mode in ("text_to_video", "first_frame", "first_last_frames", "key_frames", "subject_reference"):
        assert modes[mode]["supported"] is True
        assert modes[mode]["native_audio_output"] is True
    assert modes["text_to_video"]["audio_switch"] is False
    assert modes["text_to_video"]["audio_reference_input"] is False
    assert data["adapter_capabilities"]["video_modes"]["subject_reference"]["supported"] is False


def test_create_video_model_applies_defaults_and_preserves_explicit_choices(client: TestClient) -> None:
    db = _FakeLlmDB()
    provider = _seed_provider(db)
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.post("/api/v1/llm/models", json={
            "id": "new-video", "name": "sora-2", "category": "video", "provider_id": provider.id,
            "capability_profile": {"video_modes": {"key_frames": {"supported": False}}},
        })
        assert response.status_code == 201, response.text
        data = client.get("/api/v1/llm/models/new-video").json()["data"]
    finally:
        llm_app.dependency_overrides.clear()
    modes = data["capability_profile"]["video_modes"]
    assert modes["key_frames"]["supported"] is False
    assert modes["subject_reference"]["supported"] and modes["subject_reference"]["native_audio_output"]
    assert not data["effective_video_modes"]["subject_reference"]["supported"]


def test_get_video_generation_options_returns_ratio_capability(client: TestClient) -> None:
    db = _FakeLlmDB()
    _seed_video_model(db)
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.get("/api/v1/llm/video-generation-options")
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 200
    assert body["data"]["provider"] == "openai"
    assert body["data"]["model_id"] == "m-video"
    assert body["data"]["model_name"] == "sora-mini"
    assert "16:9" in body["data"]["allowed_ratios"]
    assert body["data"]["default_ratio"] == "16:9"
    assert body["data"]["supports_subject_image_reference"] is False
    assert body["data"]["supports_subject_video_reference"] is False
    assert body["data"]["supports_subject_reference_with_frame_reference"] is False


def test_get_image_generation_options_returns_ratio_size_profiles(client: TestClient) -> None:
    db = _FakeLlmDB()
    _seed_image_model(db)
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.get("/api/v1/llm/image-generation-options")
    finally:
        llm_app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 200
    assert body["data"]["provider"] == "volcengine"
    assert body["data"]["model_id"] == "m-image"
    assert body["data"]["model_name"] == "seedream-4.0"
    assert body["data"]["default_resolution_profile"] == "standard"
    assert body["data"]["ratio_size_profiles"]["16:9"]["standard"] == "2848x1600"
    assert body["data"]["ratio_size_profiles"]["16:9"]["high"] == "4096x2304"


@pytest.mark.asyncio
async def test_config_names_are_unique_per_provider_across_requests(tmp_path):
    import asyncio

    from httpx import ASGITransport, AsyncClient
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from app.core.db import Base

    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'providers.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def db_session():
        async with sessions.begin() as session:
            yield session

    app = build_llm_only_app()
    app.dependency_overrides[get_db] = db_session
    path = '/api/v1/llm/providers'
    base = dict(provider_key='openai', base_url='https://proxy.test/v1')
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as http:
            results = await asyncio.gather(
                http.post(path, json=dict(base, id='first', name='Prod')),
                http.post(path, json=dict(base, id='second', name=' prod ')),
            )
            assert sorted(r.status_code for r in results) == [201, 409]
            assert (await http.post(path, json=dict(base, id='third', name='Test'))).status_code == 201
            assert (await http.patch(path + '/third', json={'name': 'PROD'})).status_code == 409
            assert (await http.patch(path + '/third', json={'provider_key': 'vidu'})).status_code == 422
            assert (await http.post(path, json=dict(base, id='other', name='Prod', provider_key='vidu'))).status_code == 201
            for url in ('invalid', 'https:example.com', 'http:///test', 'https://host.test/' + 'x' * 1024):
                assert (await http.patch(path + '/third', json={'base_url': url})).status_code == 422
                assert (await http.post(path, json=dict(base, id='invalid', name='Other', base_url=url))).status_code == 422
            for invalid in [{'name': ' '}, {'provider_key': 'unknown'}]:
                assert (await http.post(path, json={**base, 'id': 'invalid', 'name': 'Test', **invalid})).status_code == 422
    finally:
        await engine.dispose()


@pytest.mark.parametrize(("status", "payload", "outcome"), [
    (202, {"id": "job-1"}, "accepted"),
    (200, {"id": []}, "unverified"),
    (200, {"error": {"code": "invalid_api_key"}}, "unauthorized"),
    (302, {}, "unverified"),
    (403, {}, "forbidden"),
    (404, {}, "rejected"),
    (429, {}, "limited"),
    (503, {}, "remote_error"),
])
def test_provider_call_once(client, monkeypatch, status, payload, outcome):
    import httpx

    calls = []
    async def send(_, request):
        calls.append(request)
        return httpx.Response(status, json=payload, headers={"location": "https://other.invalid"})

    db = _FakeLlmDB()
    provider = _seed_provider(db)
    provider.video_base_url = "https://video.invalid/tenant%2Fzone/v1?version=test"
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", send)
    llm_app.dependency_overrides[get_tenant_db] = _override_db(db)
    try:
        response = client.post("/api/v1/llm/providers/p-1/test-call", json={"model": "custom", "category": "video"})
        assert response.status_code == 200
        assert response.json()["data"]["outcome"] == outcome
        assert [str(call.url) for call in calls] == ["https://video.invalid/tenant%2Fzone/v1/videos?version=test"]
        assert calls[0].headers["authorization"] == "Bearer secret"
        assert b'"model":"custom"' in calls[0].content
    finally:
        llm_app.dependency_overrides.clear()


@pytest.mark.parametrize(("key", "category", "path", "payload", "outcome"), [
    ("openai", "text", "/chat/completions", {"choices": [{"message": {"content": "OK"}}]}, "success"),
    ("aliyun_bailian", "text", "/chat/completions", {"choices": []}, "unverified"),
    ("openai", "image", "/images/generations", {"data": [{"url": "https://output.invalid/image"}]}, "success"),
    ("volcengine", "image", "/images/generations", {"data": [{"url": "invalid"}]}, "unverified"),
    ("volcengine", "video", "/contents/generations/tasks", {"task_id": "job"}, "accepted"),
    ("vidu", "image", "/ent/v2/reference2image", {"task_id": "job"}, "accepted"),
    ("vidu", "video", "/ent/v2/text2video", {"task_id": "job", "state": "failed"}, "rejected"),
    ("kling", "image", "/image-generation/custom", {"data": {"id": "job"}}, "accepted"),
    ("kling", "video", "/text-to-video/custom", {"code": 400, "data": {"task_id": "job"}}, "rejected"),
    ("kling", "video", "/text-to-video/custom", {"id": "outer", "data": {"task_status": "FAIL"}}, "rejected"),
    ("vidu", "video", "/ent/v2/text2video", {"task_id": "job", "state": "failure"}, "rejected"),
    ("openai", "image", "/images/generations", {"data": [{"b64_json": "T0s="}]}, "unverified"),
    ("openai", "video", "/videos", None, "unknown"),
])
def test_provider_call_protocol(client, monkeypatch, key, category, path, payload, outcome):
    import json
    import httpx

    calls = []
    async def send(_, request):
        calls.append(request)
        if payload is None:
            raise httpx.ReadTimeout("private transport detail")
        return httpx.Response(200, json=payload)

    provider_db = _FakeLlmDB()
    provider = _seed_provider(provider_db)
    provider.provider_key = key
    if category == "text":
        provider_db.add(Model(id="registered", provider_id=provider.id, category="text", name="custom",
                              params={"use_responses_api": True}))
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", send)
    llm_app.dependency_overrides[get_tenant_db] = _override_db(provider_db)
    try:
        response = client.post("/api/v1/llm/providers/p-1/test-call", json={"model": "custom", "category": category})
        assert response.json()["data"]["outcome"] == outcome
        assert len(calls) == 1
        request = calls[0]
        assert request.method == "POST"
        assert request.url.path == "/v1" + path
        assert request.headers["authorization"] == ("Token secret" if key == "vidu" else "Bearer secret")
        body = json.loads(request.content)
        if key == "vidu" and category == "image":
            assert body["images"] == []
        assert "private transport detail" not in response.text
    finally:
        llm_app.dependency_overrides.clear()
