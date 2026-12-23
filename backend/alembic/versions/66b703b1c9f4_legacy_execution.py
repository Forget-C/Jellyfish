"""接续已确认的单用户等待。只补执行归属，不重签审批、不改预算和历史署名。"""

import logging

from alembic import op
import sqlalchemy as sa

revision = "66b703b1c9f4"
down_revision = "65f08ac23dc9"
branch_labels = None
depends_on = None


def _skip(table, key):
    logging.getLogger("alembic").warning(
        "Cannot resume legacy %s %r: insufficient original authorization evidence", table, key,
    )


def _waiting_basis(basis):
    """冻结旧模型依据的必需字段，场次、解释与当前模型仍由启动事务核实。"""
    if not isinstance(basis, dict) or not basis.get("basis"):
        return False
    model = basis.get("model_execution_basis")
    return (isinstance(model, dict) and all(model.get(k) for k in ("model_id", "model_name", "provider_id", "provider_key"))
            and "base_url" in model and isinstance(model.get("model_params"), dict)
            and "shooting_notes" in basis and "source_explanations" in basis)


def _storyboards(db):
    drafts = sa.table("storyboard_drafts", sa.column("id"), sa.column("updated_at"),
                      sa.column("receipt_initiators", sa.JSON()))
    rows = sa.text("""SELECT d.id, d.stage, d.revision, d.scenes, d.task_ids, d.canvas_id,
                             d.waiting_authorizations, d.delivery_request, d.receipt_initiators, p.tenant_id
                      FROM storyboard_drafts d JOIN chapters c ON c.id=d.chapter_id
                      JOIN projects p ON p.id=c.project_id
                      WHERE d.waiting_authorizations IS NOT NULL OR d.delivery_request IS NOT NULL""").columns(
        waiting_authorizations=sa.JSON(), delivery_request=sa.JSON(), receipt_initiators=sa.JSON(),
        scenes=sa.JSON(), task_ids=sa.JSON())
    for row in db.execute(rows):
        if row.tenant_id != "default":
            continue
        actors = dict(row.receipt_initiators or {})
        if not isinstance(row.scenes, list) or any(
                not isinstance(item, dict) or not isinstance(item.get("id"), str) for item in row.scenes):
            _skip(drafts.name, row.id)
            continue
        active = {item["id"] for item in row.scenes if item.get("selected", True)}
        waiting = row.waiting_authorizations
        if isinstance(waiting, dict) and row.stage == "configure":
            for scene, basis in waiting.items():
                if scene in active and _waiting_basis(basis):
                    actors.setdefault("waiting:" + scene, "admin")
                else:
                    _skip(drafts.name, row.id)
        elif waiting:
            _skip(drafts.name, row.id)
        request = row.delivery_request
        if request and row.stage in ("delivering", "verifying"):
            tasks = row.task_ids or {}
            if (isinstance(request, dict) and row.canvas_id and request.get("canvas_id") in (None, row.canvas_id)
                    and request.get("revision") == row.revision and active and isinstance(tasks, dict)
                    and active <= tasks.keys() and all(isinstance(tasks[key], str) for key in active)
                    and isinstance(request.get("task_ids"), list) and all(isinstance(t, str) for t in request["task_ids"])
                    and sorted(request["task_ids"]) == sorted(tasks[key] for key in active)):
                actors.setdefault("delivery", "admin")
            else:
                _skip(drafts.name, row.id)
        if actors != (row.receipt_initiators or {}):
            db.execute(drafts.update().where(drafts.c.id == row.id).values(
                receipt_initiators=actors, updated_at=drafts.c.updated_at))


def _laboratory(db):
    sessions = sa.table("experiment_sessions", sa.column("id"), sa.column("updated_at"),
                        sa.column("chat_execution", sa.JSON()))
    active = sa.text("""SELECT id, tenant_id, owner_user_id, active_turn, chat_execution FROM experiment_sessions
                        WHERE active_turn IS NOT NULL""").columns(chat_execution=sa.JSON())
    messages = sa.text("""SELECT payload FROM experiment_messages WHERE session_id=:key AND role='user'""").columns(
        payload=sa.JSON())
    for row in db.execute(active):
        state = row.chat_execution
        if (row.tenant_id, row.owner_user_id) != ("default", "admin"):
            continue
        originals = [payload for payload in db.scalars(messages, {"key": row.id})
                     if isinstance(payload, dict) and payload.get("turn_id") == row.active_turn]
        if (not isinstance(state, dict) or "initiator" in state or not isinstance(state.get("steps"), list)
                or len(originals) != 1 or not isinstance(originals[0].get("models"), dict)
                or not isinstance(originals[0].get("file_ids"), list)):
            _skip(sessions.name, row.id)
            continue
        db.execute(sessions.update().where(sessions.c.id == row.id).values(
            chat_execution={**state, "initiator": "admin"}, updated_at=sessions.c.updated_at))


def _assistants(db):
    sessions = sa.table("canvas_assistant_sessions", sa.column("canvas_id"), sa.column("pending_request", sa.JSON()))
    pending = sa.text("""SELECT s.canvas_id, s.pending_request, c.tenant_id, c.owner_user_id
                         FROM canvas_assistant_sessions s JOIN generation_canvases c ON c.id=s.canvas_id
                         WHERE s.pending_request IS NOT NULL""").columns(pending_request=sa.JSON())
    turns = sa.text("""SELECT request_id FROM canvas_assistant_turns WHERE canvas_id=:key ORDER BY sequence""")
    for row in db.execute(pending):
        state = row.pending_request
        if (row.tenant_id, row.owner_user_id) != ("default", "admin") or not state:
            continue
        if (not isinstance(state, dict) or "initiator_user_id" in state or "history_ids" in state
                or state.get("approval_protocol") != 2 or not state.get("model_id")
                or not isinstance(state.get("command"), dict) or not state["command"].get("request_id")
                or not isinstance(state.get("execution_budget"), dict)
                or "used_seconds" not in state["execution_budget"]):
            _skip(sessions.name, row.canvas_id)
            continue
        # 旧版按会话顺序读取已完成轮次。恢复时仍须重新核实每条来源及当前选择。
        history = list(db.scalars(turns, {"key": row.canvas_id}))
        db.execute(sessions.update().where(sessions.c.canvas_id == row.canvas_id).values(
            pending_request={**state, "initiator_user_id": "admin", "history_ids": history}))


def upgrade():
    """仅限停写并明确确认的旧单用户库。正常初始化和新任务缺失身份不参与。"""
    if op.get_context().config.attributes.get("confirm_single_user"):
        db = op.get_bind()
        _storyboards(db)
        _laboratory(db)
        _assistants(db)


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
