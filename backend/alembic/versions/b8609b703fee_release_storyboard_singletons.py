"""解除可确认的分镜自动单卡外壳，不回填制作归属。"""
from alembic import op
from sqlalchemy import MetaData, Table, select

from app.services.generation_canvas.retirement_upgrade import require_idle_canvases
from app.services.generation_canvas.storyboard_groups import automatic_singletons

revision = 'b8609b703fee'
down_revision = '49b802df36ac'
branch_labels = None
depends_on = None


def upgrade():
    connection = op.get_bind()
    canvases = Table('generation_canvases', MetaData(), autoload_with=connection, resolve_fks=False)
    affected = {}
    for key, doc in connection.execute(select(canvases.c.id, canvases.c.document).with_for_update()):
        if released := automatic_singletons(key, doc.get('storyboard'), doc.get('groups', [])):
            affected[key] = released
    require_idle_canvases(connection, affected)
    for row in connection.execute(select(canvases).where(canvases.c.id.in_(affected))).mappings():
        doc = row['document']
        doc['groups'] = [group for group in doc['groups'] if group['id'] not in affected[row['id']]]
        connection.execute(canvases.update().where(canvases.c.id == row['id']).values(
            document=doc, revision=row['revision'] + 1))


def downgrade():
    """不能重建已解除的自动外壳。"""
