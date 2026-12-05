"""Expose free canvas media history and original downloads."""
from typing import Annotated

from mcp.server.fastmcp import Context, FastMCP
from pydantic import Field

from app.canvas_mcp.tools import CanvasRef, canvas_session
from app.models.types import FileType
from app.schemas.canvas_files import CanvasFileExportReady, CanvasFileId, CanvasFilePage, CanvasFileUsageFilter
from app.services.generation_canvas.file_export import CANVAS_EXPORT_EXPIRY_SECONDS, prepare_canvas_export
from app.services.generation_canvas.files import list_canvas_files


class CanvasMcpExportReady(CanvasFileExportReady):
    """A one-use HTTP download path relative to the Jellyfish server origin."""

    expires_in_seconds: int = CANVAS_EXPORT_EXPIRY_SECONDS


def register(server: FastMCP) -> None:
    """Register scoped file history and export tools."""

    @server.tool()
    async def canvas_list_files(
        canvas_ref: CanvasRef,
        media_type: FileType | None = None,
        source_card_id: Annotated[str, Field(max_length=64)] | None = None,
        usage_status: CanvasFileUsageFilter | None = None,
        page: Annotated[int, Field(ge=1)] = 1,
        page_size: Annotated[int, Field(ge=1, le=100)] = 24,
    ) -> CanvasFilePage:
        """List current and historical media produced by this free canvas, with sources and uses."""
        async with canvas_session() as db:
            return await list_canvas_files(
                db, '', canvas_ref.canvas_id, media_type=media_type, source_card_id=source_card_id,
                usage_status=usage_status, page=page, page_size=page_size,
            )

    @server.tool()
    async def canvas_export_files(
        canvas_ref: CanvasRef, file_ids: Annotated[list[CanvasFileId], Field(min_length=1)],
        ctx: Context,
    ) -> CanvasMcpExportReady:
        """Prepare a single original or a ZIP. GET the returned path once before it expires.
        Prepare the export again if the download was interrupted or expired.
        """
        async with canvas_session() as db:
            download_id = await prepare_canvas_export(db, '', canvas_ref.canvas_id, file_ids)
        request = ctx.request_context.request
        path = request.url_for('download_canvas_files', canvas_id=canvas_ref.canvas_id, download_id=download_id).path
        return CanvasMcpExportReady(download_path=path)
