"""entities 接口响应壳测试。"""

from __future__ import annotations

import pytest_asyncio
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from app.models.studio import ProjectStyle, ProjectVisualStyle


@pytest_asyncio.fixture(autouse=True)
async def database(tmp_path, monkeypatch):
    """通过实际受限会话检查响应壳，测试数据库仅在本用例内有效。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path}/entities.db")
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        monkeypatch.setitem(app.dependency_overrides, get_db, lambda: engine)
        yield
    finally:
        await engine.dispose()


def test_create_actor_entity_returns_created_envelope(client: TestClient) -> None:
    response = client.post(
        "/api/v1/studio/entities/actor",
        json={
            "id": "actor-1",
            "name": "演员一",
            "supplementary_info": "测试演员",
            "tags": [],
            "prompt_template_id": None,
            "view_count": 2,
            "style": ProjectStyle.real_people_city.value,
            "visual_style": ProjectVisualStyle.live_action.value,
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["code"] == 201
    assert body["message"] == "success"
    assert body["data"]["id"] == "actor-1"
    assert body["data"]["thumbnail"] == ""


def test_get_actor_entity_not_found_returns_api_response(client: TestClient) -> None:
    response = client.get("/api/v1/studio/entities/actor/missing")

    assert response.status_code == 404
    assert response.json() == {
        "code": 404,
        "message": "Actor not found",
        "data": None,
        "meta": None,
    }


def test_create_entity_invalid_entity_type_returns_api_response(client: TestClient) -> None:
    response = client.post("/api/v1/studio/entities/unknown", json={"id": "x", "name": "测试"})

    assert response.status_code == 400
    assert response.json() == {
        "code": 400,
        "message": "entity_type must be one of: actor/character/scene/prop/costume",
        "data": None,
        "meta": None,
    }


def test_actor_updates_compare_only_changed_settings(client: TestClient) -> None:
    """编辑者基于同一份演员资料独立修改，旧稿不得覆盖已提交的同字段。"""
    root = "/api/v1/studio/entities/actor"
    assert client.post(root, json={"id": "draft", "name": "江涛"}).status_code == 201
    url = root + "/draft"
    for body in ({"hair": "长发"}, {"hair": "长发", "expected_settings": {"gender": None}}):
        assert client.patch(url, json=body).status_code == 422
    change = {"hair": "短发", "expected_settings": {"hair": None}}
    assert client.patch(url, json=change).status_code == 200
    assert client.patch(url, json={"name": "张晨", "expected_settings": {"name": "江涛"}}).status_code == 200
    assert client.patch(url, json={**change, "hair": "长发"}).status_code == 409
    saved = client.get(url).json()["data"]
    assert (saved["name"], saved["hair"]) == ("张晨", "短发")
