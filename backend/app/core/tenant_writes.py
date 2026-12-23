"""同一业务事务中核实 ORM 的原始归属和关系同步后的实际外键。"""

from sqlalchemy import inspect, select

from app.core.tenant_models import PARENTS, ROOTS, parent_key, tenant_criterion

# 只比较有实际业务约束的维度。任务的 project_id 是导航信息，不能据此推断归属。
_SCOPE = {
    "chapters": ("project_id",),
    "actors": ("project_id",),
    "props": ("project_id",),
    "scenes": ("project_id",),
    "costumes": ("project_id",),
    "directing_sequences": ("chapter_id",),
    "directing_project_styles": ("project_id",),
    "directing_division_versions": ("chapter_id",),
    "directing_revisions": ("sequence_id",),
    "directing_batches": ("sequence_id",),
    "directing_takes": ("sequence_id",),
    "directing_cut_frames": ("sequence_id",),
    "generation_canvas_runs": ("canvas_id",),
    "generation_canvas_run_nodes": ("canvas_id", "card_id"),
    "generation_canvas_result_sets": ("canvas_id", "card_id"),
    "task_outputs": ("file_id",),
    "approval_decisions": ("request_id",),
}


def _lookup(connection, tenant_id, table, pairs, *, lock=False):
    """只从当前租户读取比较所需列，不把校验结果装入 ORM 身份映射。"""
    names = _SCOPE.get(table.name, ())
    columns = [table.c[name] for name in names]
    statement = select(*columns or [1]).select_from(table).where(
        tenant_criterion(table, tenant_id), *(column == value for column, value in pairs)
    )
    row = connection.execute(statement.with_for_update() if lock else statement).one_or_none()
    if row is None:
        raise ValueError("写入对象或关联不属于当前租户")
    return dict(zip(names, row))


def prepare_write(session, obj):
    """写前锁定归属。对现有对象按原始主键核实，不能用改后的外键证明旧记录可写。"""
    state = inspect(obj)
    table = state.mapper.local_table
    if table.name in ROOTS:
        if state.pending and obj.tenant_id is None:
            obj.tenant_id = session.tenant_id
        if obj.tenant_id != session.tenant_id:
            raise ValueError("对象不属于当前租户")
    elif table.name not in PARENTS:
        raise ValueError("未声明租户归属")
    if state.persistent:
        _lookup(session.connection(), session.tenant_id, table, zip(state.mapper.primary_key, state.identity), lock=True)


def task_identity_column(column):
    """受理后连执行者也不能转让目标或把新任务改为升级记录。"""
    return column.table.name == "tasks" and column.key in {
        "kind", "project_id", "target_id", "target_type", "expected_target_version",
        "initiator_user_id", "operation_source", "is_legacy", "retry_of_task_id",
    }


def _check_stable_keys(state, table):
    """业务主键和父链固定。供应商内的模型可按原业务改挂到同租户供应商。"""
    fixed = set(table.primary_key.columns)
    fixed.update(column for column in table.c if task_identity_column(column))
    if table.name in PARENTS and table.name != "models":
        fixed.update(parent_key(table).columns)
    fixed.update(column for column in table.c if column.key == "project_id" and column.foreign_keys)
    if any(state.attrs[state.mapper.get_property_by_column(col).key].history.has_changes() for col in fixed):
        raise ValueError("不能更换对象归属或主键")


def validate_links(session, obj, cache):
    """after_flush 时关系已同步，事务内新增的父对象也可查。任一端失败则整次刷新回滚。"""
    state = inspect(obj)
    table = state.mapper.local_table
    # 非 RETURNING 方言为 eager_defaults 提前设置 identity，新增行仍在 session.new 中。
    if obj not in session.new:
        _check_stable_keys(state, table)
    scope = {}
    for key in table.foreign_key_constraints:
        pairs = tuple((edge.column, getattr(obj, state.mapper.get_property_by_column(edge.parent).key))
                      for edge in key.elements)
        if any(value is None for _, value in pairs):
            continue
        if pairs not in cache:
            cache[pairs] = _lookup(session.connection(), session.tenant_id, key.referred_table, pairs)
        _merge_scope(obj, scope, cache[pairs])
    if table.name == "generation_canvases" and obj.sequence_id is not None:
        chapters = table.metadata.tables["chapters"]
        project = _lookup(session.connection(), session.tenant_id, chapters, [(chapters.c.id, scope["chapter_id"])])
        _merge_scope(obj, scope, project)


def _merge_scope(obj, scope, values):
    for name, value in values.items():
        if getattr(obj, name, value) != value or scope.get(name, value) != value:
            raise ValueError("关联对象的使用范围不一致")
    scope.update(values)
