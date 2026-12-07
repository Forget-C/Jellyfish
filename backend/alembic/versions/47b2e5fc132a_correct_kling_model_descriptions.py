"""Correct known stale Kling Image 3.0 and Turbo model descriptions."""

from alembic import op
import sqlalchemy as sa

revision = "47b2e5fc132a"
down_revision = "3b04c72da819"
branch_labels = None
depends_on = None


def upgrade() -> None:
    models = sa.table(
        "models", sa.column("name", sa.String), sa.column("category", sa.String),
        sa.column("provider_id", sa.String), sa.column("description", sa.String),
    )
    providers = sa.table("providers", sa.column("id", sa.String), sa.column("provider_key", sa.String))
    kling_providers = sa.select(providers.c.id).where(providers.c.provider_key == "kling")
    db = op.get_bind()
    descriptions = (
        ("kling-v3", "image", "Kling Image 3.0 Omni 图片生成", "Kling Image 3.0 图片生成"),
        ("kling-3.0-turbo", "video", "Kling 3.0 Turbo 文生视频", "Kling 3.0 Turbo 文生和首帧图生视频"),
    )
    for model, category, previous, updated in descriptions:
        db.execute(models.update().where(
            models.c.provider_id.in_(kling_providers),
            sa.func.lower(sa.func.trim(models.c.name)) == model,
            models.c.category == category,
            models.c.description == previous,
        ).values(description=updated))


def downgrade() -> None:
    # Keep corrected descriptions and preserve any edits made after upgrade.
    pass
