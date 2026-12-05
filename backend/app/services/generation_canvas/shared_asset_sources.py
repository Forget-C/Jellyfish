"""Validate concrete original files for shared assets created from free canvas media."""
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.studio import FileItem, FileUsage
from app.services.generation_canvas.files import canvas_file_origins
from app.services.generation_canvas.store import CanvasStore
from app.services.studio.file_scope import mcp_upload_origin
from app.services.studio.files import require_available_file
from app.services.studio.shared_assets import has_shared_image_membership


async def _is_canvas_upload(db: AsyncSession, canvas_id: str, file_id: str) -> bool:
    return await db.scalar(select(FileUsage.id).join(FileItem, FileItem.id == FileUsage.file_id).where(
        FileUsage.file_id == file_id, mcp_upload_origin(canvas_id),
    ).limit(1)) is not None


async def require_shared_asset_image_sources(db: AsyncSession, images: list[tuple[str, str | None]]) -> None:
    """Admit available shared members or recorded originals of a supplied free canvas for an MCP session."""
    origins = {}
    for index, (file_id, canvas_id) in sorted(enumerate(images), key=lambda item: item[1][0]):
        try:
            await require_available_file(db, file_id=file_id, expected_type='image')
            if canvas_id is None:
                allowed = await has_shared_image_membership(db, file_id)
            else:
                if canvas_id not in origins:
                    canvas = await CanvasStore(db, None).get(canvas_id)
                    origins[canvas_id] = await canvas_file_origins(db, canvas)
                allowed = file_id in origins[canvas_id] or await _is_canvas_upload(db, canvas_id, file_id)
            if not allowed:
                raise HTTPException(422, 'Image has no eligible source')
        except HTTPException as error:
            raise HTTPException(error.status_code, {'path': ['images', index], 'message': error.detail}) from error
