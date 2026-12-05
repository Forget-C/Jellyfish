"""Validate concrete original files for shared assets created from free canvas media."""
from fastapi import HTTPException
from sqlalchemy import select, union
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.studio import FileUsage
from app.services.generation_canvas.file_upload import CANVAS_MCP_UPLOAD_PREFIX, CANVAS_MCP_UPLOAD_USAGE
from app.services.generation_canvas.files import canvas_file_origins
from app.services.generation_canvas.store import CanvasStore
from app.services.studio.entity_specs import entity_spec
from app.services.studio.files import require_available_file


async def _is_shared_member(db: AsyncSession, file_id: str) -> bool:
    candidates = []
    for kind in ('actor', 'scene', 'prop', 'costume'):
        spec = entity_spec(kind)
        image = spec.image_model
        candidates.append(select(image.file_id).join(spec.model, spec.model.id == getattr(image, spec.id_field))
                          .where(image.file_id == file_id, spec.model.project_id.is_(None)))
    return await db.scalar(union(*candidates)) is not None


async def _is_canvas_upload(db: AsyncSession, canvas_id: str, file) -> bool:
    if not file.storage_key.startswith(f'{CANVAS_MCP_UPLOAD_PREFIX}{canvas_id}/{file.id}/'):
        return False
    return await db.scalar(select(FileUsage.id).where(
        FileUsage.file_id == file.id, FileUsage.project_id.is_(None),
        FileUsage.usage_kind == CANVAS_MCP_UPLOAD_USAGE, FileUsage.source_ref == canvas_id,
    ).limit(1)) is not None


async def require_shared_asset_image_sources(db: AsyncSession, images: list[tuple[str, str | None]]) -> None:
    """Admit available shared members or recorded originals of a supplied free canvas for an MCP session."""
    origins = {}
    for index, (file_id, canvas_id) in sorted(enumerate(images), key=lambda item: item[1][0]):
        try:
            file = await require_available_file(db, file_id=file_id, expected_type='image')
            if canvas_id is None:
                allowed = await _is_shared_member(db, file_id)
            else:
                if canvas_id not in origins:
                    canvas = await CanvasStore(db, None).get(canvas_id)
                    origins[canvas_id] = await canvas_file_origins(db, canvas)
                allowed = file_id in origins[canvas_id] or await _is_canvas_upload(db, canvas_id, file)
            if not allowed:
                raise HTTPException(422, 'Image has no eligible source')
        except HTTPException as error:
            raise HTTPException(error.status_code, {'path': ['images', index], 'message': error.detail}) from error
