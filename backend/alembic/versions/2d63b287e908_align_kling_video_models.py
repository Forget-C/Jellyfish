"""Align saved Kling 3.0 video declarations with the current adapter."""

from alembic import op
import sqlalchemy as sa

revision = "2d63b287e908"
down_revision = "3a991ce487f4"
branch_labels = None
depends_on = None

_MODE_RESOLUTIONS = {
    "kling-3.0": {
        "text_to_video": ("720p", "1080p", "4k"),
        "first_frame": ("720p", "1080p", "4k"),
        "first_last_frames": ("720p", "1080p", "4k"),
    },
    "kling-3.0-turbo": {
        "text_to_video": ("720p", "1080p"),
        "first_frame": ("720p", "1080p"),
    },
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
        sa.select(models.c.id, sa.func.lower(sa.func.trim(models.c.name)).label("name"), models.c.capability_profile)
        .join(providers, models.c.provider_id == providers.c.id)
        .where(providers.c.provider_key == "kling", models.c.category == "video",
               sa.func.lower(sa.func.trim(models.c.name)).in_(_MODE_RESOLUTIONS))
        .with_for_update()
    ).all()
    for row in rows:
        profile = dict(row.capability_profile or {})
        modes = {name: dict(rule) for name, rule in profile.get("video_modes", {}).items()}
        turbo = row.name == "kling-3.0-turbo"
        for name, resolutions in _MODE_RESOLUTIONS[row.name].items():
            rule = modes.setdefault(name, {})
            rule.setdefault("supported", True)
            if not rule.get("duration_by_resolution"):
                rule["duration_by_resolution"] = {
                    resolution: {"min_seconds": 3, "max_seconds": 15} for resolution in resolutions
                }
            if turbo and name == "first_frame":
                rule["native_audio_output"] = True
            if not turbo and name == "text_to_video":
                rule["audio_switch"] = True
        unsupported = ("key_frames", "first_last_frames", "subject_reference") if turbo else ("key_frames",)
        for name in unsupported:
            if name in modes:
                modes[name]["supported"] = False
        if turbo and modes["first_frame"]["supported"]:
            profile["image_inputs"] = True
        profile["video_modes"] = modes
        if profile != row.capability_profile:
            db.execute(models.update().where(models.c.id == row.id).values(capability_profile=profile))


def downgrade() -> None:
    # The previous adapter already intersects saved declarations with its supported modes.
    # Keep declarations so a downgrade does not erase administrator edits.
    pass
