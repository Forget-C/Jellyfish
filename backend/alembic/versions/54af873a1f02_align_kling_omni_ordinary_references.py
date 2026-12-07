"""Align saved Kling 3.0 Omni ordinary reference settings with the current API."""

from alembic import op
import sqlalchemy as sa

revision = "54af873a1f02"
down_revision = "47b2e5fc132a"
branch_labels = None
depends_on = None

_OLD_RANGES = {
    resolution: {"min_seconds": 5, "max_seconds": 15} for resolution in ("720p", "1080p")
}
_NEW_RANGES = {
    resolution: {"min_seconds": 3, "max_seconds": 15} for resolution in ("720p", "1080p", "4k")
}


def upgrade() -> None:
    models = sa.table(
        "models", sa.column("id", sa.String), sa.column("name", sa.String),
        sa.column("category", sa.String), sa.column("provider_id", sa.String),
        sa.column("capability_profile", sa.JSON(none_as_null=True)),
    )
    providers = sa.table("providers", sa.column("id", sa.String), sa.column("provider_key", sa.String))
    db = op.get_bind()
    rows = db.execute(
        sa.select(models.c.id, models.c.capability_profile)
        .join(providers, models.c.provider_id == providers.c.id)
        .where(providers.c.provider_key == "kling", models.c.category == "video",
               sa.func.lower(sa.func.trim(models.c.name)) == "kling-3.0")
        .with_for_update()
    )
    for row in rows:
        profile = row.capability_profile or {}
        modes = profile.get("video_modes", {})
        ordinary = modes.get("reference_images", {})
        if ordinary.get("duration_by_resolution") != _OLD_RANGES:
            continue
        updated = {**profile, "video_modes": {
            **modes, "reference_images": {**ordinary, "duration_by_resolution": _NEW_RANGES},
        }}
        db.execute(models.update().where(models.c.id == row.id).values(capability_profile=updated))


def downgrade() -> None:
    # Preserve any declarations edited after upgrade.
    pass
