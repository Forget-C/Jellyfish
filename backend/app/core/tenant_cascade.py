"""锁定数据库将隐式删除或置空的引用，拒绝影响其他租户的破损旧链。"""

from functools import lru_cache

from sqlalchemy import select, tuple_

from app.core.tenant_models import PARENTS, parent_key, tenant_criterion


@lru_cache(maxsize=None)
def _effects(table):
    # 纯继承叶子与被删除的父行天然同域，只有跨引用或下游还有跨引用才需检查。
    result = []
    for child in table.metadata.tables.values():
        for key in child.foreign_key_constraints:
            if key.ondelete not in {"CASCADE", "SET NULL"} or key.referred_table is not table:
                continue
            inherited = child.name in PARENTS and parent_key(child) is key
            if not inherited or (key.ondelete == "CASCADE" and _effects(child)):
                result.append(key)
    return tuple(result)


def _matching(columns, rows):
    columns = list(columns)
    if len(columns) == 1:
        return columns[0].in_([row[0] for row in rows])
    return tuple_(*columns).in_(rows)


def _check_children(session, table, condition):
    for key in _effects(table):
        child = key.table
        refs = select(*(edge.column for edge in key.elements)).where(condition).with_for_update()
        targets = session.connection().execute(refs).all()
        if not targets:
            continue
        related = _matching(key.columns, targets)
        # SELECT FOR UPDATE 使用当前读，不能由事务早先的一致性快照放行新引用。
        rows = session.connection().execute(select(
            *child.primary_key, tenant_criterion(child, session.tenant_id)
        ).where(related).with_for_update()).all()
        if any(not row[-1] for row in rows):
            raise ValueError("级联影响超出当前租户")
        if key.ondelete == "CASCADE" and rows:
            _check_children(session, child, _matching(child.primary_key, [row[:-1] for row in rows]))


def guard_delete(session, model, condition):
    """将最终 DELETE 限定到完成级联检查的主键，保留调用者原有条件。"""
    table = model.__table__
    if not _effects(table):
        return condition
    query = select(*(getattr(model, col.key) for col in table.primary_key)).where(condition).with_for_update()
    rows = session.execute(query).all()
    locked = _matching(table.primary_key, rows)
    if rows:
        _check_children(session, table, locked)
    return locked
