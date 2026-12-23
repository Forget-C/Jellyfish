"""Record scoped source changes and index facts awaiting verification."""
from uuid import UUID, uuid5

import sqlalchemy as sa
from alembic import op

revision = 'b2038096a013'
down_revision = '690c7a4ba012'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'story_source_changes',
        sa.Column('project_id', sa.String(64), sa.ForeignKey('projects.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('request_id', sa.String(36), primary_key=True),
        sa.Column('fact_id', sa.String(36), nullable=False),
        sa.Column('sequence', sa.Integer(), nullable=False),
        sa.Column('receipt', sa.JSON(), nullable=False),
        sa.Index('uq_story_source_sequence', 'project_id', 'fact_id', 'sequence', unique=True),
    )
    pending = op.create_table(
        'story_pending',
        sa.Column('project_id', sa.String(64), sa.ForeignKey('projects.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('fact_id', sa.String(36), primary_key=True),
        sa.Column('subject_id', sa.String(36), nullable=False),
        sa.Column('kind', sa.String(16), nullable=False),
        sa.Column('field', sa.String(64), nullable=False),
        sa.Index('ix_story_pending_subject', 'project_id', 'subject_id'),
    )

    # Before scoped withdrawal every cited group was complete. Only current
    # facts with opposition require a projection. Superseded IDs stay historical.
    db = op.get_bind()
    evidence = sa.table('story_evidence', sa.column('project_id'), sa.column('kind'),
                        sa.column('subject_id'), sa.column('fact_id'), sa.column('receipt', sa.JSON))
    query = sa.select(evidence.c.project_id, evidence.c.kind, evidence.c.subject_id,
                      evidence.c.fact_id).where(evidence.c.receipt['stance'].as_string() == 'against').distinct()
    for project, kind, subject, fact in db.execute(query):
        identity = kind == 'identity'
        table = sa.table('story_decisions' if identity else 'story_relation_decisions',
                         sa.column('project_id'), sa.column('identity_id' if identity else 'relation_id'),
                         sa.column('revision'), sa.column('receipt', sa.JSON), sa.column('request_id'))
        owner = table.c.identity_id if identity else table.c.relation_id
        current = sa.select(table.c.receipt).where(table.c.project_id == project, owner == subject)
        row = db.scalar(current.order_by(table.c.revision.desc()).limit(1))
        if not row:
            continue
        if identity:
            fields = {item['id']: item['field'] for item in row['facts']}
        else:
            first = row['request_id']
            if row.get('evidence_start'):
                first = db.scalar(sa.select(table.c.request_id).where(
                    table.c.project_id == project, owner == subject, table.c.revision == row['evidence_start']))
            fields = {str(uuid5(UUID(first), key)): key for key in row}
        if fact in fields:
            db.execute(pending.insert().values(project_id=project, kind=kind, subject_id=subject,
                                               fact_id=fact, field=fields[fact]))


def downgrade() -> None:
    op.drop_table('story_pending')
    op.drop_table('story_source_changes')
