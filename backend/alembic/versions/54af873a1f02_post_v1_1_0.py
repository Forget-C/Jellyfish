"""Apply the final schema and data changes since Jellyfish v1.1.0."""

from typing import Any

import sqlalchemy as sa
from alembic import op
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession

from app.models.generation_canvas import CanvasCurrentOutput, CanvasRunNode, GenerationCanvas
from app.models.generation_canvas import CanvasResultSet
from app.models.studio import FileItem
from app.schemas.generation_canvas import CanvasResolvedOutput

revision = "54af873a1f02"
down_revision = "a9d237cc18e1"
branch_labels = None
depends_on = None

_HD = ("720p", "1080p")
_OMNI_RESOLUTIONS = (*_HD, "4k")
_LEGACY_REFERENCE_TIMES = {resolution: {"min_seconds": 5, "max_seconds": 15} for resolution in _HD}
_KLING_DESCRIPTIONS = {
    "kling-v3": ("Kling Image 3.0 Omni 图片生成", "Kling Image 3.0 图片生成"),
    "kling-3.0-turbo": ("Kling 3.0 Turbo 文生视频", "Kling 3.0 Turbo 文生和首帧图生视频"),
}


def upgrade() -> None:
    """Apply the final DDL before restoring result pointers and model declarations."""
    op.add_column("generation_canvases", sa.Column("frame_selections", sa.JSON(), nullable=True))
    op.add_column("generation_canvas_previews", sa.Column("capability_hashes", sa.JSON(), nullable=True))
    op.add_column("tasks", sa.Column("storyboard_interaction", sa.JSON(), nullable=True))
    op.add_column("tasks", sa.Column("event_cursor", sa.Integer(), server_default="0", nullable=False))
    op.add_column("tasks", sa.Column("public_text_field", sa.String(128), nullable=True))
    op.create_table(
        "task_events",
        sa.Column("task_id", sa.String(64), nullable=False),
        sa.Column("cursor", sa.Integer(), nullable=False),
        sa.Column("type", sa.String(64), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("task_id", "cursor"),
    )
    op.add_column("canvas_assistant_turns", sa.Column("tool_results", sa.JSON(), nullable=True))
    for table in ("canvas_assistant_sessions", "experiment_sessions"):
        op.add_column(table, sa.Column("compaction", sa.JSON(), nullable=True))
        op.add_column(table, sa.Column("conversation_generation", sa.Integer(), server_default="0", nullable=False))

    op.run_async(_restore_current_videos)
    _sync_kling_models()


async def _restore_current_videos(connection: AsyncConnection) -> None:
    """Fill missing video outputs using valid historical results."""
    async with AsyncSession(bind=connection) as db:
        published = sa.select(CanvasCurrentOutput.card_id).where(
            CanvasCurrentOutput.canvas_id == CanvasRunNode.canvas_id,
            CanvasCurrentOutput.card_id == CanvasRunNode.card_id,
        ).exists()
        canvases = await db.execute(sa.select(GenerationCanvas.id, GenerationCanvas.project_id)
            .join(CanvasRunNode, CanvasRunNode.canvas_id == GenerationCanvas.id)
            .where(CanvasRunNode.status == "succeeded", CanvasRunNode.result_set_id.is_not(None), ~published)
            .distinct().order_by(GenerationCanvas.id))
        for canvas_id, project_id in canvases:
            await _restore_video_outputs(db, canvas_id, project_id)
        await db.commit()


async def _restore_video_outputs(db, canvas_id, project_id):
    """与保存及新视频发布使用同一画布锁；仅填空位，重复执行返回零。"""
    # 该修订早于租户字段，仅用当时已有列。不能经当前业务会话补造身份或受理新任务。
    document = await db.scalar(sa.select(GenerationCanvas.document).where(
        GenerationCanvas.id == canvas_id, GenerationCanvas.project_id == project_id).with_for_update())
    missing = {card['id'] for card in document['cards'] if card['type'] == 'model.video'}
    missing.difference_update(await db.scalars(sa.select(CanvasCurrentOutput.card_id).where(
        CanvasCurrentOutput.canvas_id == canvas_id)))
    if not missing:
        return 0
    # 每卡同一时刻最多运行一个节点。只排序轻量身份，避免 MySQL 排序大 JSON。
    candidates = await db.execute(sa.select(CanvasRunNode.card_id, CanvasRunNode.result_set_id, CanvasRunNode.id)
        .where(CanvasRunNode.canvas_id == canvas_id,
            CanvasRunNode.card_id.in_(missing), CanvasRunNode.status == 'succeeded', CanvasRunNode.result_set_id.is_not(None))
        .order_by(CanvasRunNode.execution_snapshot['admitted_cursor'].as_integer().desc()))
    restored = 0
    for card_id, result_id, node_id in candidates:
        if card_id not in missing:
            continue
        result = await db.get(CanvasResultSet, result_id)
        if not result or (result.canvas_id, result.card_id, result.node_id) != (canvas_id, card_id, node_id):
            continue
        if len(result.outputs) != 1:
            continue
        video = CanvasResolvedOutput.model_validate(result.outputs[0])
        if not video.available or video.modality != 'video' or not video.file_id:
            continue
        if await db.scalar(sa.select(FileItem.id).where(
            FileItem.id == video.file_id, FileItem.type == 'video', FileItem.deleted_at.is_(None),
            FileItem.delete_requested_at.is_(None), FileItem.is_project_cover.is_(False),
        )):
            db.add(CanvasCurrentOutput(canvas_id=canvas_id, card_id=card_id, result_set_id=result_id))
            missing.remove(card_id)
            restored += 1
    if restored:
        await db.flush()
    return restored


def _duration_ranges(resolutions: tuple[str, ...]) -> dict[str, dict[str, int]]:
    return {resolution: {"min_seconds": 3, "max_seconds": 15} for resolution in resolutions}


def _sync_kling_models() -> None:
    """Write each affected Kling record's final capability declaration and description together."""
    models = sa.table(
        "models", sa.column("id", sa.String), sa.column("name", sa.String),
        sa.column("category", sa.String), sa.column("provider_id", sa.String),
        sa.column("description", sa.String), sa.column("capability_profile", sa.JSON(none_as_null=True)),
    )
    providers = sa.table("providers", sa.column("id", sa.String), sa.column("provider_key", sa.String))
    name = sa.func.lower(sa.func.trim(models.c.name))
    replacement = sa.case(*(
        (sa.and_(name == model_name, models.c.description == previous), updated)
        for model_name, (previous, updated) in _KLING_DESCRIPTIONS.items()
    )).label("replacement_description")
    db = op.get_bind()
    rows = db.execute(
        sa.select(models.c.id, name.label("name"), models.c.category, replacement, models.c.capability_profile)
        .join(providers, providers.c.id == models.c.provider_id)
        .where(providers.c.provider_key == "kling", sa.or_(
            sa.and_(models.c.category == "video", name.in_(("kling-3.0", "kling-3.0-turbo"))),
            sa.and_(models.c.category == "image", name == "kling-v3"),
        ))
        .with_for_update()
    ).all()
    for row in rows:
        updates: dict[str, object] = {}
        if row.category == "video":
            profile = _kling_video_profile(row.capability_profile, turbo=row.name == "kling-3.0-turbo")
            if profile != row.capability_profile:
                updates["capability_profile"] = profile
        if row.replacement_description is not None:
            updates["description"] = row.replacement_description
        if updates:
            db.execute(models.update().where(models.c.id == row.id).values(**updates))


def _kling_video_profile(saved: dict[str, Any] | None, *, turbo: bool) -> dict[str, Any]:
    """Update standard defaults and recognized old presets while retaining admin overrides."""
    profile = dict(saved or {})
    modes = {name: dict(rule) for name, rule in profile.get("video_modes", {}).items()}
    standard_modes = ("text_to_video", "first_frame") if turbo else ("text_to_video", "first_frame", "first_last_frames")
    for name in standard_modes:
        rule = modes.setdefault(name, {})
        rule.setdefault("supported", True)
        if not rule.get("duration_by_resolution"):
            rule["duration_by_resolution"] = _duration_ranges(_HD if turbo else _OMNI_RESOLUTIONS)
    if turbo:
        modes["first_frame"]["native_audio_output"] = True
        if modes["first_frame"]["supported"]:
            profile["image_inputs"] = True
    else:
        modes["text_to_video"]["audio_switch"] = True
        for name in ("subject_reference", "reference_images"):
            rule = modes.get(name, {})
            if rule.get("duration_by_resolution") == _LEGACY_REFERENCE_TIMES:
                rule["duration_by_resolution"] = _duration_ranges(_OMNI_RESOLUTIONS)

    unsupported = ("key_frames", "first_last_frames", "subject_reference") if turbo else ("key_frames",)
    for name in unsupported:
        if name in modes:
            modes[name]["supported"] = False
    profile["video_modes"] = modes
    return profile


def downgrade() -> None:
    """Remove the added schema while retaining restored video pointers and model declarations."""
    for table in ("experiment_sessions", "canvas_assistant_sessions"):
        op.drop_column(table, "conversation_generation")
        op.drop_column(table, "compaction")
    op.drop_column("canvas_assistant_turns", "tool_results")
    op.drop_table("task_events")
    op.drop_column("tasks", "public_text_field")
    op.drop_column("tasks", "event_cursor")
    op.drop_column("tasks", "storyboard_interaction")
    op.drop_column("generation_canvas_previews", "capability_hashes")
    op.drop_column("generation_canvases", "frame_selections")
