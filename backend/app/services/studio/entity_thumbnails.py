"""Studio 实体缩略图解析。"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.storage import StorageFailure
from app.models.studio import ActorImage, AssetViewAngle, FileItem
from app.services.studio.file_access import file_condition

DOWNLOAD_URL_TEMPLATE = "/api/v1/studio/files/{file_id}/download"


def download_url(file_id: str) -> str:
    return DOWNLOAD_URL_TEMPLATE.format(file_id=file_id)


async def resolve_thumbnails(
    db: AsyncSession,
    *,
    image_model: type,
    parent_field_name: str,
    parent_ids: list[str],
) -> dict[str, str]:
    if not parent_ids:
        return {}
    parent_field = getattr(image_model, parent_field_name)
    stmt = select(image_model).where(parent_field.in_(parent_ids), image_model.file_id.is_not(None))
    rows = (await db.execute(stmt)).scalars().all()
    best: dict[str, tuple[int, int, int, str]] = {}
    for row in rows:
        file_id = row.file_id
        if not file_id:
            continue
        parent_id = getattr(row, parent_field_name)
        created_ts = int(row.created_at.timestamp()) if row.created_at else -1
        score = (2 if row.is_primary else (1 if row.view_angle == AssetViewAngle.front else 0), created_ts, row.id)
        current = best.get(parent_id)
        if current is None or score > current[:3]:
            best[parent_id] = (*score, file_id)
    return {parent_id: download_url(score[3]) for parent_id, score in best.items()}


async def resolve_thumbnail_infos(
    db: AsyncSession,
    *,
    image_model: type,
    parent_field_name: str,
    parent_ids: list[str],
) -> dict[str, dict[str, Any]]:
    """解析每个 parent_id 的最佳缩略图信息（thumbnail + image_id）。"""
    if not parent_ids:
        return {}
    parent_field = getattr(image_model, parent_field_name)
    stmt = select(image_model).where(parent_field.in_(parent_ids), image_model.file_id.is_not(None))
    rows = (await db.execute(stmt)).scalars().all()
    best: dict[str, tuple[int, int, int, int, str]] = {}
    for row in rows:
        file_id = row.file_id
        if not file_id:
            continue
        parent_id = getattr(row, parent_field_name)
        created_ts = int(row.created_at.timestamp()) if row.created_at else -1
        image_id = int(row.id)
        score3 = (2 if row.is_primary else (1 if row.view_angle == AssetViewAngle.front else 0), created_ts, image_id)
        current = best.get(parent_id)
        if current is None or score3 > current[:3]:
            best[parent_id] = (*score3, image_id, file_id)

    return {
        parent_id: {
            "image_id": info[3],
            "file_id": info[4],
            "thumbnail": download_url(info[4]),
        }
        for parent_id, info in best.items()
    }


async def actor_portrait_summary(db, actor_ids: list[str]) -> dict[str, dict[str, Any]]:
    """列表只统计有权读取且原件仍完整的成员。失效主图保留占位，不推选其他成员。"""
    summary = {key: {"portrait_count": 0, "thumbnail": "", "portrait_unavailable": False} for key in actor_ids}
    if not actor_ids:
        return summary
    files = select(FileItem).where(
        await file_condition(db), FileItem.type == "image", FileItem.deleted_at.is_(None),
        FileItem.delete_requested_at.is_(None), FileItem.is_project_cover.is_(False),
    ).subquery()
    stmt = select(ActorImage.actor_id, ActorImage.is_primary, files.c.id,
                  files.c.storage_key, files.c.size_bytes).outerjoin(files, files.c.id == ActorImage.file_id).where(
        ActorImage.actor_id.in_(actor_ids), ActorImage.file_id.is_not(None),
    )
    for actor_id, primary, file_id, key, size in await db.execute(stmt):
        row = summary[actor_id]
        try:
            valid = file_id and size and (await db.access.storage.get_file_info(key=key)).size == size
        except StorageFailure:
            valid = False
        if valid:
            row["portrait_count"] += 1
            if primary:
                row["thumbnail"] = download_url(file_id)
        else:
            row["portrait_unavailable"] = True
    return summary
