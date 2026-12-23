"""Studio 主链路接口响应壳测试：projects / chapters / shots。"""

from __future__ import annotations

import pytest
import pytest_asyncio
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.db import Base

from app.dependencies import get_db
from app.main import app


@pytest_asyncio.fixture
async def studio_client(monkeypatch):
    """从公开路径进入真实数据库，复用请求的可信主体和权限装配。"""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    monkeypatch.setitem(app.dependency_overrides, get_db, database)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_create_project_returns_created_envelope(studio_client: AsyncClient) -> None:
    response = await studio_client.post(
        "/api/v1/studio/projects",
        json={
            "id": "proj-create",
            "name": "新项目",
            "description": "说明",
            "style": "真人都市",
            "visual_style": "现实",
            "seed": 1,
            "unify_style": True,
            "progress": 0,
            "stats": {},
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["code"] == 201
    assert body["message"] == "success"
    assert body["data"]["id"] == "proj-create"
    assert body["data"]["name"] == "新项目"


def test_project_style_options_returns_grouped_choices(client: TestClient) -> None:
    response = client.get("/api/v1/studio/projects/style-options")
    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 200
    assert "视觉" in body["data"]["visual_styles"][0]["label"] or body["data"]["visual_styles"][0]["value"] in {"现实", "动漫"}
    assert "现实" in body["data"]["styles_by_visual_style"]
    assert "动漫" in body["data"]["styles_by_visual_style"]
    assert "video_ratios" not in body["data"]
    assert "default_video_ratio" not in body["data"]


@pytest.mark.asyncio
async def test_create_project_rejects_invalid_style_combo(studio_client: AsyncClient) -> None:
    response = await studio_client.post(
        "/api/v1/studio/projects",
        json={
            "id": "proj-invalid-style",
            "name": "新项目",
            "description": "说明",
            "style": "真人都市",
            "visual_style": "动漫",
            "seed": 1,
            "unify_style": True,
            "progress": 0,
            "stats": {},
        },
    )

    assert response.status_code == 400
    assert "style is not allowed for visual_style" in response.json()["message"]


@pytest.mark.asyncio
async def test_get_project_not_found_returns_api_response(studio_client: AsyncClient) -> None:
    response = await studio_client.get("/api/v1/studio/projects/missing")

    assert response.status_code == 404
    assert response.json() == {"code": 404, "message": "Project not found", "data": None, "meta": None}


@pytest.mark.asyncio
async def test_delete_project_returns_empty_envelope(studio_client: AsyncClient) -> None:
    body = {"id": "proj-delete", "name": "项目", "style": "真人都市"}
    assert (await studio_client.post("/api/v1/studio/projects", json=body)).status_code == 201
    response = await studio_client.delete("/api/v1/studio/projects/proj-delete")

    assert response.status_code == 200
    assert response.json() == {"code": 200, "message": "success", "data": None, "meta": None}
    assert (await studio_client.get("/api/v1/studio/projects/proj-delete")).status_code == 404


@pytest.mark.asyncio
async def test_create_chapter_returns_created_envelope(studio_client: AsyncClient) -> None:
    body = {"id": "proj-chapter", "name": "项目", "style": "真人都市"}
    assert (await studio_client.post("/api/v1/studio/projects", json=body)).status_code == 201
    response = await studio_client.post(
        "/api/v1/studio/chapters",
        json={
            "id": "ch-create",
            "project_id": "proj-chapter",
            "index": 1,
            "title": "第一章",
            "summary": "摘要",
            "raw_text": "原文",
            "condensed_text": "精简原文",
            "status": "draft",
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["code"] == 201
    assert body["data"]["id"] == "ch-create"
    assert body["data"]["next_canvas_name"] == "第一章 · 画布 01"
    assert body["data"]["project_id"] == "proj-chapter"


@pytest.mark.asyncio
async def test_create_chapter_missing_project_returns_api_response(studio_client: AsyncClient) -> None:
    response = await studio_client.post(
        "/api/v1/studio/chapters",
        json={
            "id": "ch-fail",
            "project_id": "proj-missing",
            "index": 1,
            "title": "第一章",
            "summary": "",
            "raw_text": "",
            "condensed_text": "",
            "status": "draft",
        },
    )

    assert response.status_code == 400
    assert response.json() == {"code": 400, "message": "Project not found", "data": None, "meta": None}


@pytest.mark.asyncio
async def test_get_chapter_not_found_returns_api_response(studio_client: AsyncClient) -> None:
    response = await studio_client.get("/api/v1/studio/chapters/missing")

    assert response.status_code == 404
    assert response.json() == {"code": 404, "message": "Chapter not found", "data": None, "meta": None}
