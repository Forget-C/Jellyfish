"""显式业务归属。只选一条可靠父链定租户，其他引用在写入时逐端核对。"""

from sqlalchemy import ForeignKeyConstraint, LargeBinary, Table, cast, select, true, tuple_

ROOTS = frozenset({
    "actors",
    "approval_subjects",
    "canvas_assistant_previews",
    "chapter_save_receipts",
    "costumes",
    "directing_actions",
    "experiment_sessions",
    "file_deletion_batches",
    "file_project_receipts",
    "files",
    "generation_canvases",
    "model_settings",
    "person_receipts",
    "plan_delivery_receipts",
    "projects",
    "prompt_templates",
    "props",
    "providers",
    "scenes",
    "tasks",
})

# 子表 -> (外键首列, 父表)，复合键沿完整约束连接。
PARENTS = {
    "actor_images": ("actor_id", "actors"),
    "approval_decisions": ("request_id", "approval_requests"),
    "approval_requests": ("subject_id", "approval_subjects"),
    "canvas_assistant_events": ("canvas_id", "canvas_assistant_sessions"),
    "canvas_assistant_generations": ("canvas_id", "canvas_assistant_turns"),
    "canvas_assistant_queue": ("canvas_id", "canvas_assistant_sessions"),
    "canvas_assistant_sessions": ("canvas_id", "generation_canvases"),
    "canvas_assistant_turns": ("canvas_id", "canvas_assistant_sessions"),
    "canvas_edit_approval_executions": ("decision_id", "approval_decisions"),
    "canvas_edit_approval_snapshots": ("request_id", "approval_requests"),
    "canvas_generation_approvals": ("request_id", "approval_requests"),
    "chapter_history": ("chapter_id", "chapters"),
    "chapters": ("project_id", "projects"),
    "borrowed_look_images": ("character_id", "characters"),
    "character_look_images": ("look_id", "character_looks"),
    "character_looks": ("character_id", "characters"),
    "character_images": ("character_id", "characters"),
    "characters": ("project_id", "projects"),
    "costume_images": ("costume_id", "costumes"),
    "directing_active_cuts": ("sequence_id", "directing_sequences"),
    "directing_batch_items": ("batch_id", "directing_batches"),
    "directing_batches": ("sequence_id", "directing_sequences"),
    "directing_chapter_shooting_explanations": ("chapter_id", "chapters"),
    "directing_cut_frames": ("sequence_id", "directing_sequences"),
    "directing_cut_take_references": ("revision_id", "directing_revisions"),
    "directing_division_commits": ("chapter_id", "chapters"),
    "directing_division_heads": ("chapter_id", "chapters"),
    "directing_division_versions": ("chapter_id", "chapters"),
    "directing_project_styles": ("project_id", "projects"),
    "directing_repair_plans": ("repair_revision_id", "directing_revisions"),
    "directing_revision_dependencies": ("revision_id", "directing_revisions"),
    "directing_revisions": ("sequence_id", "directing_sequences"),
    "directing_seam_reviews": ("sequence_id", "directing_sequences"),
    "directing_sequences": ("chapter_id", "chapters"),
    "directing_takes": ("sequence_id", "directing_sequences"),
    "experiment_messages": ("session_id", "experiment_sessions"),
    "experiment_session_events": ("session_id", "experiment_sessions"),
    "file_usages": ("file_id", "files"),
    "generation_canvas_check_reports": ("canvas_id", "generation_canvases"),
    "generation_canvas_current_outputs": ("canvas_id", "generation_canvases"),
    "generation_canvas_event_heads": ("canvas_id", "generation_canvases"),
    "generation_canvas_events": ("canvas_id", "generation_canvases"),
    "generation_canvas_occupancies": ("canvas_id", "generation_canvases"),
    "generation_canvas_previews": ("canvas_id", "generation_canvases"),
    "generation_canvas_result_sets": ("canvas_id", "generation_canvases"),
    "generation_canvas_run_nodes": ("run_id", "generation_canvas_runs"),
    "generation_canvas_run_receipts": ("canvas_id", "generation_canvases"),
    "generation_canvas_runs": ("canvas_id", "generation_canvases"),
    "generation_canvas_save_receipts": ("canvas_id", "generation_canvases"),
    "model_capability_verifications": ("model_id", "models"),
    "models": ("provider_id", "providers"),
    "project_actor_links": ("project_id", "projects"),
    "project_costume_links": ("project_id", "projects"),
    "project_prop_links": ("project_id", "projects"),
    "project_scene_links": ("project_id", "projects"),
    "prop_images": ("prop_id", "props"),
    "scene_images": ("scene_id", "scenes"),
    "story_changes": ("project_id", "projects"),
    "story_decisions": ("project_id", "projects"),
    "story_evidence": ("project_id", "projects"),
    "story_pending": ("project_id", "projects"),
    "story_relation_decisions": ("project_id", "projects"),
    "story_reviews": ("project_id", "projects"),
    "story_chapter_sources": ("project_id", "projects"),
    "chapter_update_receipts": ("project_id", "projects"),
    "suggestion_decisions": ("project_id", "projects"),
    "story_source_changes": ("project_id", "projects"),
    "storyboard_abandonments": ("chapter_id", "chapters"),
    "shooting_plans": ("chapter_id", "chapters"),
    "plan_assistant_turns": ("chapter_id", "shooting_plans"),
    "storyboard_drafts": ("chapter_id", "chapters"),
    "task_events": ("task_id", "tasks"),
    "task_inputs": ("task_id", "tasks"),
    "task_outputs": ("task_id", "tasks"),
}


def parent_key(table: Table) -> ForeignKeyConstraint:
    """返回唯一的归属外键，缺失或歧义时拒绝。"""
    first_column, target = PARENTS[table.name]
    key, = (
        key for key in table.foreign_key_constraints
        if key.column_keys[0] == first_column and key.referred_table.name == target
    )
    return key


def tenant_criterion(model, tenant_id: str):
    """供 ORM 查询及条件写入使用，父查询独立于外层关联。"""
    return loader_criterion(model, tenant_id, tenant_id.encode())


def loader_criterion(model, tenant_id, binary_id):
    """按 SQLAlchemy 实际传入的模型或别名构造条件。"""
    if isinstance(model, Table):
        return _criterion(model, tenant_id, binary_id)
    if not hasattr(model, "__table__"):
        return true()
    return _criterion(model.__table__, tenant_id, binary_id, model)


def _criterion(table: Table, tenant_id: str, binary_id, model=None):
    if table.name in ROOTS:
        # MySQL 常用排序规则忽略大小写和重音，逻辑标识必须精确匹配。
        column = model.tenant_id if model else table.c.tenant_id
        return (column == tenant_id) & (cast(column, LargeBinary) == binary_id)
    if table.name not in PARENTS:
        raise ValueError(f"未声明租户归属的表 {table.name}")
    key = parent_key(table)
    local = [getattr(model, edge.parent.key) if model else edge.parent for edge in key.elements]
    child_key = local[0] if len(local) == 1 else tuple_(*local)
    return child_key.in_(
        select(*(edge.column for edge in key.elements))
        .where(_criterion(key.referred_table, tenant_id, binary_id))
        .correlate(None)
    )
