"""场次划分和拍摄解释的保存回执只归原请求用户。"""

from alembic import op
import sqlalchemy as sa

revision = "4b0aca631b25"
down_revision = "6fbac23d6aa9"
branch_labels = None
depends_on = None


def upgrade():
    """只承接旧单用户项目，沿用原请求号、摘要、响应和修改时间。"""
    exact = "BINARY p.tenant_id" if op.get_bind().dialect.name == "mysql" else "p.tenant_id"
    for name, actor, request in (
        ("directing_division_commits", "initiator_user_id", "request_id"),
        ("directing_chapter_shooting_explanations", "last_initiator_user_id", "last_request_id"),
    ):
        op.add_column(name, sa.Column(actor, sa.String(64)))
        op.execute(f"""UPDATE {name} SET {actor} = 'admin', updated_at = updated_at
                       WHERE {request} IS NOT NULL AND chapter_id IN (
                           SELECT c.id FROM chapters c JOIN projects p ON p.id = c.project_id
                           WHERE {exact} = 'default'
                       )""")

    op.add_column("storyboard_drafts", sa.Column("receipt_initiators", sa.JSON()))
    drafts = sa.table("storyboard_drafts", sa.column("id"), sa.column("receipt_initiators", sa.JSON()))
    query = sa.text(f"""SELECT d.id, d.authorization_receipts, d.adoption_receipt
                        FROM storyboard_drafts d JOIN chapters c ON c.id = d.chapter_id
                        JOIN projects p ON p.id = c.project_id
                        WHERE {exact} = 'default' AND
                            (d.authorization_receipts IS NOT NULL OR d.adoption_receipt IS NOT NULL)""").columns(
                                authorization_receipts=sa.JSON())
    connection = op.get_bind()
    for draft_id, receipts, adoption in connection.execute(query):
        owners = dict.fromkeys(receipts or {}, "admin")
        if adoption:
            owners["adoption"] = "admin"
        if owners:
            connection.execute(drafts.update().where(drafts.c.id == draft_id).values(receipt_initiators=owners))


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
