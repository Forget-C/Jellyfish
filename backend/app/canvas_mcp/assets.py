"""Browse the shared asset library for free canvas references."""
from typing import Annotated

from mcp.server.fastmcp import Context, FastMCP
from pydantic import BaseModel, Field

from app.canvas_mcp.tools import Identity, canvas_session
from app.models.studio import AssetViewAngle
from app.schemas.common import PaginatedData, paginated_response
from app.services.studio.entity_crud import get_entity, list_entities_paginated
from app.services.studio.shared_assets import (
    SharedAssetKind, SharedAssetRead, require_shared_asset, shared_asset_images, shared_asset_view,
)


class SharedAssetImageRead(BaseModel):
    """One selectable image and its preview download path relative to the server origin."""

    id: int
    file_id: str
    view_angle: AssetViewAngle
    is_primary: bool
    is_view_default: bool
    preview_path: str


def register(server: FastMCP) -> None:
    """Register shared asset discovery and image selection tools."""

    @server.tool()
    async def shared_asset_list(
        kind: SharedAssetKind,
        q: Annotated[str, Field(max_length=255)] = '',
        page: Annotated[int, Field(ge=1)] = 1,
        page_size: Annotated[int, Field(ge=1, le=100)] = 24,
    ) -> PaginatedData[SharedAssetRead]:
        """Search the shared asset library by category and keyword."""
        async with canvas_session() as db:
            assets, total = await list_entities_paginated(
                db, entity_type=kind, q=q, style=None, visual_style=None, order=None,
                is_desc=True, page=page, page_size=page_size,
            )
        items = [shared_asset_view(kind, asset) for asset in assets]
        return paginated_response(items, page=page, page_size=page_size, total=total).data

    @server.tool()
    async def shared_asset_read(kind: SharedAssetKind, asset_id: Identity) -> SharedAssetRead:
        """Read the public settings of one shared asset by category and ID."""
        async with canvas_session() as db:
            await require_shared_asset(db, kind, asset_id)
            asset = await get_entity(db, entity_type=kind, entity_id=asset_id)
        return shared_asset_view(kind, asset)

    @server.tool()
    async def shared_asset_list_images(
        kind: SharedAssetKind,
        asset_id: Identity,
        ctx: Context,
        page: Annotated[int, Field(ge=1)] = 1,
        page_size: Annotated[int, Field(ge=1, le=100)] = 24,
    ) -> PaginatedData[SharedAssetImageRead]:
        """List available member images. GET a preview path or save its file ID in a free canvas image card."""
        async with canvas_session() as db:
            images = await shared_asset_images(db, kind, asset_id)
        request = ctx.request_context.request
        start = (page - 1) * page_size
        items = [
            SharedAssetImageRead(
                id=image.id, file_id=image.file_id, view_angle=image.view_angle,
                is_primary=image.is_primary, is_view_default=image.is_view_default,
                preview_path=request.url_for('download_file_api', file_id=image.file_id).path,
            )
            for image in images[start:start + page_size]
        ]
        return paginated_response(items, page=page, page_size=page_size, total=len(images)).data
