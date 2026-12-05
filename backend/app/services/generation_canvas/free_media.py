"""Free canvas media with persisted upload, generation, or processing evidence."""
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.generation_canvas import GenerationCanvas
from app.models.studio import FileItem, FileUsage
from app.models.types import FileType
from app.services.generation_canvas.file_upload import CANVAS_MCP_UPLOAD_PREFIX, CANVAS_MCP_UPLOAD_USAGE
from app.services.studio.file_scope import project_private_file_query


def _selectable_media():
    """Resolve trusted media origins before paging, independent of current content cards."""
    origin = or_(
        and_(FileUsage.usage_kind == CANVAS_MCP_UPLOAD_USAGE, FileUsage.source_ref == GenerationCanvas.id,
             FileItem.storage_key.startswith(CANVAS_MCP_UPLOAD_PREFIX, autoescape=True)),
        and_(FileUsage.usage_kind == 'canvas_history', FileUsage.source_ref.startswith(GenerationCanvas.id + ':')),
        and_(FileUsage.usage_kind == 'generation_upload',
             or_(*(FileUsage.source_ref.startswith(GenerationCanvas.id + ':' + source + ':')
                   for source in ('media', 'processor', 'frame')))),
    )
    origins = (
        select(FileUsage.file_id, func.min(GenerationCanvas.id).label('canvas_id'))
        .select_from(FileUsage).join(FileItem, FileUsage.file_id == FileItem.id)
        .join(GenerationCanvas, origin)
        .where(FileUsage.project_id.is_(None), GenerationCanvas.kind == 'free', GenerationCanvas.project_id.is_(None))
        .group_by(FileUsage.file_id).subquery()
    )
    private = project_private_file_query()
    return select(FileItem, origins.c.canvas_id).join(origins, origins.c.file_id == FileItem.id).where(
        FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None),
        FileItem.id.not_in(select(private.c.file_id)),
    )


async def list_free_canvas_media(db: AsyncSession, *, media_type: FileType | None,
                                 page: int, page_size: int) -> tuple[list[tuple[FileItem, str]], int]:
    """List available reusable files across all free canvases."""
    query = _selectable_media()
    if media_type is not None:
        query = query.where(FileItem.type == media_type)
    total = await db.scalar(query.with_only_columns(func.count()).select_from(FileItem))
    rows = await db.execute(query.order_by(FileItem.created_at.desc(), FileItem.id.desc())
                            .offset((page - 1) * page_size).limit(page_size))
    return [(file, canvas_id) for file, canvas_id in rows], total or 0


async def is_selectable_free_canvas_media(db: AsyncSession, file_id: str) -> bool:
    """Recheck the same scope on direct preview access."""
    query = _selectable_media().with_only_columns(FileItem.id).where(FileItem.id == file_id)
    return await db.scalar(query) is not None
