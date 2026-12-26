"""业务 Publisher 的 CAS 发布与多产物状态覆盖。"""

from __future__ import annotations

from base64 import b64decode
from unittest.mock import AsyncMock

import pytest_asyncio
from sqlalchemy.ext.asyncio import create_async_engine

from app.core import storage
from app.core.db import Base
from app.models.studio import Actor, ActorImage, FileItem
from tests.support.tenant import business_sessions

import pytest

from app.core.contracts.generation import (
    GenerationTarget,
    GenerationTargetKind,
    ImageGenerationOperationInput,
    ResolvedGenerationSnapshot,
)
from app.models.task import TaskOutput
from app.services.generation.publishers import AssetImagePublisher


@pytest_asyncio.fixture
async def db(monkeypatch):
    """Use the actual scoped transaction and compare the resulting slot and version."""
    png = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCFgAAAHUASELh2rEAAAAAElFTkSuQmCC")
    monkeypatch.setattr(storage.storage_backend, "download_file", AsyncMock(return_value=png))
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with (await business_sessions(engine))() as session:
            session.add(Actor(id="actor-1", name="演员", style="realistic"))
            session.add(FileItem(id="file-0", type="image", name="成片", storage_key="generated/output.png"))
            await session.flush()
            session.add(ActorImage(id=12, actor_id="actor-1", view_angle="FRONT", version_id=3))
            await session.flush()
            yield session
    finally:
        await engine.dispose()


def _snapshot(kind: GenerationTargetKind, *, entity_id: str = "actor-1", slot_id: str | None = "12") -> ResolvedGenerationSnapshot:
    """创建包含目标版本的最小图片任务快照。"""
    return ResolvedGenerationSnapshot(
        model_id="model-1",
        canonical_target=GenerationTarget(kind=kind, entity_id=entity_id, slot_id=slot_id, asset_type="actor" if kind == GenerationTargetKind.asset_image_slot else None),
        expected_version_id=3,
        operation_input=ImageGenerationOperationInput(),
    )


def _artifact(ordinal: int) -> TaskOutput:
    """创建待发布的任务输出，不再维护独立 Artifact 状态模型。"""
    return TaskOutput(task_id="task-1", ordinal=ordinal, file_id=f"file-{ordinal}")


@pytest.mark.asyncio
async def test_asset_publisher_publishes_primary_and_keeps_secondary_as_history(db) -> None:
    """资产主产物 CAS 成功，非主产物不自动覆盖同一个槽位。"""
    primary, secondary = _artifact(0), _artifact(1)

    await AssetImagePublisher().publish_terminal(
        db, snapshot=_snapshot(GenerationTargetKind.asset_image_slot), artifacts=[secondary, primary]
    )

    slot = await db.get(ActorImage, 12, populate_existing=True)
    assert primary.delivery_status == "published"
    assert primary.delivery_reason is None
    assert secondary.delivery_status == "skipped"
    assert secondary.delivery_reason == "non_primary_artifact"
    assert (slot.version_id, slot.file_id) == (4, "file-0")


@pytest.mark.asyncio
async def test_asset_publisher_marks_conflict_without_overwriting_slot(db) -> None:
    """帧槽位 CAS 未命中时保留 Artifact，并暴露固定冲突码。"""
    (await db.get(ActorImage, 12)).version_id = 4
    await db.flush()
    primary = _artifact(0)

    await AssetImagePublisher().publish_terminal(
        db, snapshot=_snapshot(GenerationTargetKind.asset_image_slot), artifacts=[primary]
    )

    slot = await db.get(ActorImage, 12, populate_existing=True)
    assert primary.delivery_status == "conflicted"
    assert primary.delivery_reason == "target_version_conflict"
    assert (slot.version_id, slot.file_id) == (4, None)


@pytest.mark.asyncio
async def test_asset_publisher_uses_slot_version_and_is_idempotent(db) -> None:
    """资产发布使用槽位版本，重复调用不会对已发布 Artifact 再执行 CAS。"""
    primary = _artifact(0)
    publisher = AssetImagePublisher()
    snapshot = _snapshot(GenerationTargetKind.asset_image_slot, slot_id="12")

    await publisher.publish_terminal(db, snapshot=snapshot, artifacts=[primary])
    await publisher.publish_terminal(db, snapshot=snapshot, artifacts=[primary])

    slot = await db.get(ActorImage, 12, populate_existing=True)
    assert primary.delivery_status == "published"
    assert (slot.version_id, slot.file_id) == (4, "file-0")


@pytest.mark.asyncio
async def test_frame_publisher_rejects_wrong_target_before_database_write(db):
    """目标类型不匹配时不能把实验或视频结果写入帧槽位。"""
    with pytest.raises(ValueError, match="target_kind mismatch"):
        await AssetImagePublisher().publish_terminal(
            db, snapshot=_snapshot(GenerationTargetKind.experiment_session), artifacts=[_artifact(0)],
        )
    assert (await db.get(ActorImage, 12)).file_id is None
