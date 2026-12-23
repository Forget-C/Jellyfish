"""Expand ownership without changing historical attribution or request content."""

import logging

from alembic import op
import sqlalchemy as sa

revision = "ef72bbcb801a"
down_revision = "ea8a7c8ad015"
branch_labels = None
depends_on = None

ROOTS = (
    "projects", "actors", "scenes", "props", "costumes", "files", "generation_canvases",
    "canvas_assistant_previews", "approval_subjects", "experiment_sessions", "tasks",
    "providers", "model_settings", "prompt_templates", "chapter_save_receipts", "directing_actions",
)
OWNERS = ("generation_canvases", "experiment_sessions", "files")
INITIATORS = ("tasks", "chapter_save_receipts", "directing_actions", "approval_requests", "canvas_assistant_previews")


def _bindings():
    for name in (*ROOTS, "approval_requests"):
        values = {}
        if name in ROOTS:
            values["tenant_id"] = "default"
        if name in OWNERS:
            values["owner_user_id"] = "admin"
        if name in INITIATORS:
            values["initiator_user_id"] = "admin"
        yield name, values


# Frozen at ea8a7c8ad015. Do not silently skip a dropped foreign key during reflection.
FOREIGN_KEYS = {
    "actor_images": "actor_id file_id",
    "actors": "project_id prompt_template_id",
    "approval_decisions": "request_id",
    "approval_requests": "subject_id",
    "canvas_assistant_events": "canvas_id",
    "canvas_assistant_generations": "canvas_id source_id",
    "canvas_assistant_queue": "canvas_id",
    "canvas_assistant_sessions": "canvas_id",
    "canvas_assistant_turns": "canvas_id",
    "canvas_edit_approval_executions": "decision_id request_id",
    "canvas_edit_approval_snapshots": "request_id",
    "canvas_generation_approvals": "request_id",
    "chapter_history": "chapter_id",
    "chapter_save_receipts": "chapter_id",
    "chapters": "project_id",
    "character_images": "character_id file_id",
    "characters": "project_id",
    "costume_images": "costume_id file_id",
    "costumes": "project_id prompt_template_id",
    "directing_actions": "review_revision_id revision_id sequence_id task_id",
    "directing_active_cuts": "revision_id sequence_id",
    "directing_batch_items": "batch_id prompt_revision_id review_revision_id task_id",
    "directing_batches": "sequence_id",
    "directing_chapter_shooting_explanations": "chapter_id",
    "directing_cut_frames": "cut_revision_id file_id sequence_id take_id",
    "directing_cut_take_references": "revision_id take_id",
    "directing_division_commits": "chapter_id",
    "directing_division_heads": "chapter_id chapter_id revision_id",
    "directing_division_versions": "base_revision_id chapter_id source_revision_id source_task_id",
    "directing_project_styles": "parent_id project_id",
    "directing_repair_plans": "plan_revision_id repair_revision_id",
    "directing_revision_dependencies": "dependency_id revision_id",
    "directing_revisions": "parent_id sequence_id source_task_id",
    "directing_seam_reviews": "cut_revision_id left_frame_id right_frame_id sequence_id",
    "directing_sequences": "chapter_id",
    "directing_takes": "file_id output_ordinal plan_revision_id prompt_revision_id sequence_id task_id",
    "experiment_messages": "session_id",
    "experiment_session_events": "session_id",
    "file_usages": "chapter_id file_id project_id",
    "generation_canvas_check_reports": "canvas_id",
    "generation_canvas_current_outputs": "canvas_id result_set_id",
    "generation_canvas_event_heads": "canvas_id",
    "generation_canvas_events": "canvas_id",
    "generation_canvas_occupancies": "canvas_id node_id",
    "generation_canvas_previews": "canvas_id",
    "generation_canvas_result_sets": "canvas_id node_id",
    "generation_canvas_run_nodes": "canvas_id run_id",
    "generation_canvas_run_receipts": "canvas_id",
    "generation_canvas_runs": "canvas_id",
    "generation_canvas_save_receipts": "canvas_id",
    "generation_canvases": "project_id sequence_id",
    "model_capability_verifications": "model_id",
    "model_settings": "default_check_model_id default_image_model_id default_text_model_id default_video_model_id",
    "models": "provider_id",
    "project_actor_links": "actor_id chapter_id project_id",
    "project_costume_links": "chapter_id costume_id project_id",
    "project_prop_links": "chapter_id project_id prop_id",
    "project_scene_links": "chapter_id project_id scene_id",
    "projects": "cover_file_id",
    "prop_images": "file_id prop_id",
    "props": "project_id prompt_template_id",
    "scene_images": "file_id scene_id",
    "scenes": "project_id prompt_template_id",
    "story_changes": "project_id",
    "story_decisions": "project_id",
    "story_evidence": "project_id",
    "story_pending": "project_id",
    "story_relation_decisions": "project_id",
    "story_reviews": "project_id",
    "story_source_changes": "project_id",
    "storyboard_abandonments": "chapter_id",
    "storyboard_drafts": "chapter_id",
    "task_events": "task_id",
    "task_inputs": "file_id task_id",
    "task_outputs": "file_id task_id",
    "tasks": "provider_id retry_of_task_id",
}


def _check_links(db, table):
    actual = sorted(edge.parent.name for edge in table.foreign_keys)
    if actual != FOREIGN_KEYS.get(table.name, "").split():
        raise RuntimeError(f"{table.name}: unexpected legacy foreign keys")
    for fk in table.foreign_key_constraints:
        parent = fk.referred_table.alias()
        pairs = [(edge.parent, parent.c[edge.column.name]) for edge in fk.elements]
        checks = [source == target for source, target in pairs]
        # A library asset can be linked into a project. Navigation on a task is not proof of ownership.
        if table.name != "tasks":
            for key in ("chapter_id", "sequence_id", "project_id", "canvas_id", "request_id"):
                if key in table.c and key in parent.c:
                    checks.append(sa.or_(table.c[key].is_(None), parent.c[key].is_(None), table.c[key] == parent.c[key]))
        invalid = (
            sa.select(*table.primary_key.columns)
            .where(*(source.is_not(None) for source, _ in pairs))
            .where(~sa.exists(sa.select(1).select_from(parent).where(*checks)))
            .limit(1)
        )
        row = db.execute(invalid).first()
        if row:
            raise RuntimeError(f"{table.name} {row!r}: missing or inconsistent {fk.referred_table.name}")


def _check_legacy_schema(db):
    metadata = sa.MetaData()
    names = set(ROOTS).union(FOREIGN_KEYS)
    metadata.reflect(db, only=sorted(names))
    for name in names:
        table = metadata.tables[name]
        for key in ("tenant_id", "owner_user_id", "initiator_user_id", "is_legacy"):
            if key in table.c:
                raise RuntimeError(f"{name}.{key}: unexpected ownership field; restore original backup")
        _check_links(db, table)
    for name, keys in {
        "chapter_save_receipts": ("request_id",),
        "directing_actions": ("request_id",),
        "providers": ("provider_key", "name"),
        "files": ("storage_key",),
        **{asset: ("name_scope", "name") for asset in ("actors", "scenes", "props", "costumes")},
    }.items():
        table = metadata.tables[name]
        columns = [table.c[key] for key in keys]
        duplicate = (
            sa.select(sa.func.min(next(iter(table.primary_key.columns))))
            .where(*(column.is_not(None) for column in columns))
            .group_by(*columns).having(sa.func.count() > 1).limit(1)
        )
        conflict = db.scalar(duplicate)
        if conflict is not None:
            raise RuntimeError(f"{name} {conflict!r}: duplicate {keys}")
    settings_id = db.scalar(sa.text("SELECT id FROM model_settings WHERE id <> 1 LIMIT 1"))
    if settings_id is not None:
        raise RuntimeError(f"model_settings {settings_id}: expected only original singleton 1")
    subject = db.scalar(sa.text(
        "SELECT s.id FROM approval_subjects s LEFT JOIN approval_requests r "
        "ON r.id = s.active_request_id AND r.subject_id = s.id "
        "WHERE s.active_request_id IS NOT NULL AND r.id IS NULL LIMIT 1"
    ))
    if subject is not None:
        raise RuntimeError(f"approval_subjects {subject!r}: inconsistent active request")


def _preflight(db):
    _check_legacy_schema(db)
    if not op.get_context().config.attributes.get("confirm_single_user"):
        for name in ROOTS:
            if db.scalar(sa.select(1).select_from(sa.table(name)).limit(1)):
                raise RuntimeError(f"{name}: verify single-user origin before using --confirm-single-user")
    for name, key, condition in (
        ("approval_subjects", "id", "active_request_id IS NOT NULL"),
        ("experiment_sessions", "id", "active_turn IS NOT NULL"),
        ("canvas_assistant_sessions", "canvas_id", "pending_token IS NOT NULL"),
        ("generation_canvas_occupancies", "node_id", "1=1"),
        ("storyboard_drafts", "id", "waiting_authorizations IS NOT NULL"),
    ):
        for identifier in db.scalars(sa.text(f"SELECT {key} FROM {name} WHERE {condition}")):
            logging.getLogger("alembic").warning("Verify legacy %s %r before resuming", name, identifier)
    for task in db.execute(sa.text(
        "SELECT id, status, execution_mode, provider_task_id IS NOT NULL AS received "
        "FROM tasks WHERE status IN ('queued', 'running')"
    )):
        logging.getLogger("alembic").warning(
            "Verify legacy task %r status=%s execution=%s provider_id_received=%s before resuming", *task,
        )


def upgrade():
    db = op.get_bind()
    _preflight(db)
    for name, values in _bindings():
        for field in values:
            op.add_column(name, sa.Column(field, sa.String(64)))
        if name == "tasks":
            op.add_column(name, sa.Column("is_legacy", sa.Boolean(), nullable=False, server_default=sa.text("0")))
            values["is_legacy"] = True
        table = sa.table(name, *(sa.column(field) for field in values))
        db.execute(table.update().values(**values))


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
