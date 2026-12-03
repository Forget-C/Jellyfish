"""Restore missing current videos from successful canvas runs."""

from alembic import op
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.generation_canvas import CanvasCurrentOutput, CanvasRunNode, GenerationCanvas
from app.services.generation_canvas.video_recovery import restore_video_outputs

revision = '3a991ce487f4'
down_revision = '4d2bd722ece0'
branch_labels = None
depends_on = None


async def _restore(connection):
    async with AsyncSession(bind=connection) as db:
        published = select(CanvasCurrentOutput.card_id).where(
            CanvasCurrentOutput.canvas_id == CanvasRunNode.canvas_id,
            CanvasCurrentOutput.card_id == CanvasRunNode.card_id).exists()
        canvases = await db.execute(select(GenerationCanvas.id, GenerationCanvas.project_id)
            .join(CanvasRunNode, CanvasRunNode.canvas_id == GenerationCanvas.id)
            .where(CanvasRunNode.status == 'succeeded', CanvasRunNode.result_set_id.is_not(None), ~published)
            .distinct().order_by(GenerationCanvas.id))
        for canvas_id, project_id in canvases:
            await restore_video_outputs(db, canvas_id, project_id)
        await db.commit()


def upgrade():
    op.run_async(_restore)


def downgrade():
    """保留用户当前正在使用的视频。"""
