"""Require explicit tenant ownership after the single-user backfill."""

import sqlalchemy as sa
from alembic import op

revision = "69ad3f92bc11"
down_revision = "66b703b1c9f4"
branch_labels = None
depends_on = None

ROOTS = (
    "projects", "actors", "scenes", "props", "costumes", "files", "generation_canvases",
    "canvas_assistant_previews", "approval_subjects", "experiment_sessions", "tasks",
    "providers", "model_settings", "prompt_templates", "chapter_save_receipts", "directing_actions",
)


def _fields(name):
    return ("tenant_id", "initiator_user_id") if name == "tasks" else ("tenant_id",)


def _alter(nullable):
    db = op.get_bind()
    inspector = sa.inspect(db)
    for name in ROOTS:
        columns = {c["name"]: c for c in inspector.get_columns(name)}
        asset = db.dialect.name == "sqlite" and "name_scope" in columns
        index = f"uq_{name}_scope_name"
        with op.batch_alter_table(name) as batch:
            if asset:
                # SQLite cannot copy a computed column when rebuilding a table.
                batch.drop_index(index)
                batch.drop_column("name_scope")
            for field in _fields(name):
                # Keep the exact collation on tenant-scoped unique keys.
                batch.alter_column(field, existing_type=columns[field]["type"], nullable=nullable)
            if name == "model_settings" and db.dialect.name in {"mysql", "mariadb"}:
                batch.alter_column(
                    "id", existing_type=columns["id"]["type"], existing_nullable=False,
                    existing_autoincrement=True, comment="设置行 ID（通常为 1）" if nullable else "设置行 ID",
                )

        if asset:
            op.add_column(name, sa.Column(
                "name_scope", sa.String(64), sa.Computed("coalesce(project_id, '')", persisted=False),
                nullable=False,
            ))
            op.create_index(index, name, ["tenant_id", "name_scope", "name"], unique=True)


def upgrade():
    # Check every table before issuing the first nontransactional MySQL DDL.
    db = op.get_bind()
    for name in ROOTS:
        for field in _fields(name):
            column = sa.column(field)
            invalid = sa.or_(column.is_(None), sa.func.trim(column) == "")
            if db.scalar(sa.select(1).select_from(sa.table(name)).where(invalid).limit(1)):
                raise RuntimeError(f"{name}.{field}: missing ownership")
    _alter(False)


def downgrade():
    _alter(True)
