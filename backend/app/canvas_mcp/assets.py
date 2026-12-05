"""Browse the shared asset library for free canvas references."""
from typing import Annotated, Literal

from mcp.server.fastmcp import Context, FastMCP
from pydantic import BaseModel, ConfigDict, Field

from app.canvas_mcp.files import MEDIA_PREVIEW_NAME
from app.canvas_mcp.tools import CanvasRef, Identity, canvas_session
from app.models.studio import AssetViewAngle, ProjectStyle, ProjectVisualStyle
from app.schemas.common import PaginatedData, paginated_response
from app.schemas.studio.asset_fields import ActorFields, CostumeFields, PropFields, SceneFields
from app.schemas.studio.image_sources import ImageSourceRequest, UploadedAssetImage
from app.services.generation_canvas.shared_asset_sources import require_shared_asset_image_sources
from app.services.studio.entity_crud import create_entity, get_entity, list_entities_paginated
from app.services.studio.image_sources import create_image_source
from app.services.studio.shared_assets import (
    SharedAssetKind, SharedAssetRead, require_shared_asset, shared_asset_images, shared_asset_view,
)


class SharedAssetSettings(BaseModel):
    """Creation fields common to all shared asset categories."""

    model_config = ConfigDict(extra='forbid')

    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=255)
    tags: list[str] = Field(default_factory=list)
    view_count: int = Field(default=1, ge=1)
    style: ProjectStyle = ProjectStyle.real_people_city
    visual_style: ProjectVisualStyle = ProjectVisualStyle.live_action


class SharedActorSettings(ActorFields, SharedAssetSettings):
    kind: Literal['actor']


class SharedSceneSettings(SceneFields, SharedAssetSettings):
    kind: Literal['scene']


class SharedPropSettings(PropFields, SharedAssetSettings):
    kind: Literal['prop']


class SharedCostumeSettings(CostumeFields, SharedAssetSettings):
    kind: Literal['costume']


SharedAssetSettingsCreate = Annotated[
    SharedActorSettings | SharedSceneSettings | SharedPropSettings | SharedCostumeSettings,
    Field(discriminator='kind'),
]


class SharedAssetImageRead(BaseModel):
    """One selectable image and its preview download path relative to the server origin."""

    id: int
    file_id: str
    view_angle: AssetViewAngle
    is_primary: bool
    is_view_default: bool
    preview_path: str


class SharedAssetImageSource(UploadedAssetImage):
    """A shared asset member or an original from an explicitly identified free canvas."""

    canvas_ref: CanvasRef | None = None


class SharedAssetImagesCreate(BaseModel):
    """Create an independent shared asset using an ordered set of selected images."""

    model_config = ConfigDict(extra='forbid')

    kind: SharedAssetKind
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=255, pattern=r'\S')
    images: list[SharedAssetImageSource] = Field(min_length=1)


def register(server: FastMCP) -> None:
    """Register shared asset discovery, settings creation and image selection tools."""

    @server.tool()
    async def shared_asset_create_from_settings(command: SharedAssetSettingsCreate) -> SharedAssetRead:
        """Create a new shared asset from the settings for its category."""
        async with canvas_session() as db:
            asset = await create_entity(db, entity_type=command.kind, body=command.model_dump(exclude={'kind'}))
        return shared_asset_view(command.kind, asset)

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
        """List available member images. Preview with the MCP bearer token or use the file in a free canvas."""
        async with canvas_session() as db:
            images = await shared_asset_images(db, kind, asset_id)
        request = ctx.request_context.request
        start = (page - 1) * page_size
        items = [
            SharedAssetImageRead(
                id=image.id, file_id=image.file_id, view_angle=image.view_angle,
                is_primary=image.is_primary, is_view_default=image.is_view_default,
                preview_path=request.url_for(MEDIA_PREVIEW_NAME, file_id=image.file_id).path,
            )
            for image in images[start:start + page_size]
        ]
        return paginated_response(items, page=page, page_size=page_size, total=len(images)).data

    @server.tool()
    async def shared_asset_create_from_images(command: SharedAssetImagesCreate) -> SharedAssetRead:
        """Create a shared asset using exact image files. Provide a free canvas reference for its originals."""
        request = ImageSourceRequest(
            id=command.id, name=command.name,
            images=[UploadedAssetImage(file_id=image.file_id, view_angle=image.view_angle) for image in command.images],
        )
        async with canvas_session() as db:
            await require_shared_asset_image_sources(db, [
                (image.file_id, image.canvas_ref.canvas_id if image.canvas_ref else None) for image in command.images
            ])
            asset = await create_image_source(db, entity_type=command.kind, request=request)
        return shared_asset_view(command.kind, asset)
