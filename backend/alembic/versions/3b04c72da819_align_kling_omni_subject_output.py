"""Align saved Kling 3.0 Omni subject output ranges with the current API."""

from alembic import op
import sqlalchemy as sa

revision = "3b04c72da819"
down_revision = "2d63b287e908"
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
        subject = modes.get("subject_reference", {})
        if subject.get("duration_by_resolution") != _OLD_RANGES:
            continue
        updated = {**profile, "video_modes": {
            **modes, "subject_reference": {**subject, "duration_by_resolution": _NEW_RANGES},
        }}
        db.execute(models.update().where(models.c.id == row.id).values(capability_profile=updated))


def downgrade() -> None:
    # Preserve any declarations edited after upgrade.
    pass
