from __future__ import annotations

import pytest
from fastapi import UploadFile
from io import BytesIO
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.contracts.file_service import FileListQuery, FileUsageUpdate
from app.core.db import Base
from app.core.storage import StoredFileInfo
from app.models.studio import (
    Chapter,
    FileItem,
    FileType,
    FileUsageKind,
    Project,
    ProjectStyle,
    ProjectVisualStyle,
)
from app.services.studio import files as files_service


async def _build_session() -> tuple[AsyncSession, object]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    session_local = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    return session_local(), engine


async def _seed_scope_graph(db: AsyncSession) -> None:
    project = Project(
        id="p1",
        name="项目一",
        description="",
        style=ProjectStyle.real_people_city,
        visual_style=ProjectVisualStyle.live_action,
    )
    chapter = Chapter(id="c1", project_id="p1", index=1, title="第一章")
    db.add_all([project, chapter])
    await db.commit()


@pytest.mark.asyncio
async def test_list_files_paginated_filters_by_keyword() -> None:
    db, engine = await _build_session()
    async with db:
        db.add_all(
            [
                FileItem(id="f1", type=FileType.image, name="角色主图", tags=[], storage_key="files/a.png"),
                FileItem(id="f2", type=FileType.video, name="片段视频", tags=[], storage_key="files/b.mp4"),
            ]
        )
        await db.commit()

        items, total = await files_service.build_file_service(db).list_files(FileListQuery(q="角色", order="name"))

        assert total == 1
        assert [item.id for item in items] == ["f1"]
    await engine.dispose()


@pytest.mark.asyncio
async def test_get_file_detail_includes_usages() -> None:
    db, engine = await _build_session()
    async with db:
        await _seed_scope_graph(db)
        db.add(
            FileItem(
                id="f1",
                type=FileType.image,
                name="角色主图",
                thumbnail_key="thumb",
                tags=["hero"],
                storage_key="files/a.png",
            )
        )
        await db.commit()

        service = files_service.build_file_service(db)
        await service.update_file(
            "f1", {}, usage=FileUsageUpdate("p1", "c1", FileUsageKind.upload, "manual"),
        )

        view, usages = await service.get_file("f1")

        assert view.id == "f1"
        assert len(usages) == 1
        assert usages[0].project_id == "p1"
        assert usages[0].chapter_id == "c1"
        assert usages[0].usage_kind == FileUsageKind.upload
    await engine.dispose()


@pytest.mark.asyncio
async def test_update_file_meta_updates_fields_and_upserts_usage() -> None:
    db, engine = await _build_session()
    async with db:
        await _seed_scope_graph(db)
        db.add(
            FileItem(
                id="f1",
                type=FileType.image,
                name="旧名称",
                thumbnail_key="old",
                tags=["old"],
                storage_key="files/a.png",
            )
        )
        await db.commit()

        service = files_service.build_file_service(db)
        usage = FileUsageUpdate("p1", "c1", FileUsageKind.asset_image, "slot-1")
        updated = await service.update_file("f1", {"name": "新名称", "tags": ["hero", "poster"]}, usage=usage)
        updated_again = await service.update_file("f1", {}, usage=usage)
        _, usages = await service.get_file("f1")

        assert updated.name == "新名称"
        assert updated.thumbnail == "/api/v1/studio/files/f1/thumbnail"
        assert updated.tags == ["hero", "poster"]
        assert updated_again.id == "f1"
        assert len(usages) == 1
        assert usages[0].usage_kind == FileUsageKind.asset_image
        assert usages[0].source_ref == "slot-1"
    await engine.dispose()


@pytest.mark.asyncio
async def test_upload_file_does_not_force_public_acl(monkeypatch) -> None:
    """上传应兼容禁用对象 ACL 的 S3 bucket，访问控制由 bucket 策略或下载接口处理。"""
    captured: dict[str, object] = {}

    async def _fake_upload_file(**kwargs):
        captured.update(kwargs)
        return StoredFileInfo(key=str(kwargs["key"]), url="https://storage.example/files/reference.png")

    monkeypatch.setattr(files_service.storage, "upload_file", _fake_upload_file)
    db, engine = await _build_session()
    async with db:
        uploaded = await files_service.upload_file(db, file=UploadFile(filename="reference.png", file=BytesIO(b"png-content"), size=11, headers={"content-type": "image/png"}))

        assert uploaded.type == FileType.image
        assert captured["key"] == f"files/{uploaded.id}.png"
        assert captured["content_type"] == "image/png"
        assert "extra_args" not in captured
    await engine.dispose()
