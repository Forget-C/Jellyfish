"""Expose free canvas media history and original downloads."""
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import HTTPException

from mcp.server.fastmcp import Context, FastMCP
from pydantic import BaseModel, Field
from starlette.requests import Request

from app.api.identity import current_principal, get_identity_provider
from app.api.permissions import get_permission_policy
from app.api.v1.routes.studio.files import file_download_response
from app.core.tenant_access import TenantAccess
from app.canvas_mcp.tools import CanvasRef, canvas_session
from app.dependencies import get_db
from app.models.types import FileType
from app.schemas.canvas_files import CanvasFileExportReady, CanvasFileId, CanvasFilePage, CanvasFileUsageFilter
from app.services.generation_canvas.file_export import CANVAS_EXPORT_EXPIRY_SECONDS, prepare_canvas_export
from app.schemas.common import PaginatedData, paginated_response
from app.services.generation_canvas.files import list_canvas_files
from app.services.generation_canvas.free_media import is_selectable_free_canvas_media, list_free_canvas_media
from app.services.studio.file_scope import FREE_CANVAS_MCP
from app.services.studio.files import require_available_file
from app.services.studio.shared_assets import has_shared_image_membership


MEDIA_PREVIEW_PATH = '/mcp/media/{file_id}'
MEDIA_PREVIEW_NAME = 'canvas_mcp_media_preview'


class FreeCanvasMediaRead(BaseModel):
    """Available media and its authenticated preview URL."""

    file_id: str
    name: str
    media_type: FileType
    source_canvas_ref: CanvasRef
    preview_path: str


async def preview_media(request: Request):
    """Serve the current file selection scope using ordinary HTTP media ranges."""
    file_id = request.path_params['file_id']
    async with asynccontextmanager(get_db)() as db:
        if not await is_selectable_free_canvas_media(db, file_id):
            if not await has_shared_image_membership(db, file_id):
                raise HTTPException(404, 'Canvas media not found')
            db.info[FREE_CANVAS_MCP] = True
            await require_available_file(db, file_id=file_id, expected_type='image', lock=False)
        response = await file_download_response(db, file_id, request.headers.get('range'), inline=True)
    response.headers['Cache-Control'] = 'private, no-store'
    return response


class CanvasMcpExportReady(CanvasFileExportReady):
    """One-use HTTP download URL and its path for existing clients."""

    download_url: str = Field(description='Complete HTTP URL. GET it directly to download the original or ZIP.')
    expires_in_seconds: int = CANVAS_EXPORT_EXPIRY_SECONDS


def register(server: FastMCP) -> None:
    """Register scoped file history and export tools."""

    @server.tool()
    async def canvas_list_media(
        ctx: Context,
        media_type: FileType | None = None,
        page: Annotated[int, Field(ge=1)] = 1,
        page_size: Annotated[int, Field(ge=1, le=100)] = 24,
    ) -> PaginatedData[FreeCanvasMediaRead]:
        """Find reusable free canvas uploads and outputs. Preview with the MCP bearer token.
        Save the selected file ID in a content card on any free canvas.
        """
        async with canvas_session() as db:
            files, total = await list_free_canvas_media(db, media_type=media_type, page=page, page_size=page_size)
        request = ctx.request_context.request
        items = [FreeCanvasMediaRead(
            file_id=file.id, name=file.name, media_type=file.type, source_canvas_ref=CanvasRef(canvas_id=canvas_id),
            preview_path=request.url_for(MEDIA_PREVIEW_NAME, file_id=file.id).path,
        ) for file, canvas_id in files]
        return paginated_response(items, page=page, page_size=page_size, total=total).data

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
        """Prepare a single original or a ZIP. GET download_url directly once before it expires.
        Prepare the export again if the download was interrupted or expired.
        """
        request = ctx.request_context.request
        async with canvas_session() as source:
            identities = get_identity_provider()
            principal = await current_principal(identities)
            access = TenantAccess(principal, source.bind, policy=get_permission_policy(), identity_provider=identities)
            async with access.session() as db:
                db.info[FREE_CANVAS_MCP] = True
                download_id = await prepare_canvas_export(
                    db, '', canvas_ref.canvas_id, file_ids, mcp_scope=request.state.mcp_export_scope,
                )
        url = request.url_for('download_canvas_files', canvas_id=canvas_ref.canvas_id, download_id=download_id)
        return CanvasMcpExportReady(download_path=url.path, download_url=str(url))
