"""Read shared asset records and images without exposing project originals."""
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import select, union
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.studio import ProjectStyle, ProjectVisualStyle
from app.schemas.studio.asset_fields import ActorFields, CostumeFields, PropFields, SceneFields
from app.services.studio.entity_specs import entity_spec
from app.services.studio.file_scope import project_private_file_ids
from app.services.studio.image_sources import source_images


SharedAssetKind = Literal['actor', 'scene', 'prop', 'costume']

_SETTINGS = {'actor': ActorFields, 'scene': SceneFields, 'prop': PropFields, 'costume': CostumeFields}


class SharedAssetRead(BaseModel):
    """Public settings and identity of one shared asset."""

    kind: SharedAssetKind
    id: str
    name: str
    description: str
    settings: dict[str, str | None]
    tags: list[str]
    style: ProjectStyle | None
    visual_style: ProjectVisualStyle | None


def shared_asset_view(kind: SharedAssetKind, asset: dict) -> SharedAssetRead:
    """Project the public fields from Studio's asset contract."""
    return SharedAssetRead(
        kind=kind, id=asset['id'], name=asset['name'], description=asset['description'],
        settings={key: asset.get(key) for key in _SETTINGS[kind].model_fields},
        tags=asset['tags'], style=asset['style'], visual_style=asset['visual_style'],
    )


async def require_shared_asset(db: AsyncSession, kind: SharedAssetKind, asset_id: str) -> None:
    """Verify the resource itself belongs to the library before expanding its details."""
    model = entity_spec(kind).model
    found = await db.scalar(select(model.id).where(model.id == asset_id, model.project_id.is_(None)))
    if found is None:
        raise HTTPException(404, 'Shared asset not found')


async def shared_asset_images(db: AsyncSession, kind: SharedAssetKind, asset_id: str):
    """Read available image members without resolving project-private files."""
    await require_shared_asset(db, kind, asset_id)
    images = await source_images(db, entity_spec(kind), asset_id)
    private = set()
    for offset in range(0, len(images), 1000):
        private.update(await project_private_file_ids(db, [image.file_id for image in images[offset:offset + 1000]]))
    return [image for image in images if image.file_id not in private]


async def has_shared_image_membership(db: AsyncSession, file_id: str) -> bool:
    """Check current shared membership by file identity without loading asset settings."""
    candidates = []
    for kind in ('actor', 'scene', 'prop', 'costume'):
        spec = entity_spec(kind)
        image = spec.image_model
        candidates.append(select(image.file_id).join(spec.model, spec.model.id == getattr(image, spec.id_field))
                          .where(image.file_id == file_id, spec.model.project_id.is_(None)))
    return await db.scalar(union(*candidates)) is not None
