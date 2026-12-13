"""转换旧镜头范围并清理时长检查配置。"""
from alembic import op
from sqlalchemy import MetaData, Table, select

from app.core.contracts.generation_canvas import move_shot_scope
from app.services.generation_canvas.retirement_upgrade import protect_retired_writes

revision = '102f9e98e9cf'
down_revision = '9a3c1f60db72'
branch_labels = None
depends_on = None


def _retire_duration(card):
    if card['type'] != 'review.check':
        return False
    changed = False
    for key in ('enabled_categories', 'disabled_items', 'scope_notes'):
        values = card.get(key, [])
        keep = [value for value in values if value.split(':', 1)[0] != 'P06']
        if len(keep) != len(values):
            card[key] = {item: values[item] for item in keep} if key == 'scope_notes' else keep
            changed = True
    return changed


def upgrade():
    """保留历史，等待旧写入完成后只改动受影响的活动画布。"""
    connection = op.get_bind()
    canvases = Table('generation_canvases', MetaData(), autoload_with=connection, resolve_fks=False)
    documents = {}
    affected = {}
    for key, doc in connection.execute(select(canvases.c.id, canvases.c.document).with_for_update()):
        ids = {card['id'] for card in doc['cards'] if _retire_duration(card)}
        for index, card in enumerate(doc['cards']):
            if card['type'] == 'direction.shot' and 'scope' in card:
                doc['cards'][index] = move_shot_scope(card)
                ids.add(card['id'])
        if ids:
            documents[key] = doc
            affected[key] = ids
    if not affected:
        return
    protect_retired_writes(connection, affected=affected)
    for key, doc in documents.items():
        connection.execute(canvases.update().where(canvases.c.id == key).values(
            document=doc, revision=canvases.c.revision + 1))


def downgrade():
    """退役配置无法从历史推回，回退需恢复升级前备份。"""
